/** The AI providers Pratibha can use. No imports, so the settings registry can read it too. */
export type AiProtocol = 'anthropic' | 'openai';
export type AiUse = 'call' | 'analysis' | 'portal';

export interface AiModelOption {
  id: string;
  label: string;
  note?: string;
}

export interface AiProvider {
  id: string;
  label: string;
  protocol: AiProtocol;
  /** Empty: the SDK's default (api.anthropic.com). */
  baseUrl: string;
  models: AiModelOption[];
  keyPlaceholder: string;
  keysUrl: string;
  /** How to keep the model from "thinking" for seconds before each reply. */
  thinking: 'disable' | 'omit';
}

export const AI_PROVIDERS: AiProvider[] = [
  {
    id: 'moonshot', label: 'Kimi (Moonshot)', protocol: 'anthropic', baseUrl: 'https://api.moonshot.ai/anthropic',
    models: [
      { id: 'kimi-k2.6', label: 'Kimi K2.6', note: 'Fast. What Pratibha runs on today.' },
      { id: 'kimi-k3', label: 'Kimi K3' },
      { id: 'kimi-k3.1-pro-highspeed', label: 'Kimi K3.1 Pro (high speed)' },
    ],
    keyPlaceholder: 'sk-...', keysUrl: 'https://platform.kimi.ai/console/api-keys', thinking: 'disable',
  },
  {
    id: 'anthropic', label: 'Claude (Anthropic)', protocol: 'anthropic', baseUrl: '',
    models: [
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', note: 'Fast; good for live calls.' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Best for reports; too slow for live calls.' },
    ],
    keyPlaceholder: 'sk-ant-...', keysUrl: 'https://console.anthropic.com/settings/keys', thinking: 'omit',
  },
  {
    id: 'openai', label: 'OpenAI (GPT)', protocol: 'openai', baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', note: 'Fast; good for live calls.' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
      { id: 'gpt-5-mini', label: 'GPT-5 mini' },
    ],
    keyPlaceholder: 'sk-...', keysUrl: 'https://platform.openai.com/api-keys', thinking: 'omit',
  },
  {
    id: 'gemini', label: 'Google Gemini', protocol: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: 'Fast; good for live calls.' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    ],
    keyPlaceholder: 'AIza...', keysUrl: 'https://aistudio.google.com/apikey', thinking: 'omit',
  },
  {
    id: 'deepseek', label: 'DeepSeek', protocol: 'anthropic', baseUrl: 'https://api.deepseek.com/anthropic',
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
    ],
    keyPlaceholder: 'sk-...', keysUrl: 'https://platform.deepseek.com/api_keys', thinking: 'disable',
  },
  {
    id: 'zai', label: 'GLM (Z.ai)', protocol: 'openai', baseUrl: 'https://api.z.ai/api/paas/v4',
    models: [
      { id: 'glm-5.4', label: 'GLM-5.4' },
      { id: 'glm-4.6', label: 'GLM-4.6' },
    ],
    keyPlaceholder: 'API key', keysUrl: 'https://z.ai/manage-apikey/apikey-list', thinking: 'omit',
  },
  {
    id: 'minimax', label: 'MiniMax', protocol: 'anthropic', baseUrl: 'https://api.minimax.io/anthropic',
    models: [
      { id: 'MiniMax-M4-Highspeed', label: 'MiniMax M4 (high speed)' },
      { id: 'MiniMax-M4', label: 'MiniMax M4' },
    ],
    keyPlaceholder: 'API key', keysUrl: 'https://platform.minimax.io/user-center/basic-information/interface-key', thinking: 'omit',
  },
];

export const AI_PROVIDER_IDS = AI_PROVIDERS.map((p) => p.id);

export function aiProvider(id: string | null | undefined): AiProvider | null {
  return AI_PROVIDERS.find((p) => p.id === id) ?? null;
}

/** Which provider an endpoint URL belongs to; Claude when there is none. */
export function providerForBaseUrl(baseUrl: string | null | undefined): AiProvider | null {
  if (!baseUrl) return aiProvider('anthropic');
  let host = '';
  try { host = new URL(baseUrl).host; } catch { return null; }
  return AI_PROVIDERS.find((p) => p.baseUrl && new URL(p.baseUrl).host === host) ?? null;
}

