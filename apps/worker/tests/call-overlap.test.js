// Replays moments from the 10 Dec demo call that went wrong, through the real
// CallSession: what the candidate says over her, and answers that trail off.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';

const { startSettings, __resetSettingsRuntime } = await import('@pratibha/shared/settings-runtime');
const { CallSession } = await import('../src/lib/callSession.js');
const { MockSTT, MockTTS } = await import('../src/audio/mockSpeech.js');
const { SessionManager } = await import('../src/lib/sessionManager.js');
const { STATES } = await import('../src/lib/states.js');

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const quiet = { warn: () => {}, info: () => {} };
afterEach(() => __resetSettingsRuntime());

class FakePlivo extends EventEmitter {
  constructor() { super(); this.spoken = []; }
  async playStream(chunks, { text, signal } = {}) {
    for await (const _ of chunks) { if (signal?.aborted) return null; }
    this.spoken.push(text);
    return `cp-${this.spoken.length}`;
  }
  clear() { return { heard: '', dropped: '' }; }
  takeSpoken() { return ''; }
  get queuedMs() { return 0; }
  close() {}
}

async function build(runTurn, state = STATES.SCREEN) {
  const session = new SessionManager().create('t-overlap');
  const events = [];
  session.transcript = { record: (kind, data) => events.push({ kind, ...data }), end: () => [] };
  const plivo = new FakePlivo();
  const stt = new MockSTT();
  const turns = [];
  let live = false;
  const call = new CallSession({
    plivo, session, stt, tts: new MockTTS(), logger,
    agent: { runTurn: async (s, speak, opts) => { if (!live) return; turns.push(s.history.filter(m => m.role === 'user').map(m => m.content)); return runTurn?.(s, speak, opts); } },
    analyst: { analyse: async () => null },
    api: { startCall: async () => ({ id: 1 }), updateCall: async () => ({}), saveTranscript: async () => ({}), escalate: async () => ({}) },
    config: { vad: {}, stt: {}, tts: { codec: 'mulaw' } }
  });
  await call.begin({ streamId: 's1', callUUID: 't-overlap' });
  await call.whenIdle();
  live = true;
  session.state = state;
  return { call, session, stt, turns, events };
}

describe('the candidate talking over her', () => {
  it('does not answer a "Yeah." said while she is mid-reply (she re-asked the question)', async () => {
    let release;
    const { call, stt, turns, events } = await build(async () => { await new Promise(r => { release = r; }); });

    stt.say('We closed it in five months with a discount.');
    await new Promise(r => setImmediate(r));
    stt.say('Yeah.');
    release();
    await call.whenIdle();

    expect(turns).toHaveLength(1);
    expect(events.some(e => e.kind === 'caller.overlap_ignored' && e.text === 'Yeah.')).toBe(true);
  });

  it('keeps a short tail with the answer instead of replying to it again', async () => {
    let release;
    const { call, session, stt, turns } = await build(async () => { await new Promise(r => { release = r; }); });

    stt.say('So we moved the timeline to five months.');
    await new Promise(r => setImmediate(r));
    stt.say('What what else you ask?');
    release();
    await call.whenIdle();

    expect(turns).toHaveLength(1);
    expect(session.history.find(m => m.role === 'user').content)
      .toBe('So we moved the timeline to five months. What what else you ask?');
  });

  it('still answers a "Yes" said over her during consent', async () => {
    let release;
    const { call, stt, turns } = await build(async () => {
      if (!release) await new Promise(r => { release = r; });
    }, STATES.CONSENT_RECORDING);

    stt.say('Okay.');
    await new Promise(r => setImmediate(r));
    stt.say('Yes');
    release();
    await call.whenIdle();

    expect(turns).toHaveLength(2);
  });
});

describe('an answer that trails off', () => {
  it('waits for the rest of "...and uh" and answers it all at once', async () => {
    await startSettings({ app: 'worker', load: async () => [{ key: 'calls.unfinished_hold_ms', value: 40 }], logger: quiet, intervalMs: 1e9 });
    const { call, stt, turns, events } = await build(async () => {});

    stt.say('Every quarter we had a number to achieve and we did that for multiple quarters and uh');
    await new Promise(r => setTimeout(r, 10));
    expect(turns).toHaveLength(0);
    stt.say('we tracked it all in our own CRM.');
    await call.whenIdle();

    expect(turns).toHaveLength(1);
    expect(turns[0].at(-1)).toBe('Every quarter we had a number to achieve and we did that for multiple quarters and uh we tracked it all in our own CRM.');
    expect(events.some(e => e.kind === 'caller.hold_released')).toBe(false);
  });

  it('replies on its own when nothing more comes', async () => {
    await startSettings({ app: 'worker', load: async () => [{ key: 'calls.unfinished_hold_ms', value: 30 }], logger: quiet, intervalMs: 1e9 });
    const { call, stt, turns, events } = await build(async () => {});

    stt.say('I gave them time to check with the competition and');
    await call.whenIdle();

    expect(turns).toHaveLength(1);
    expect(events.some(e => e.kind === 'caller.hold_released')).toBe(true);
  });

  it('does not wait at all on a finished answer', async () => {
    const { call, stt, turns } = await build(async () => {});
    stt.say('We used a custom CRM that I built myself.');
    await new Promise(r => setImmediate(r));
    expect(turns).toHaveLength(1);
    await call.whenIdle();
  });
});

describe('background noise mid-question (18 Dec)', () => {
  it('never answers noise heard as a word in another script', async () => {
    const { call, stt, turns, events } = await build(async () => {});
    stt.say('ହୁଁ।');
    await call.whenIdle();
    expect(turns).toHaveLength(0);
    expect(events.some(e => e.kind === 'caller.noise_ignored')).toBe(true);
  });

  it('waits after "Sure" and answers the real answer that follows', async () => {
    await startSettings({ app: 'worker', load: async () => [{ key: 'calls.fragment_hold_ms', value: 60 }], logger: quiet, intervalMs: 1e9 });
    const { call, stt, turns } = await build(async () => {});
    stt.say('Sure');
    await new Promise(r => setTimeout(r, 15));
    expect(turns).toHaveLength(0);
    stt.say('The report query was doing a full table scan, so I added a composite index.');
    await call.whenIdle();
    expect(turns).toHaveLength(1);
    expect(turns[0].at(-1)).toBe('Sure The report query was doing a full table scan, so I added a composite index.');
  });

  it('tells her it was only "Sure" when nothing more comes, so she does not move on', async () => {
    await startSettings({ app: 'worker', load: async () => [{ key: 'calls.fragment_hold_ms', value: 30 }], logger: quiet, intervalMs: 1e9 });
    const { call, stt, turns, events } = await build(async () => {});
    stt.say('Sure');
    await call.whenIdle();
    expect(turns).toHaveLength(1);
    expect(turns[0].at(-1)).toMatch(/^Sure \[Only this short reply was heard/);
    expect(events.find(e => e.kind === 'caller').text).toBe('Sure');
  });

  it('still takes "Yes" straight away during consent', async () => {
    const { call, stt, turns } = await build(async () => {}, STATES.CONSENT_RECORDING);
    stt.say('Yes');
    await new Promise(r => setImmediate(r));
    expect(turns).toHaveLength(1);
    expect(turns[0].at(-1)).toBe('Yes');
    await call.whenIdle();
  });
});

