// Bring-your-own AI model: the provider list, the Chat Completions
// translation for OpenAI/Gemini/GLM, and the per-provider request settings.
import { describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDERS, OpenAICompatClient, fromChatCompletion, providerForBaseUrl, requestExtras, tenantTarget, toChatCompletions,
} from '@pratibha/shared/ai';
import { sealSecret } from '@pratibha/shared/crypto';

const SECRET = 'a'.repeat(64);

describe('the provider list', () => {
  it('has the seven providers, each with a model and an https endpoint', () => {
    expect(AI_PROVIDERS.map((p) => p.id)).toEqual(['moonshot', 'anthropic', 'openai', 'gemini', 'deepseek', 'zai', 'minimax']);
    for (const p of AI_PROVIDERS) {
      expect(p.models.length).toBeGreaterThan(0);
      if (p.baseUrl) expect(p.baseUrl).toMatch(/^https:\/\//);
    }
  });

  it('recognises the endpoint Pratibha runs on today as Kimi', () => {
    expect(providerForBaseUrl('https://api.moonshot.ai/anthropic')?.id).toBe('moonshot');
    expect(providerForBaseUrl('')?.id).toBe('anthropic');
  });
});

describe('request settings per provider', () => {
  it('switches thinking off on Kimi and DeepSeek, never on MiniMax or Claude', () => {
    expect(requestExtras({ providerId: 'moonshot', model: 'kimi-k2.6', protocol: 'anthropic' }, 0.3)).toEqual({ temperature: 0.3, thinking: { type: 'disabled' } });
    expect(requestExtras({ providerId: 'deepseek', model: 'deepseek-flash', protocol: 'anthropic' }, 0.3).thinking).toEqual({ type: 'disabled' });
    expect(requestExtras({ providerId: 'minimax', model: 'MiniMax-M4', protocol: 'anthropic' }, 0.3).thinking).toBeUndefined();
    expect(requestExtras({ providerId: 'anthropic', model: 'claude-haiku-4-5', protocol: 'anthropic' }, 0.3)).toEqual({ temperature: 0.3 });
    expect(requestExtras({ providerId: 'anthropic', model: 'claude-opus-5-5', protocol: 'anthropic' }, 0.3)).toEqual({});
    expect(requestExtras({ providerId: 'moonshot', model: 'kimi-k2.7-code-preview', protocol: 'anthropic' }, 0.3).thinking).toBeUndefined();
  });
});

describe('a workspace key', () => {
  it('opens a sealed key, and is ignored while switched off', () => {
    process.env.EMAIL_SECRET_KEY = SECRET;
    const row = { provider: 'openai', model: 'gpt-4.1-mini', apiKeySealed: sealSecret('sk-test-123456789'), enabled: true };
    expect(tenantTarget(row)).toMatchObject({ providerId: 'openai', protocol: 'openai', apiKey: 'sk-test-123456789', source: 'tenant' });
    expect(tenantTarget({ ...row, enabled: false })).toBeNull();
    expect(tenantTarget({ ...row, apiKeySealed: 'garbage' })).toBeNull();
  });
});

describe('Chat Completions translation', () => {
  const params = {
    model: 'gpt-4.1-mini',
    max_tokens: 600,
    temperature: 0.3,
    thinking: { type: 'disabled' },
    system: 'You are Pratibha.',
    tools: [{ name: 'record_detail', description: 'Save a detail', input_schema: { type: 'object', properties: { key: { type: 'string' } } } }],
    tool_choice: { type: 'auto', disable_parallel_tool_use: true },
    messages: [
      { role: 'user', content: 'I have six years at Infosys.' },
      { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }, { type: 'tool_use', id: 'tu_1', name: 'record_detail', input: { key: 'experience' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: '{"ok":true}' }] },
    ],
  };

  it('maps system, history, tool calls and tool results', () => {
    const body = toChatCompletions(params, 'openai');
    expect(body.messages).toEqual([
      { role: 'system', content: 'You are Pratibha.' },
      { role: 'user', content: 'I have six years at Infosys.' },
      { role: 'assistant', content: 'Noted.', tool_calls: [{ id: 'tu_1', type: 'function', function: { name: 'record_detail', arguments: '{"key":"experience"}' } }] },
      { role: 'tool', tool_call_id: 'tu_1', content: '{"ok":true}' },
    ]);
    expect(body.tools[0]).toEqual({ type: 'function', function: { name: 'record_detail', description: 'Save a detail', parameters: params.tools[0].input_schema } });
    expect(body.tool_choice).toBe('auto');
    expect(body.parallel_tool_calls).toBe(false);
    expect(body.max_completion_tokens).toBe(600);
    expect(body.temperature).toBe(0.3);
    expect(body.thinking).toBeUndefined();
  });

  it('forces a named tool, and speaks each provider\'s dialect', () => {
    const forced = toChatCompletions({ ...params, tool_choice: { type: 'tool', name: 'record_detail' } }, 'gemini');
    expect(forced.tool_choice).toEqual({ type: 'function', function: { name: 'record_detail' } });
    expect(forced.max_tokens).toBe(600);
    expect(forced.parallel_tool_calls).toBeUndefined();
    expect(toChatCompletions({ ...params, model: 'gemini-2.5-flash' }, 'gemini').reasoning_effort).toBe('none');
    const gpt5 = toChatCompletions({ ...params, model: 'gpt-5-mini' }, 'openai');
    expect(gpt5.temperature).toBeUndefined();
    expect(gpt5.reasoning_effort).toBe('low');
  });

  it('reads a reply with a tool call back as Anthropic blocks', () => {
    const msg = fromChatCompletion({
      choices: [{ finish_reason: 'tool_calls', message: { content: 'Got it.', tool_calls: [{ id: 'c1', function: { name: 'finish_screening', arguments: '{"summary":"done"}' } }] } }],
      usage: { prompt_tokens: 100, completion_tokens: 20 },
    }, 'gpt-4.1-mini');
    expect(msg.content).toEqual([{ type: 'text', text: 'Got it.' }, { type: 'tool_use', id: 'c1', name: 'finish_screening', input: { summary: 'done' } }]);
    expect(msg.stop_reason).toBe('tool_use');
    expect(msg.usage).toEqual({ input_tokens: 100, output_tokens: 20 });
  });
});

function sse(chunks) {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('streaming through OpenAICompatClient', () => {
  it('yields text deltas as they come and assembles tool calls split across chunks', async () => {
    const fetchImpl = vi.fn(async () => sse([
      { id: 'x', choices: [{ delta: { content: 'Tell me ' } }] },
      { choices: [{ delta: { content: 'more.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c9', function: { name: 'record_', arguments: '{"key":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'detail', arguments: '"notice"}' } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 50, completion_tokens: 9 } },
    ]));
    const client = new OpenAICompatClient({ apiKey: 'sk-x', baseUrl: 'https://api.openai.com/v1', providerId: 'openai', fetch: fetchImpl });
    const stream = client.messages.stream({ model: 'gpt-4.1-mini', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
    const text = [];
    for await (const e of stream) if (e.type === 'content_block_delta') text.push(e.delta.text);
    const final = await stream.finalMessage();

    expect(text).toEqual(['Tell me ', 'more.']);
    expect(final.content).toEqual([{ type: 'text', text: 'Tell me more.' }, { type: 'tool_use', id: 'c9', name: 'record_detail', input: { key: 'notice' } }]);
    expect(final.usage).toEqual({ input_tokens: 50, output_tokens: 9 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer sk-x');
    expect(JSON.parse(init.body).stream).toBe(true);
  });

  it('fails fast on a wrong key, without retrying', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), { status: 401 }));
    const client = new OpenAICompatClient({ apiKey: 'bad', baseUrl: 'https://api.openai.com/v1', providerId: 'openai', fetch: fetchImpl, maxRetries: 2 });
    await expect(client.messages.create({ model: 'gpt-4.1-mini', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({ status: 401 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
