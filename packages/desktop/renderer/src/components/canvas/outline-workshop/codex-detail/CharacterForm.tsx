import { useCallback } from 'react'
import {
  CodexCharacterRoleSchema,
  type CharacterCodexEntry,
} from '@muses/writing-contracts'
import type { z } from 'zod'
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
}

type CharacterRole = z.infer<typeof CodexCharacterRoleSchema>

const ROLE_OPTIONS: readonly { value: CharacterRole; label: string }[] = [
  { value: 'protagonist', label: '主角' },
  { value: 'antagonist', label: '反派' },
  { value: 'ally', label: '盟友' },
  { value: 'minor', label: '配角' },
  { value: 'mentioned', label: '提及' },
]

export function CharacterForm({ data, onChange }: CharacterFormProps) {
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
          <span className="fp">data.role · motivation</span>
        </div>
        <div className="block-b">
          <div className="field">
            <div className="label">
              定位
              <span className="fp">role</span>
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
              <span className="fp">motivation.surface / hidden</span>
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
          <span className="fp">weaknesses / blindSpots / quirkAllowlist / signatureTics</span>
        </div>
        <div className="block-b">
          <ChipList
            label="弱点"
            fieldPath="weaknesses[]"
            tone="danger"
            values={data.weaknesses ?? []}
            onChange={(weaknesses) => patch({ weaknesses })}
          />
          <ChipList
            label="信息盲区"
            fieldPath="blindSpots[]"
            tone="warn"
            values={data.blindSpots ?? []}
            onChange={(blindSpots) => patch({ blindSpots })}
          />
          <div className="row-2">
            <ChipList
              label="口癖白名单"
              fieldPath="quirkAllowlist[]"
              values={data.quirkAllowlist ?? []}
              onChange={(quirkAllowlist) => patch({ quirkAllowlist })}
            />
            <ChipList
              label="标志动作"
              fieldPath="signatureTics[]"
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
          <span className="fp">data.voice</span>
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
          <span className="fp">data.growthArc</span>
        </div>
        <div className="block-b">
          <GrowthArc
            value={data.growthArc}
            onChange={(growthArc) => patch({ growthArc })}
          />
        </div>
      </div>

      <div className="block">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconTarget size={15} />
          </span>
          <h5>认知 · 当前态</h5>
          <span className="fp">knownInfo / unknownInfo / currentLocation / currentState</span>
        </div>
        <div className="block-b">
          <ChipList
            label="已知信息"
            fieldPath="knownInfo[]"
            values={data.knownInfo}
            onChange={(knownInfo) => patch({ knownInfo })}
          />
          <ChipList
            label="未知信息"
            fieldPath="unknownInfo[]"
            tone="warn"
            values={data.unknownInfo}
            onChange={(unknownInfo) => patch({ unknownInfo })}
          />

          <div className="row-2">
            <div className="field">
              <label className="label" htmlFor="character-current-location">
                当前位置
                <span className="fp">currentLocation</span>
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
            <div className="field">
              <label className="label" htmlFor="character-current-state">
                当前状态
                <span className="fp">currentState</span>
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

          <div className="field">
            <label className="label" htmlFor="character-contrast-detail">
              对照细节
              <span className="fp">contrastDetail</span>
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

          <div className="field">
            <label className="label" htmlFor="character-legacy-role-content">
              迁移遗留
              <span className="fp">legacyRoleContent</span>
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
        </div>
      </div>
    </>
  )
}
