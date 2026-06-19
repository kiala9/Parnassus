import { MuseCard } from '@muses/desktop'

const noop = () => {}
const resolveDisplayName = (m: any) => `${m.provider} / ${m.model}`

export const Configured = () => (
  <MuseCard
    resolveDisplayName={resolveDisplayName}
    onAddModel={noop}
    onEditModel={noop}
    card={{
      agent: 'writer',
      muse: '执笔',
      role: '正文',
      desc: '逐章生成正文初稿，承接细纲与上一章的余韵。',
      tone: 'oklch(0.72 0.13 28)',
      isPlaceholder: false,
      models: [
        {
          id: 'm1',
          provider: 'anthropic',
          model: 'claude-opus-4',
          primary: true,
          tags: [],
          temperature: 1,
          contextWindow: 200000,
          reasoningEffort: 'high',
        },
        {
          id: 'm2',
          provider: 'deepseek',
          model: 'deepseek-v3',
          primary: false,
          tags: ['action'],
          temperature: 0.8,
          contextWindow: 64000,
        },
      ],
    } as any}
  />
)

export const Empty = () => (
  <MuseCard
    resolveDisplayName={resolveDisplayName}
    onAddModel={noop}
    onEditModel={noop}
    card={{
      agent: 'auditor',
      muse: '审镜',
      role: '审稿',
      desc: '逐维度审读成稿，产出结构化批注，从不擅自改文。',
      tone: 'oklch(0.7 0.12 250)',
      isPlaceholder: false,
      models: [],
    } as any}
  />
)

export const Fallback = () => (
  <MuseCard
    resolveDisplayName={resolveDisplayName}
    onAddModel={noop}
    onEditModel={noop}
    card={{
      agent: 'reviser',
      muse: '修订',
      role: '改稿',
      desc: '按审稿批注逐处改稿，只动该动的地方。',
      tone: 'oklch(0.74 0.14 145)',
      isPlaceholder: false,
      models: [
        {
          id: 'm3',
          provider: 'openai',
          model: 'gpt-4o',
          primary: false,
          tags: ['emotion'],
          temperature: 0.9,
          contextWindow: 128000,
        },
      ],
    } as any}
  />
)

export const Placeholder = () => (
  <MuseCard
    resolveDisplayName={resolveDisplayName}
    onAddModel={noop}
    onEditModel={noop}
    card={{
      agent: 'consolidator',
      muse: '归档',
      role: '整合',
      desc: '把分散的设定与细纲收束成可检索的世界观索引。',
      tone: 'oklch(0.72 0.1 85)',
      isPlaceholder: true,
      models: [],
    } as any}
  />
)
