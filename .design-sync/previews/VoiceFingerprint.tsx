import { VoiceFingerprint } from '@muses/desktop'

const noop = () => {}

const voice: any = {
  forbiddenWords: ['卧槽', '牛逼'],
  catchphrases: ['别回头', '记住铜牌'],
  dialectHints: ['矿城土音'],
  sentenceLength: 'short',
  formalityLevel: 2,
}

export const Filled = () => (
  <div className="codex-detail-panel" style={{ width: 440 }}>
    <VoiceFingerprint value={voice} onChange={noop} />
  </div>
)

export const Empty = () => (
  <div className="codex-detail-panel" style={{ width: 440 }}>
    <VoiceFingerprint value={undefined} onChange={noop} />
  </div>
)
