import { EnvelopeFields } from '@muses/desktop'

const noop = () => {}

const base: any = {
  name: '林秋',
  aliases: ['秋娃', '铜牌少年'],
  status: 'active',
  revealChapter: 0,
  visibilityRange: [1, 41],
  tags: ['主角', '矿城'],
  description: '柴山矿奴出身，第一夜得到铜牌。',
  notes: '弧线：怯懦 → 直面。',
}

export const Default = () => (
  <div className="codex-detail-panel" style={{ width: 560 }}>
    <EnvelopeFields base={base} onChange={noop} />
  </div>
)
