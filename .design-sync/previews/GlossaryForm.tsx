import { GlossaryForm } from '@muses/desktop'

const noop = () => {}

const data: any = {
  fields: {
    铜牌: '矿城信物，可开暗门',
    七号门之变: '卷二关键事件',
    河灯节: '卷三登场节日',
  },
}

export const Filled = () => (
  <div className="codex-detail-panel" style={{ width: 560 }}>
    <GlossaryForm data={data} onChange={noop} />
  </div>
)

export const Empty = () => (
  <div className="codex-detail-panel" style={{ width: 560 }}>
    <GlossaryForm data={{ fields: {} } as any} onChange={noop} />
  </div>
)
