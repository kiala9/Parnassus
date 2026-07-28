import { ChipMenu, CmItem } from './ChipMenu'
import { IconSparkle } from '../icons'
import { useSkills } from '../../contexts/SkillsContext'
import { useSettings } from '../../contexts/SettingsContext'

export interface SkillsMenuProps {
  align?: 'left' | 'right'
  /** Production path: run enabled Oracle skill through session-backed flow (#98946 B). */
  onRunOracle?: (trigger: string) => void
}

function isOracleSkill(s: { name: string; triggers: readonly string[] }): boolean {
  if (s.name === 'oracle') return true
  return s.triggers.some((t) => /oracle|扫榜/i.test(t))
}

function oracleTrigger(s: { triggers: readonly string[] }): string {
  const hit = s.triggers.find((t) => /扫榜/.test(t))
    ?? s.triggers.find((t) => /oracle/i.test(t))
  return hit ?? '/扫榜'
}

export function SkillsMenu({ align = 'right', onRunOracle }: SkillsMenuProps) {
  const { list, setEnabled } = useSkills()
  const { openSettings } = useSettings()

  const handleToggle = (e: React.MouseEvent, name: string, current: boolean) => {
    e.stopPropagation()
    void setEnabled(name, !current)
  }

  const handleOpenSettings = () => {
    openSettings({ page: 'skills' })
  }

  const handleRunOracle = (e: React.MouseEvent, trigger: string) => {
    e.stopPropagation()
    onRunOracle?.(trigger)
  }

  return (
    <ChipMenu
      title="当前 Skills"
      align={align}
      footer={
        <button className="cm-footer-link" onClick={handleOpenSettings}>
          管理 Skills →
        </button>
      }
    >
      {list.length === 0 ? (
        <div className="cm-empty">暂无 skill — 点 "管理 Skills" 新建</div>
      ) : (
        list.map((s) => {
          const oracle = isOracleSkill(s)
          return (
            <CmItem
              key={s.name}
              icon={<IconSparkle size={11} />}
              label={oracle ? s.label : s.name}
              sub={s.description}
              status={
                <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  {oracle && s.enabled && onRunOracle ? (
                    <button
                      type="button"
                      className="skill-pill skill-pill-on"
                      data-testid="skill-run-oracle"
                      onClick={(e) => handleRunOracle(e, oracleTrigger(s))}
                    >
                      运行
                    </button>
                  ) : null}
                  <button
                    className={`skill-pill ${s.enabled ? 'skill-pill-on' : ''}`}
                    onClick={(e) => handleToggle(e, s.name, s.enabled)}
                    aria-label={s.enabled ? '禁用' : '启用'}
                  >
                    {s.enabled ? '打开' : '关闭'}
                  </button>
                </span>
              }
            />
          )
        })
      )}
    </ChipMenu>
  )
}
