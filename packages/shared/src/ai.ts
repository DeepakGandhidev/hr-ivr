/**
 * Which AI model answers, and how to talk to it.
 *
 * Every call site in the product speaks the Anthropic Messages shape
 * (`messages.create` / `messages.stream`, content blocks, tool_use). Providers
 * that accept that shape natively (Claude, Kimi, DeepSeek, MiniMax) get the
 * Anthropic SDK pointed at their endpoint. OpenAI and Gemini speak Chat
 * Completions instead, so `OpenAICompatClient` below translates both ways and
 * the call sites never know the difference.
 *
 * The platform's choice lives in settings (admin panel, AI models page). A
 * workspace may bring its own provider and key (tenant_ai_configs); when that
 * key fails, the caller falls back to the platform's model for the rest of the
 * job, so a candidate never hears a dead line because of a customer's key.
 */
import { setting } from './settingsRuntime.js';
import { openSecret } from './crypto.js';

import { AI_PROVIDERS, aiProvider, providerForBaseUrl, type AiProtocol, type AiUse } from './aiCatalog.js';
export * from './aiCatalog.js';

export interface AiTarget {
  providerId: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  source: 'platform' | 'tenant';
}

const MODEL_SETTING: Record<AiUse, string> = {
  call: 'ai.call_model',
  analysis: 'ai.analysis_model',
  portal: 'ai.portal_model',
};

/** The key saved for a provider on the AI models page. */
export function platformKey(providerId: string): string {
  const own = setting<string | null>(`integrations.ai_key_${providerId}`);
  if (own) return own;
  // The original single key still counts for the provider it was for, so
  // picking "Kimi" explicitly does not mean typing the Kimi key in again.
  const legacyUrl = setting<string>('integrations.anthropic_base_url');
  const legacyKey = setting<string | null>('integrations.anthropic_api_key');
  return legacyKey && providerForBaseUrl(legacyUrl)?.id === providerId ? legacyKey : '';
}

/**
 * The platform's model for one use. Provider empty means "as configured under
 * Integrations" - the one endpoint and key the product shipped with.
 */
export function platformTarget(use: AiUse): AiTarget {
  const model = String(setting<string>(MODEL_SETTING[use]) ?? '');
  const providerId = String(setting<string>(`ai.${use}_provider`) ?? '');
  const provider = aiProvider(providerId);
  if (!provider) {
    const baseUrl = setting<string>('integrations.anthropic_base_url') || '';
    return {
      providerId: providerForBaseUrl(baseUrl)?.id ?? 'custom',
      protocol: 'anthropic',
      baseUrl,
      apiKey: setting<string | null>('integrations.anthropic_api_key') ?? '',
      model,
      source: 'platform',
    };
  }
  return { providerId: provider.id, protocol: provider.protocol, baseUrl: provider.baseUrl, apiKey: platformKey(provider.id), model, source: 'platform' };
}

export interface TenantAiRow {
  provider: string;
  model: string;
  apiKeySealed: string;
  enabled: boolean;
}

/** A workspace's own model, or null when it has none switched on (or it cannot be read). */
export function tenantTarget(row: TenantAiRow | null | undefined): AiTarget | null {
  if (!row?.enabled) return null;
  const provider = aiProvider(row.provider);
  if (!provider || !row.model) return null;
  let apiKey = '';
  try { apiKey = openSecret(row.apiKeySealed); } catch { return null; }
  if (!apiKey) return null;
  return { providerId: provider.id, protocol: provider.protocol, baseUrl: provider.baseUrl, apiKey, model: row.model, source: 'tenant' };
}

const SAMPLING_REMOVED = [/^claude-opus-(5|4-[78])/, /^claude-sonnet-5/, /^claude-fable-5/, /^claude-mythos-5/];

/**
 * Temperature and thinking switches for one request. Each provider rejects a
 * different combination, and getting it wrong fails a whole call:
 *  - Current Claude frontier models reject temperature; Claude needs no
 *    thinking switch.
 *  - Kimi, DeepSeek think by default (seconds of dead air, and forced
 *    tool_choice is refused while thinking): switch it off.
 *  - kimi-k2.7-code and MiniMax M3.1+/M4 refuse `disabled` outright.
 *  - OpenAI-protocol providers: OpenAICompatClient drops what does not apply.
 */
export function requestExtras(target: Pick<AiTarget, 'providerId' | 'model' | 'protocol'>, temperature: number): Record<string, unknown> {
  const model = target.model ?? '';
  const isClaude = /^claude-/.test(model);
  const out: Record<string, unknown> = {};
  if (!(isClaude && SAMPLING_REMOVED.some((p) => p.test(model)))) out.temperature = temperature;
  if (target.protocol === 'openai' || isClaude) return out;
  const provider = aiProvider(target.providerId);
  const thinking = provider?.thinking ?? 'disable';
  if (thinking === 'disable' && !/^kimi-k2\.7-code/.test(model)) out.thinking = { type: 'disabled' };
  return out;
}

export function maskKey(key: string): string {
  return key ? `••••${key.slice(-4)}` : '';
}

// ---------------------------------------------------------------------------
// Chat Completions, behind the Anthropic Messages shape
// ---------------------------------------------------------------------------

type Json = Record<string, any>;

export interface OpenAICompatOptions {
  apiKey: string;
  baseUrl: string;
  providerId?: string;
  timeout?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
}

export class AiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'AiHttpError';
    this.status = status;
  }
}

const REASONING_MODEL = /^(o\d|gpt-5)/;

function systemText(system: unknown): string {
  if (!system) return '';
  if (typeof system === 'string') return system;
  if (Array.isArray(system)) return system.map((b: Json) => (typeof b === 'string' ? b : b?.text ?? '')).join('\n');
  return '';
}

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b: Json) => (b?.type === 'text' ? b.text : typeof b === 'string' ? b : '')).join('');
  return content == null ? '' : JSON.stringify(content);
}

/** Anthropic request → Chat Completions request. Exported for tests. */
export function toChatCompletions(params: Json, providerId = 'openai', stream = false): Json {
  const messages: Json[] = [];
  const system = systemText(params.system);
  if (system) messages.push({ role: 'system', content: system });

  for (const m of params.messages ?? []) {
    if (typeof m.content === 'string') {
      messages.push({ role: m.role, content: m.content });
      continue;
    }
    const blocks: Json[] = Array.isArray(m.content) ? m.content : [];
    if (m.role === 'assistant') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({
        id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
      }));
      messages.push({ role: 'assistant', content: text || (calls.length ? null : ''), ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of blocks.filter((x) => x.type === 'tool_result')) {
        messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: blockText(b.content) || (b.is_error ? 'error' : 'ok') });
      }
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (text) messages.push({ role: 'user', content: text });
    }
  }

  const model = String(params.model ?? '');
  const body: Json = { model, messages };
  const tokens = params.max_tokens;
  if (tokens) body[providerId === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = tokens;

  const reasoning = providerId === 'openai' && REASONING_MODEL.test(model);
  if (typeof params.temperature === 'number' && !reasoning) body.temperature = params.temperature;
  // Reasoning costs seconds before the first word: keep it as low as each
  // provider allows. Gemini 2.5 Flash can turn it off; 3.x cannot.
  if (reasoning) body.reasoning_effort = 'low';
  if (providerId === 'gemini') body.reasoning_effort = /^gemini-2\.5-flash/.test(model) ? 'none' : 'low';

  if (Array.isArray(params.tools) && params.tools.length) {
    body.tools = params.tools.map((t: Json) => ({
      type: 'function',
      function: { name: t.name, description: t.description ?? '', parameters: t.input_schema ?? { type: 'object', properties: {} } },
    }));
    const choice = params.tool_choice as Json | undefined;
    if (choice?.type === 'tool') body.tool_choice = { type: 'function', function: { name: choice.name } };
    else if (choice?.type === 'any') body.tool_choice = 'required';
    else if (choice?.type === 'none') body.tool_choice = 'none';
    else if (choice) body.tool_choice = 'auto';
    if (choice?.disable_parallel_tool_use && providerId === 'openai') body.parallel_tool_calls = false;
  }

  if (stream) {
    body.stream = true;
    if (providerId === 'openai') body.stream_options = { include_usage: true };
  }
  return body;
}

const STOP: Record<string, string> = { stop: 'end_turn', tool_calls: 'tool_use', function_call: 'tool_use', length: 'max_tokens', content_filter: 'refusal' };

function parseArgs(raw: string): Json {
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

/** Chat Completions response → Anthropic message. Exported for tests. */
export function fromChatCompletion(json: Json, model: string): Json {
  const choice = json?.choices?.[0] ?? {};
  const msg = choice.message ?? {};
  const content: Json[] = [];
  const text = typeof msg.content === 'string' ? msg.content : blockText(msg.content);
  if (text) content.push({ type: 'text', text });
  for (const call of msg.tool_calls ?? []) {
    content.push({ type: 'tool_use', id: call.id || `call_${content.length}`, name: call.function?.name, input: parseArgs(call.function?.arguments ?? '') });
  }
  const hasTool = content.some((c) => c.type === 'tool_use');
  return {
    id: json?.id ?? '',
    type: 'message',
    role: 'assistant',
    model: json?.model ?? model,
    content,
    stop_reason: hasTool ? 'tool_use' : STOP[choice.finish_reason] ?? 'end_turn',
    usage: { input_tokens: json?.usage?.prompt_tokens ?? 0, output_tokens: json?.usage?.completion_tokens ?? 0 },
  };
}

function isAbort(err: unknown): boolean {
  return (err as Error)?.name === 'AbortError';
}

/** A stream with the two things the call sites use: async iteration of text deltas, and finalMessage(). */
class CompatStream {
  #events: Json[] = [];
  #waiters: Array<() => void> = [];
  #done = false;
  #error: unknown = null;
  #final: Promise<Json>;

  constructor(run: (emit: (e: Json) => void) => Promise<Json>) {
    this.#final = run((e) => { this.#events.push(e); this.#wake(); }).then(
      (m) => { this.#done = true; this.#wake(); return m; },
      (err) => { this.#error = err; this.#done = true; this.#wake(); throw err; },
    );
    this.#final.catch(() => {});
  }

  #wake() {
    const w = this.#waiters; this.#waiters = [];
    for (const f of w) f();
  }

  async *[Symbol.asyncIterator]() {
    let i = 0;
    for (;;) {
      if (i < this.#events.length) { yield this.#events[i++]; continue; }
      if (this.#done) {
        if (this.#error) throw this.#error;
        return;
      }
      await new Promise<void>((r) => this.#waiters.push(r));
    }
  }

  finalMessage(): Promise<Json> {
    return this.#final;
  }
}

export class OpenAICompatClient {
  readonly messages: {
    create: (params: Json, options?: { signal?: AbortSignal }) => Promise<Json>;
    stream: (params: Json, options?: { signal?: AbortSignal }) => CompatStream;
  };

  constructor(private readonly options: OpenAICompatOptions) {
    this.messages = {
      create: (params, opts) => this.#create(params, opts?.signal),
      stream: (params, opts) => this.#stream(params, opts?.signal),
    };
  }

  get #url() {
    return `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  async #post(body: Json, signal?: AbortSignal): Promise<Response> {
    const fetchImpl = this.options.fetch ?? fetch;
    const retries = this.options.maxRetries ?? 2;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctl = new AbortController();
      const onAbort = () => ctl.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) ctl.abort();
      const timer = setTimeout(() => ctl.abort(), this.options.timeout ?? 600_000);
      try {
        const res = await fetchImpl(this.#url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.apiKey}` },
          body: JSON.stringify(body),
          signal: ctl.signal,
        });
        if (res.ok) return res;
        const text = await res.text().catch(() => '');
        let message = text.slice(0, 500);
        try { const j = JSON.parse(text); message = j?.error?.message ?? j?.[0]?.error?.message ?? message; } catch { /* plain text */ }
        lastErr = new AiHttpError(res.status, `${res.status} ${message}`.trim());
        if (res.status !== 429 && res.status < 500) throw lastErr;
      } catch (err) {
        if (signal?.aborted) throw Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
        if (err instanceof AiHttpError && err.status !== 429 && err.status < 500) throw err;
        lastErr = isAbort(err) ? new AiHttpError(408, 'Request timed out.') : err;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
    throw lastErr;
  }

  async #create(params: Json, signal?: AbortSignal): Promise<Json> {
    const res = await this.#post(toChatCompletions(params, this.options.providerId), signal);
    return fromChatCompletion(await res.json(), params.model);
  }

  #stream(params: Json, signal?: AbortSignal): CompatStream {
    return new CompatStream(async (emit) => {
      const res = await this.#post(toChatCompletions(params, this.options.providerId, true), signal);
      if (!res.body) return fromChatCompletion(await res.json(), params.model);

      let text = '';
      let finish = '';
      let usage: Json | null = null;
      let id = '';
      const calls: Array<{ id: string; name: string; args: string }> = [];
      const decoder = new TextDecoder();
      let pending = '';
      let started = false;

      const handle = (data: string) => {
        if (data === '[DONE]') return;
        let chunk: Json;
        try { chunk = JSON.parse(data); } catch { return; }
        id = chunk.id || id;
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) finish = choice.finish_reason;
        const delta = choice.delta ?? {};
        if (typeof delta.content === 'string' && delta.content) {
          if (!started) { started = true; emit({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); }
          text += delta.content;
          emit({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta.content } });
        }
        for (const tc of delta.tool_calls ?? []) {
          const i = typeof tc.index === 'number' ? tc.index : calls.length;
          calls[i] ??= { id: '', name: '', args: '' };
          if (tc.id) calls[i].id = tc.id;
          if (tc.function?.name) calls[i].name += tc.function.name;
          if (tc.function?.arguments) calls[i].args += tc.function.arguments;
        }
      };

      const reader = (res.body as any).getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, nl).trim();
            pending = pending.slice(nl + 1);
            if (line.startsWith('data:')) handle(line.slice(5).trim());
          }
        }
        if (pending.trim().startsWith('data:')) handle(pending.trim().slice(5).trim());
      } catch (err) {
        if (signal?.aborted) throw Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
        throw err;
      }

      const message = fromChatCompletion({
        id,
        model: params.model,
        choices: [{
          finish_reason: finish,
          message: {
            content: text,
            tool_calls: calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${i}`, function: { name: c.name, arguments: c.args } })),
          },
        }],
        usage: usage ?? undefined,
      }, params.model);
      emit({ type: 'message_stop' });
      return message;
    });
  }
}

export interface ClientOptions {
  timeout?: number;
  maxRetries?: number;
}

/**
 * A Messages-shaped client for a target. The Anthropic SDK is passed in so this
 * package does not depend on it.
 */
export function createAiClient(target: AiTarget, options: ClientOptions, AnthropicCtor: new (opts: any) => any): any {
  if (target.protocol === 'openai') {
    return new OpenAICompatClient({ apiKey: target.apiKey, baseUrl: target.baseUrl, providerId: target.providerId, ...options });
  }
  return new AnthropicCtor({ apiKey: target.apiKey, ...options, ...(target.baseUrl ? { baseURL: target.baseUrl } : {}) });
}

/** Cache of clients by everything they were built with. */
export function clientCache(AnthropicCtor: new (opts: any) => any) {
  const cache = new Map<string, any>();
  return (target: AiTarget, options: ClientOptions = {}) => {
    const sig = JSON.stringify([target.protocol, target.providerId, target.baseUrl, target.apiKey, options]);
    let client = cache.get(sig);
    if (!client) {
      if (cache.size > 50) cache.clear();
      client = createAiClient(target, options, AnthropicCtor);
      cache.set(sig, client);
    }
    return client;
  };
}

/** A short, safe description of why a model request failed, for logs and emails. */
export function aiErrorText(err: unknown): string {
  const e = err as { status?: number; message?: string };
  const status = e?.status ? `${e.status} ` : '';
  return `${status}${String(e?.message ?? err).replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-…').replace(/AIza[0-9A-Za-z_-]{10,}/g, 'AIza…')}`.slice(0, 300);
}

/**
 * Check a provider, model and key work: one tiny request that must call a
 * tool, because every part of the product relies on tool calling.
 */
export async function testAiTarget(target: AiTarget, AnthropicCtor: new (opts: any) => any): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const client = createAiClient(target, { timeout: 30_000, maxRetries: 0 }, AnthropicCtor);
    const response = await client.messages.create({
      model: target.model,
      max_tokens: 200,
      ...requestExtras(target, 0),
      system: 'You are a connection test. Call the tool.',
      messages: [{ role: 'user', content: 'Call record_ok with ok=true.' }],
      tools: [{ name: 'record_ok', description: 'Record that the test worked.', input_schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } }],
      tool_choice: { type: 'tool', name: 'record_ok' },
    });
    const used = (response?.content ?? []).some((c: Json) => c.type === 'tool_use' && c.name === 'record_ok');
    const latencyMs = Date.now() - started;
    return used ? { ok: true, latencyMs } : { ok: false, latencyMs, error: 'The model answered but did not use tools, which Pratibha needs.' };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, error: aiErrorText(err) };
  }
}
