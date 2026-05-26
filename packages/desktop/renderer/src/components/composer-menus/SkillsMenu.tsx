import { ChipMenu, CmItem } from './ChipMenu'
import { IconSparkle } from '../icons'
import { useSkills } from '../../contexts/SkillsContext'
import { useSettings } from '../../contexts/SettingsContext'

export interface SkillsMenuProps {
  align?: 'left' | 'right'
}

export function SkillsMenu({ align = 'right' }: SkillsMenuProps) {
  const { list, setEnabled } = useSkills()
  const { openSettings } = useSettings()

  const handleToggle = (e: React.MouseEvent, name: string, current: boolean) => {
    e.stopPropagation()
    void setEnabled(name, !current)
  }

  const handleOpenSettings = () => {
    openSettings({ page: 'skills' })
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
        list.map((s) => (
          <CmItem
            key={s.name}
            icon={<IconSparkle size={11} />}
            label={s.name}
            sub={s.description}
            status={
              <button
                className={`skill-pill ${s.enabled ? 'skill-pill-on' : ''}`}
                onClick={(e) => handleToggle(e, s.name, s.enabled)}
                aria-label={s.enabled ? '禁用' : '启用'}
              >
                {s.enabled ? '打开' : '关闭'}
              </button>
            }
          />
        ))
      )}
    </ChipMenu>
  )
}
