import { ChipList } from '@muses/desktop'

const noop = () => {}

export const Default = () => (
  <div className="codex-detail-panel" style={{ width: 360 }}>
    <ChipList label="标签" values={['矿城', '复仇', '群像']} onChange={noop} />
  </div>
)

export const Danger = () => (
  <div className="codex-detail-panel" style={{ width: 360 }}>
    <ChipList label="禁用词" tone="danger" values={['卧槽', 'OK', '宝贝']} onChange={noop} />
  </div>
)

export const Warn = () => (
  <div className="codex-detail-panel" style={{ width: 360 }}>
    <ChipList label="信息盲区" tone="warn" values={['楚昭的真实身份', '铜牌来历']} onChange={noop} />
  </div>
)

export const Empty = () => (
  <div className="codex-detail-panel" style={{ width: 360 }}>
    <ChipList label="别名" values={[]} onChange={noop} />
  </div>
)
