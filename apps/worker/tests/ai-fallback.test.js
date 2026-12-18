// A workspace's own key failing mid-interview: the candidate must not notice.
import { describe, expect, it, vi } from 'vitest';

const noteOwnModelFailure = vi.fn(async () => ({ notified: 1 }));
vi.mock('../src/notify/aiKeyFailed.js', () => ({ noteOwnModelFailure }));

const calls = [];
vi.mock('../src/lib/anthropicClient.js', () => ({
  liveAnthropicClient: () => () => null,
  aiTargetFor: (session) => (session && !session.aiOwnFailed && session.aiConfig
    ? { providerId: 'openai', protocol: 'openai', model: 'gpt-4.1-mini', source: 'tenant' }
    : { providerId: 'moonshot', protocol: 'anthropic', model: 'kimi-k2.6', source: 'platform' }),
  aiClient: (_config, target) => ({
    messages: {
      stream: (params) => {
        calls.push(params.model);
        if (target.source === 'tenant') {
          return { async *[Symbol.asyncIterator]() { throw Object.assign(new Error('401 Incorrect API key provided'), { status: 401 }); }, finalMessage: async () => { throw new Error('unreachable'); } };
        }
        const message = { content: [{ type: 'text', text: 'Tell me about your last role?' }], stop_reason: 'end_turn', usage: {} };
        return { async *[Symbol.asyncIterator]() { yield { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Tell me about your last role?' } }; }, finalMessage: async () => message };
      },
    },
  }),
}));

const { ScreeningAgent } = await import('../src/lib/screening.js');
const { SessionManager } = await import('../src/lib/sessionManager.js');
const { STATES } = await import('../src/lib/states.js');

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const tools = { definitionsFor: () => [], execute: vi.fn() };

describe('own AI model fails during a call', () => {
  it('reruns the turn on the platform model, keeps using it, and tells the workspace', async () => {
    const session = new SessionManager().create('call-x');
    session.state = STATES.SCREEN;
    session.tenant = { id: 't1', name: 'Acme' };
    session.aiConfig = { provider: 'openai', model: 'gpt-4.1-mini', enabled: true };
    const events = [];
    session.transcript = { record: (kind, data) => events.push({ kind, ...data }), entries: [] };
    session.history.push({ role: 'user', content: 'I am ready.' });

    const agent = new ScreeningAgent({ anthropic: { model: 'kimi-k2.6' } }, logger, tools);
    const said = [];
    await agent.runTurn(session, async (t) => { said.push(t); return t; });

    expect(calls).toEqual(['gpt-4.1-mini', 'kimi-k2.6']);
    expect(said.join(' ')).toBe('Tell me about your last role?');
    expect(session.aiOwnFailed).toBe(true);
    expect(events.some((e) => e.kind === 'model.fallback')).toBe(true);
    expect(noteOwnModelFailure).toHaveBeenCalledWith('t1', expect.any(Error), expect.anything());

    // The next turn goes straight to the platform model.
    session.history.push({ role: 'user', content: 'Sales at a SaaS startup.' });
    await agent.runTurn(session, async (t) => t);
    expect(calls).toEqual(['gpt-4.1-mini', 'kimi-k2.6', 'kimi-k2.6']);
  });
});
