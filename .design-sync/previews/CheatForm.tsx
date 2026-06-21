import { CheatForm } from '@muses/desktop'

const noop = () => {}

const data: any = {
  cheatType: 'bestowed',
  maxLevel: 9,
  abilities: ['开矿道暗门', '夜视'],
  usageConstraints: ['需铜牌在身', '白日失效'],
  sideEffects: ['用后耳鸣'],
}

export const Bestowed = () => (
  <div className="codex-detail-panel" style={{ width: 600 }}>
    <CheatForm data={data} onChange={noop} />
  </div>
)
