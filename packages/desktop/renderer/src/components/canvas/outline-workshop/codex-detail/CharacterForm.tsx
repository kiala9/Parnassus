import { useCallback } from 'react'
import type { CharacterCodexEntry } from '@muses/writing-contracts'
import {
  IconActivity,
  IconAlertTriangle,
  IconEye,
  IconLock,
  IconTarget,
  IconTrending,
  IconUser,
} from '../../../icons.js'
import { ChipList } from './fields/ChipList.js'
import { GrowthArc } from './fields/GrowthArc.js'
import { VoiceFingerprint } from './fields/VoiceFingerprint.js'

export interface CharacterFormProps {
  readonly data: CharacterCodexEntry['data']
  readonly onChange: (data: CharacterCodexEntry['data']) => void
  /**
   * Whether the 迁移遗留 fallback block renders at all. Defaults to true so
   * existing consumers keep the previous global behavior; the V2 roles home
   * passes true only for migrated entries with non-empty legacy content.
   */
  readonly showLegacyRoleContent?: boolean
  /** Planned total chapters (bible) — forwarded to GrowthArc's milestone track. */
  readonly plannedChapters?: number | undefined
}

type CharacterRole = CharacterCodexEntry['data']['role']

const ROLE_OPTIONS: readonly { value: CharacterRole; label: string }[] = [
  { value: 'protagonist', label: '主角' },
  { value: 'antagonist', label: '反派' },
  { value: 'ally', label: '盟友' },
  { value: 'minor', label: '配角' },
  { value: 'mentioned', label: '提及' },
]

export function CharacterForm({ data, onChange, showLegacyRoleContent = true, plannedChapters }: CharacterFormProps) {
  const patch = useCallback(
    (next: Partial<CharacterCodexEntry['data']>) => {
      onChange({ ...data, ...next })
    },
    [data, onChange],
  )

  const motivation = data.motivation ?? { surface: '', hidden: '' }

  return (
    <>
      <div className="block">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconUser size={15} />
          </span>
          <h5>角色核心</h5>
          
        </div>
        <div className="block-b">
          <div className="field" data-semantic-field="data.role">
            <div className="label">
              定位
              
            </div>
            <div className="seg" role="radiogroup" aria-label="角色定位">
              {ROLE_OPTIONS.map(({ value, label }) => (
                <span
                  key={value}
                  className={data.role === value ? 'on' : ''}
                  role="radio"
                  aria-checked={data.role === value}
                  tabIndex={0}
                  onClick={() => patch({ role: value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      patch({ role: value })
                    }
                  }}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>

          <div className="field">
            <div className="label">
              双层动机
              
            </div>
            <div className="motiv">
              <div className="mcard surface">
                <div className="mtag">
                  <IconEye size={12} aria-hidden="true" />
                  表层借口 · surface
                </div>
                <textarea
                  value={motivation.surface}
                  aria-label="表层动机"
                  placeholder="表层借口"
                  onChange={(event) =>
                    patch({ motivation: { ...motivation, surface: event.currentTarget.value } })
                  }
                />
              </div>
              <div className="mcard hidden">
                <div className="mtag">
                  <IconLock size={12} aria-hidden="true" />
                  里层私欲 · hidden
                </div>
                <textarea
                  value={motivation.hidden}
                  aria-label="里层动机"
                  placeholder="里层私欲"
                  onChange={(event) =>
                    patch({ motivation: { ...motivation, hidden: event.currentTarget.value } })
                  }
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="block">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconAlertTriangle size={15} />
          </span>
          <h5>弱点 · 盲区 · 口癖 · 标志动作</h5>
          
        </div>
        <div className="block-b">
          <ChipList
            label="弱点"
            tone="danger"
            values={data.weaknesses ?? []}
            onChange={(weaknesses) => patch({ weaknesses })}
          />
          <ChipList
            label="信息盲区"
            tone="warn"
            values={data.blindSpots ?? []}
            onChange={(blindSpots) => patch({ blindSpots })}
          />
          <div className="row-2">
            <ChipList
              label="口癖白名单"
              values={data.quirkAllowlist ?? []}
              onChange={(quirkAllowlist) => patch({ quirkAllowlist })}
            />
            <ChipList
              label="标志动作"
              values={data.signatureTics ?? []}
              onChange={(signatureTics) => patch({ signatureTics })}
            />
          </div>
        </div>
      </div>

      <div className="block">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconActivity size={15} />
          </span>
          <h5>语音指纹</h5>
          
        </div>
        <div className="block-b">
          <VoiceFingerprint
            value={data.voice}
            onChange={(voice) => patch({ voice })}
          />
        </div>
      </div>

      <div className="block">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconTrending size={15} />
          </span>
          <h5>成长弧</h5>
          
        </div>
        <div className="block-b">
          <GrowthArc
            value={data.growthArc}
            onChange={(growthArc) => patch({ growthArc })}
            plannedChapters={plannedChapters}
          />
        </div>
      </div>

      <div className="block">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconTarget size={15} />
          </span>
          <h5>认知 · 当前态</h5>
          
        </div>
        <div className="block-b">
          <ChipList
            label="已知信息"
            values={data.knownInfo}
            onChange={(knownInfo) => patch({ knownInfo })}
          />
          <ChipList
            label="未知信息"
            tone="warn"
            values={data.unknownInfo}
            onChange={(unknownInfo) => patch({ unknownInfo })}
          />

          <div className="row-2">
            <div className="field" data-semantic-field="data.currentLocation">
              <label className="label" htmlFor="character-current-location">
                当前位置
                
              </label>
              <input
                id="character-current-location"
                className="inp"
                type="text"
                aria-label="当前位置"
                value={data.currentLocation ?? ''}
                onChange={(event) => patch({ currentLocation: event.currentTarget.value })}
              />
            </div>
            <div className="field" data-semantic-field="data.currentState">
              <label className="label" htmlFor="character-current-state">
                当前状态
                
              </label>
              <input
                id="character-current-state"
                className="inp"
                type="text"
                aria-label="当前状态"
                value={data.currentState ?? ''}
                onChange={(event) => patch({ currentState: event.currentTarget.value })}
              />
            </div>
          </div>

          <div className="field" data-semantic-field="data.contrastDetail">
            <label className="label" htmlFor="character-contrast-detail">
              对照细节
              
              <span className="muted">· 次要</span>
            </label>
            <textarea
              id="character-contrast-detail"
              className="inp"
              aria-label="对照细节"
              value={data.contrastDetail ?? ''}
              onChange={(event) => patch({ contrastDetail: event.currentTarget.value })}
            />
          </div>

          {showLegacyRoleContent && (
            <div className="field" data-semantic-field="data.legacyRoleContent">
              <label className="label" htmlFor="character-legacy-role-content">
                迁移遗留
                
                <span className="muted">· 只读兜底</span>
              </label>
              <textarea
                id="character-legacy-role-content"
                className="inp"
                aria-label="迁移遗留"
                value={data.legacyRoleContent ?? ''}
                readOnly
                aria-readonly="true"
              />
            </div>
          )}
        </div>
      </div>
    </>
  )
}
