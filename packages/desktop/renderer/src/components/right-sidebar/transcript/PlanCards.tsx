import type { ReactNode } from 'react'
import {
  IconAlertTriangle,
  IconBook,
  IconCheck,
  IconClock,
  IconGitBranch,
  IconLock,
  IconShield,
  IconSparkle,
  IconTarget,
  IconTrending,
  IconUser,
  IconWorkflow,
} from '../../icons.js'
import type { HookEntry, HookLedger, ParsedPlan } from './plan-memo.js'

type Lane = keyof HookLedger

const LANE_META: Record<Lane, { label: string; icon: ReactNode }> = {
  open: { label: 'open', icon: <IconLock size={13} /> },
  advance: { label: 'advance', icon: <IconTrending size={13} /> },
  resolve: { label: 'resolve', icon: <IconShield size={13} /> },
  defer: { label: 'defer', icon: <IconClock size={13} /> },
}

const LANES: Lane[] = ['open', 'advance', 'resolve', 'defer']

function laneBadge(lane: Lane, e: HookEntry): { label: string; kind: string } | null {
  if (lane === 'open') return e.isNew ? { label: 'new', kind: 'new' } : null
  if (lane === 'advance') return e.transition ? { label: e.transition.to, kind: e.transition.to } : null
  if (lane === 'resolve') {
    return /不\s*resolve|留作|保留|held/i.test(e.outcome ?? '')
      ? { label: 'held', kind: 'held' }
      : { label: 'resolved', kind: 'resolved' }
  }
  return { label: 'deferred', kind: 'deferred' }
}

function Section({
  title,
  icon,
  children,
}: {
  title: string
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <section className="tx-plan-panel">
      <div className="tx-plan-sec-title">
        <span className="tx-plan-sec-ic">{icon}</span>
        {title}
      </div>
      {children}
    </section>
  )
}

export function PlanCards({ plan }: { plan: ParsedPlan }) {
  const { frontmatter: fm } = plan
  return (
    <div className="tx-plan">
      {/* Chapter Plan 头卡 */}
      <section className="tx-plan-head" aria-label="章节规划">
        <div className="tx-plan-head-title">
          <IconTarget size={15} />
          Chapter Plan
        </div>
        <div className="tx-plan-tags">
          <span className="tx-plan-tag">CH · {fm.chapter}</span>
          {fm.chapterTag && <span className="tx-plan-tag">{fm.chapterTag}</span>}
          <span className="tx-plan-tag tx-plan-tag-mut">golden: {String(fm.isGoldenOpening)}</span>
        </div>
        <div className="tx-plan-field-label">GOAL</div>
        <div className="tx-plan-goal">{fm.goal}</div>
        {fm.threadRefs.length > 0 && (
          <div className="tx-plan-threadrow">
            <span className="tx-plan-field-label">THREAD REFS</span>
            {fm.threadRefs.map((t) => (
              <span key={t} className="tx-plan-chip">{t}</span>
            ))}
          </div>
        )}
      </section>

      {plan.currentTask && (
        <Section title="当前任务" icon={<IconBook size={14} />}>
          <p className="tx-plan-body">{plan.currentTask}</p>
        </Section>
      )}

      {plan.readerExpectation.length > 0 && (
        <Section title="读者此刻在等什么" icon={<IconUser size={14} />}>
          <ol className="tx-plan-circled">
            {plan.readerExpectation.map((t, i) => (
              <li key={i}>
                <span className="tx-plan-num">{i + 1}</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {(plan.payoff.deliver.length > 0 || plan.payoff.defer.length > 0) && (
        <section className="tx-plan-panel">
          <div className="tx-plan-twocol">
            <div>
              <div className="tx-plan-col-h tx-plan-col-deliver">
                <IconCheck size={13} /> 该兑现
              </div>
              <div className="tx-plan-mini">
                {plan.payoff.deliver.map((t, i) => (
                  <div key={i} className="tx-plan-mini-it">
                    <span className="tx-plan-dot tx-plan-dot-g" />
                    <span>{t}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="tx-plan-col-h tx-plan-col-defer">
                <IconClock size={13} /> 暂不掀
              </div>
              <div className="tx-plan-mini">
                {plan.payoff.defer.map((t, i) => (
                  <div key={i} className="tx-plan-mini-it">
                    <span className="tx-plan-dot tx-plan-dot-m" />
                    <span>{t}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {plan.transitionTasks.length > 0 && (
        <Section title="过渡承担的任务" icon={<IconWorkflow size={14} />}>
          <div className="tx-plan-rows">
            {plan.transitionTasks.map((t, i) => (
              <div key={i} className="tx-plan-row">
                {t.label && <span className="tx-plan-row-label">{t.label}</span>}
                <span className="tx-plan-row-val">{t.text}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {plan.keyChoices.length > 0 && (
        <Section title="关键抉择三连问" icon={<IconGitBranch size={14} />}>
          {plan.keyChoices.map((c, i) => (
            <div key={i} className="tx-plan-choice">
              <div className="tx-plan-choice-subj">{c.subject}</div>
              <div className="tx-plan-choice-dec">{c.decision}</div>
              <div className="tx-plan-triq">
                {c.why && (
                  <div className="tx-plan-q">
                    <span className="tx-plan-qchip">为什么</span>
                    <span className="tx-plan-qans">{c.why}</span>
                  </div>
                )}
                {c.interest && (
                  <div className="tx-plan-q">
                    <span className="tx-plan-qchip">利益</span>
                    <span className="tx-plan-qans">{c.interest}</span>
                  </div>
                )}
                {c.character && (
                  <div className="tx-plan-q">
                    <span className="tx-plan-qchip">人设</span>
                    <span className="tx-plan-qans">{c.character}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </Section>
      )}

      {plan.chapterEndChanges.length > 0 && (
        <Section title="章尾必须发生的改变" icon={<IconSparkle size={14} />}>
          <div className="tx-plan-rows">
            {plan.chapterEndChanges.map((c, i) => (
              <div key={i} className="tx-plan-row">
                {c.dimension && <span className="tx-plan-row-label">{c.dimension}</span>}
                <span className="tx-plan-row-val">{c.text}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* hook 账卡 */}
      {LANES.some((l) => plan.hookLedger[l].length > 0) && (
        <section className="tx-plan-card" aria-label="本章 hook 账">
          <div className="tx-plan-sec-title tx-plan-sec-spread">
            <span className="tx-plan-sec-left">
              <span className="tx-plan-sec-ic"><IconBook size={14} /></span>
              本章 hook 账
            </span>
            <span className="tx-plan-tag tx-plan-tag-mut">CH · {fm.chapter}</span>
          </div>
          {LANES.map((lane) =>
            plan.hookLedger[lane].length === 0 ? null : (
              <div key={lane} className={`tx-plan-lane tx-plan-lane-${lane}`}>
                <div className="tx-plan-lane-h">
                  <span className="tx-plan-sec-ic">{LANE_META[lane].icon}</span>
                  {LANE_META[lane].label}
                </div>
                {plan.hookLedger[lane].map((e, i) => {
                  const badge = laneBadge(lane, e)
                  return (
                    <div key={i} className="tx-plan-hook">
                      {e.isNew && <span className="tx-plan-badge tx-plan-badge-new">new</span>}
                      {e.id && <span className="tx-plan-hook-id">{e.id}</span>}
                      <span className="tx-plan-hook-body">
                        {e.title}
                        {e.outcome && <span className="tx-plan-hook-outcome"> → {e.outcome}</span>}
                        {e.transition && (
                          <span className="tx-plan-trans">
                            {e.transition.from}
                            <span className="tx-plan-trans-arrow">→</span>
                            {e.transition.to}
                          </span>
                        )}
                        {badge && !e.isNew && (
                          <span className={`tx-plan-badge tx-plan-badge-${badge.kind}`}>{badge.label}</span>
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>
            ),
          )}
        </section>
      )}

      {/* 不要做卡 */}
      {plan.guardrails.length > 0 && (
        <section className="tx-plan-card tx-plan-guard" aria-label="不要做">
          <div className="tx-plan-guard-title">
            <IconAlertTriangle size={14} /> 不要做
          </div>
          <div className="tx-plan-guard-sub">本章写作边界 · suspense guardrails</div>
          <ol className="tx-plan-guards">
            {plan.guardrails.map((t, i) => (
              <li key={i}>
                <span className="tx-plan-gnum">{i + 1}</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}

export function PlanSkeleton() {
  return (
    <div className="tx-plan tx-plan-skeleton" aria-label="规划中" aria-busy="true">
      <section className="tx-plan-head">
        <div className="tx-plan-skel tx-plan-skel-title" />
        <div className="tx-plan-skel-tags">
          <span className="tx-plan-skel tx-plan-skel-tag" />
          <span className="tx-plan-skel tx-plan-skel-tag" />
        </div>
        <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '92%' }} />
        <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '70%' }} />
      </section>
      <section className="tx-plan-panel">
        <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '40%' }} />
        <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '88%' }} />
      </section>
    </div>
  )
}
