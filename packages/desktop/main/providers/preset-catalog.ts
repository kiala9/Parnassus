import type { PresetProvider } from '../../shared/ipc-contract'

/**
 * P4-1 builtin preset catalog. All entries are OpenAI-compatible (chat/completions
 * endpoint accessible without transport-layer custom logic). Anthropic / Bedrock
 * deferred to a separate transport-adapter sub-project.
 *
 * baseURL placeholders marked with TODO comment require verification before T1
 * ships in production. UI exposes baseURL override in the 高级 panel so user can
 * correct without waiting on a catalog update.
 */
export const PRESET_CATALOG: readonly PresetProvider[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    envVar: 'OPENAI_API_KEY',
    letter: 'O',
    tone: 'oklch(0.55 0.13 165)',
    // P5-5: OAuth-via-ChatGPT Plus available through pi-ai's
    // openai-codex provider. Surfaces in ProviderForm 身份验证 section.
    oauthProviderKey: 'openai-codex',
    defaultModels: [
      { slug: 'gpt-5',      name: 'GPT-5',      capabilities: ['CTX:400K','推理','工具','视觉'], profile: {
        contextTokens: 400000,
        reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'gpt-5-mini', name: 'GPT-5 mini', capabilities: ['CTX:400K','工具'], profile: {
        contextTokens: 400000,
        reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    baseURL: 'https://api.anthropic.com',
    envVar: 'ANTHROPIC_API_KEY',
    letter: 'A',
    tone: 'oklch(0.62 0.14 35)',
    // Anthropic OAuth (Claude Pro/Max) via pi-ai's anthropic provider.
    // API-key path dispatches through the native anthropic-messages
    // transport (NOT openai-completions) — see model-handle T5.
    oauthProviderKey: 'anthropic',
    defaultModels: [
      // Current public aliases; live Models API remains the account-level SSOT.
      { slug: 'claude-opus-5', name: 'Claude Opus 5', capabilities: ['CTX:1M','推理','自适应','工具','视觉','PDF'], profile: {
        contextTokens: 1000000,
        maxOutputTokens: 128000,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        inputModalities: ['text', 'image', 'pdf'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-fable-5', name: 'Claude Fable 5', capabilities: ['CTX:1M','推理','自适应','工具','视觉','PDF'], profile: {
        contextTokens: 1000000,
        maxOutputTokens: 128000,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        inputModalities: ['text', 'image', 'pdf'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-sonnet-5', name: 'Claude Sonnet 5', capabilities: ['CTX:1M','推理','自适应','工具','视觉','PDF'], profile: {
        contextTokens: 1000000,
        maxOutputTokens: 128000,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        inputModalities: ['text', 'image', 'pdf'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-opus-4-8', name: 'Claude Opus 4.8', capabilities: ['CTX:1M','推理','自适应','工具','视觉','PDF'], profile: {
        contextTokens: 1000000,
        maxOutputTokens: 128000,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        inputModalities: ['text', 'image', 'pdf'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-opus-4-7', name: 'Claude Opus 4.7', capabilities: ['CTX:200K','推理','视觉'], profile: {
        contextTokens: 200000,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capabilities: ['CTX:200K','推理','视觉'], profile: {
        contextTokens: 200000,
        reasoningEfforts: ['low', 'medium', 'high', 'max'],
        adaptiveThinking: true,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', capabilities: ['CTX:200K','工具'], profile: {
        contextTokens: 200000,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'xai',
    label: 'xAI',
    baseURL: 'https://api.x.ai/v1',
    envVar: 'XAI_API_KEY',
    letter: 'X',
    tone: 'oklch(0.45 0.02 0)',
    oauthProviderKey: 'xai',
    defaultModels: [
      { slug: 'grok-4.20-multi-agent', name: 'Grok 4.20 Multi-Agent', capabilities: ['CTX:1M','推理','工具','视觉','多智能体'], profile: {
        contextTokens: 1000000,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'grok-4.5', name: 'Grok 4.5', capabilities: ['CTX:500K','推理','工具','视觉'], profile: {
        contextTokens: 500000,
        reasoningEfforts: ['low', 'medium', 'high'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'grok-3', name: 'Grok 3', capabilities: ['CTX:131K'], profile: {
        contextTokens: 131072,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    baseURL: 'https://daily-cloudcode-pa.googleapis.com',
    envVar: '',
    letter: 'G',
    tone: 'oklch(0.55 0.14 145)',
    requiresApiKey: false,
    oauthProviderKey: 'google-antigravity',
    defaultModels: [
      // User-pinned manual model: preserve it when the OAuth account catalog refreshes.
      { slug: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', capabilities: ['CTX:1M'], profile: {
        contextTokens: 1048576,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    envVar: 'DEEPSEEK_API_KEY',
    letter: 'D',
    tone: 'oklch(0.55 0.18 260)',
    defaultModels: [
      { slug: 'deepseek-chat',     name: 'DeepSeek V3',       capabilities: ['CTX:64K','工具'], profile: {
        contextTokens: 64000,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
      { slug: 'deepseek-reasoner', name: 'DeepSeek Reasoner', capabilities: ['CTX:64K','推理'], profile: {
        contextTokens: 64000,
        reasoningEfforts: ['low', 'medium', 'high'],
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    baseURL: 'https://opencode.ai/zen/go/v1',
    envVar: 'OPENCODE_API_KEY',
    letter: 'G',
    tone: '#3f4a5e',
    defaultModels: [
      { slug: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', capabilities: ['CTX:1000K','推理','工具'], profile: {
        contextTokens: 1000000,
        reasoningEfforts: ['default', 'low', 'medium', 'high', 'max'],
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
      { slug: 'deepseek-v4-pro',   name: 'DeepSeek V4 Pro',   capabilities: ['CTX:200K','推理','工具','视觉'], profile: {
        contextTokens: 200000,
        reasoningEfforts: ['default', 'low', 'medium', 'high', 'max'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'ollama',
    label: 'Ollama (本地)',
    baseURL: 'http://localhost:11434/v1',
    envVar: '',
    letter: 'O',
    tone: 'oklch(0.50 0.02 30)',
    requiresApiKey: false,
    defaultModels: [
      { slug: 'qwen3:14b',   name: 'qwen3:14b',   capabilities: ['CTX:32K','本地'], profile: {
        contextTokens: 32000,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
      { slug: 'llama3.2:8b', name: 'llama3.2:8b', capabilities: ['CTX:8K','本地'], profile: {
        contextTokens: 8000,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'alibaba',
    label: 'Alibaba (DashScope)',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    envVar: 'DASHSCOPE_API_KEY',
    letter: 'A',
    tone: 'oklch(0.62 0.18 50)',
    defaultModels: [
      { slug: 'qwen3-max',   name: 'Qwen3 Max',   capabilities: ['CTX:256K','工具','视觉'], profile: {
        contextTokens: 256000,
        reasoningEfforts: ['low', 'medium', 'high'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'qwen3-coder', name: 'Qwen3 Coder', capabilities: ['CTX:128K','工具'], profile: {
        contextTokens: 128000,
        inputModalities: ['text'],
        outputModalities: ['text'],
      } },
    ],
  },
  {
    id: 'alibaba-cn',
    label: 'Alibaba (China)',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    envVar: 'DASHSCOPE_API_KEY',
    letter: 'A',
    tone: 'oklch(0.62 0.18 50)',
    defaultModels: [],
  },
  {
    id: 'alibaba-cp',
    label: 'Alibaba Coding Plan',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    envVar: 'DASHSCOPE_API_KEY',
    letter: 'A',
    tone: 'oklch(0.62 0.18 50)',
    defaultModels: [],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envVar: 'GEMINI_API_KEY',
    letter: 'G',
    tone: 'oklch(0.62 0.15 240)',
    defaultModels: [],
  },
  {
    id: 'kimi',
    label: 'Moonshot · Kimi',
    baseURL: 'https://api.moonshot.cn/v1',
    envVar: 'MOONSHOT_API_KEY',
    letter: 'K',
    tone: 'oklch(0.42 0.05 280)',
    defaultModels: [],
  },
  {
    id: 'aihubmix',
    label: 'AIHubMix',
    baseURL: 'https://aihubmix.com/v1',
    envVar: 'AIHUBMIX_API_KEY',
    letter: 'H',
    tone: 'oklch(0.55 0.18 295)',
    defaultModels: [],
  },
  {
    id: 'abliteration',
    label: 'abliteration.ai',
    baseURL: 'https://api.abliteration.ai/v1',
    envVar: 'ABLITERATION_API_KEY',
    letter: 'a',
    tone: 'oklch(0.55 0.02 30)',
    defaultModels: [],
  },
  {
    id: 'abacus',
    label: 'Abacus',
    // TODO P4-1 T1: verify actual endpoint before ship
    baseURL: 'https://api.abacus.ai/v1',
    envVar: 'ABACUS_API_KEY',
    letter: 'A',
    tone: 'oklch(0.62 0.10 195)',
    defaultModels: [],
  },
  {
    id: '302ai',
    label: '302.AI',
    baseURL: 'https://api.302.ai/v1',
    envVar: 'AI302_API_KEY',
    letter: '3',
    tone: 'oklch(0.62 0.14 35)',
    defaultModels: [],
  },
] as const
