import { WorldRuleForm } from '@muses/desktop'

const noop = () => {}

const data: any = {
  ruleType: 'power_ceiling',
  scope: 'universal',
  constraints: ['血遁每日最多一次', '动用血遁后身体留隐痛'],
  forbiddenAbilities: ['复活', '时间倒流'],
  raw: '（迁移留底）灵石为表，矿脉为里。',
}

export const PowerCeiling = () => (
  <div className="codex-detail-panel" style={{ width: 560 }}>
    <WorldRuleForm data={data} onChange={noop} />
  </div>
)
