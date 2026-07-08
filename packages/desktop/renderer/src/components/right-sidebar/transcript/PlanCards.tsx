import { useState, type ReactNode } from 'react'
import {
  IconAlertTriangle,
  IconBook,
  IconCheck,
  IconClock,
  IconGitBranch,
  IconTarget,
  IconUser,
  IconWorkflow,
} from '../../icons.js'
import type { HookEntry, HookLedger, ParsedPlan } from './plan-memo.js'

/* TBO Ship5 — faithful rebuild of the chapter plan card to the toto co-design
 * (designs/picker-codesign/cards/toto-plan-card.html): one flush instrument
 * card, single-column, foldable accordions, and a FLAT hook ledger where each
 * hook's lifecycle badge / progress strip is DERIVED from the existing
 * hookLedger lanes (no new pipeline state). Two mockup-only bits are honoured
 * as gaps, not faked: transition tasks show their parsed label (no invented
 * planted/pressured/pressed status), and the footer reads the real block.running
 * (no WEIGHT%). readerExpectation is not in the toto sample, but boss ratified
 * keeping the real data — rendered in the toto idiom after the current task. */

const HOOK_LANES: (keyof HookLedger)[] = ['open', 'advance', 'resolve', 'defer']
const PROGRESS_SEGMENTS = ['planted', 'pressured', 'pressed'] as const

/** Lifecycle badge for the non-advance lanes (advance uses the progress strip). */
function hookStateBadge(lane: keyof HookLedger, e: HookEntry): { kind: string; label: string } | null {
  if (lane === 'open') return { kind: 'new', label: 'new 新立' }
  if (lane === 'defer') return { kind: 'deferred', label: 'deferred 暂挂' }
  if (lane === 'resolve') {
    return /不\s*resolve|留作|保留|held/i.test(e.outcome ?? '')
      ? { kind: 'held', label: 'held 留存' }
      : { kind: 'resolved', label: 'resolved 已结' }
  }
  return null
}

function Foldable({
  id,
  title,
  icon,
  expanded,
  danger,
  onToggle,
  children,
}: {
  id: string
  title: string
  icon: ReactNode
  expanded: boolean
  danger?: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div className={`tx-plan-fold${expanded ? ' is-expanded' : ''}`} data-fold={id}>
      <button type="button" className="tx-plan-fold-head" aria-expanded={expanded} onClick={onToggle}>
        <span className={`tx-plan-fold-title${danger ? ' is-danger' : ''}`}>
          <span className="tx-plan-fold-ic">{icon}</span>
          {title}
        </span>
        <span className="tx-plan-fold-arrow" aria-hidden="true">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </span>
      </button>
      <div className="tx-plan-fold-body">{children}</div>
    </div>
  )
}

export function PlanCards({ plan, footer }: { plan: ParsedPlan; footer?: ReactNode }) {
  const { frontmatter: fm } = plan
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ transition: true })
  const toggle = (k: string): void => setExpanded((e) => ({ ...e, [k]: !e[k] }))

  const hookRows = HOOK_LANES.flatMap((lane) =>
    plan.hookLedger[lane].map((entry) => ({ lane, entry })),
  )

  return (
    <div className="tx-plan">
      <article className="tx-plan-card" aria-label="章节规划">
        {/* Header */}
        <header className="tx-plan-head">
          <div className="tx-plan-head-title">
            <IconTarget size={11} />
            Chapter Plan · 章节规划
          </div>
          <div className="tx-plan-chips">
            <span className="tx-plan-pchip is-hl">CH · {fm.chapter}</span>
            {fm.chapterTag && <span className="tx-plan-pchip is-hl">{fm.chapterTag}</span>}
            <span className="tx-plan-pchip">golden: {String(fm.isGoldenOpening)}</span>
          </div>
        </header>

        <div className="tx-plan-pbody">
          {/* GOAL */}
          <section className="tx-plan-goal-sec">
            <div className="tx-plan-goal-row">
              <span className="tx-plan-goal-tag">逐章大纲</span>
              {fm.threadRefs.length > 0 && (
                <div className="tx-plan-threfs">
                  {fm.threadRefs.map((t) => (
                    <span key={t} className="tx-plan-thref">{t}</span>
                  ))}
                </div>
              )}
            </div>
            <h3 className="tx-plan-goal-title">{fm.goal}</h3>
          </section>

          {/* CURRENT TASK */}
          {plan.currentTask && (
            <section className="tx-plan-task">
              <div className="tx-plan-task-title">当前任务 (Current Task)</div>
              <p className="tx-plan-task-body">{plan.currentTask}</p>
            </section>
          )}

          {/* READER EXPECTATIONS — boss-ratified real section, toto idiom */}
          {plan.readerExpectation.length > 0 && (
            <section className="tx-plan-reader-sec">
              <div className="tx-plan-reader-title">
                <IconUser size={10} />
                读者此刻在等什么
              </div>
              <ol className="tx-plan-reader-list">
                {plan.readerExpectation.map((t, i) => (
                  <li key={i} className="tx-plan-reader-it">
                    <span className="tx-plan-reader-num">{i + 1}</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* PAYOFFS — single column */}
          {(plan.payoff.deliver.length > 0 || plan.payoff.defer.length > 0) && (
            <section className="tx-plan-payoffs">
              {plan.payoff.deliver.length > 0 && (
                <div className="tx-plan-payoff-grp">
                  <div className="tx-plan-payoff-h is-deliver">
                    <IconCheck size={10} /> 该兑现
                  </div>
                  {plan.payoff.deliver.map((t, i) => (
                    <div key={i} className="tx-plan-payoff-it">
                      <span className="tx-plan-payoff-dot is-deliver" />
                      <span>{t}</span>
                    </div>
                  ))}
                </div>
              )}
              {plan.payoff.defer.length > 0 && (
                <div className="tx-plan-payoff-grp">
                  <div className="tx-plan-payoff-h is-defer">
                    <IconClock size={10} /> 暂不揭
                  </div>
                  {plan.payoff.defer.map((t, i) => (
                    <div key={i} className="tx-plan-payoff-it">
                      <span className="tx-plan-payoff-dot is-defer" />
                      <span>{t}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TRANSITIONS — foldable, default expanded */}
          {plan.transitionTasks.length > 0 && (
            <Foldable
              id="transition"
              title="过渡承担的任务"
              icon={<IconWorkflow size={11} />}
              expanded={expanded.transition ?? false}
              onToggle={() => toggle('transition')}
            >
              <div className="tx-plan-child-list">
                {plan.transitionTasks.map((t, i) => (
                  <div key={i} className="tx-plan-child">
                    {/* label is the parsed subject → title; the toto planted/
                        pressured/pressed status badge has no data source (gap #1). */}
                    <div className="tx-plan-child-row">
                      <span className="tx-plan-child-title">{t.label ?? t.text}</span>
                    </div>
                    {t.label && <p className="tx-plan-child-desc">{t.text}</p>}
                  </div>
                ))}
              </div>
            </Foldable>
          )}

          {/* KEY CHOICES — foldable, collapsed */}
          {plan.keyChoices.length > 0 && (
            <Foldable
              id="choices"
              title="关键抉择三连问"
              icon={<IconGitBranch size={11} />}
              expanded={expanded.choices ?? false}
              onToggle={() => toggle('choices')}
            >
              <div className="tx-plan-choices">
                {plan.keyChoices.map((c, i) => (
                  <div key={i} className="tx-plan-choice">
                    <span className="tx-plan-choice-stamp">{c.subject}</span>
                    <h4 className="tx-plan-choice-head">{c.decision}</h4>
                    {(c.why || c.interest || c.character) && (
                      <div className="tx-plan-choice-tris">
                        {c.why && (
                          <div className="tx-plan-tri">
                            <span className="tx-plan-tri-lbl">为什么</span>
                            <span className="tx-plan-tri-val">{c.why}</span>
                          </div>
                        )}
                        {c.interest && (
                          <div className="tx-plan-tri">
                            <span className="tx-plan-tri-lbl">利益</span>
                            <span className="tx-plan-tri-val">{c.interest}</span>
                          </div>
                        )}
                        {c.character && (
                          <div className="tx-plan-tri">
                            <span className="tx-plan-tri-lbl">人设</span>
                            <span className="tx-plan-tri-val">{c.character}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Foldable>
          )}

          {/* CHAPTER-END CHANGES — vertical list */}
          {plan.chapterEndChanges.length > 0 && (
            <section className="tx-plan-changes-sec">
              <div className="tx-plan-changes-title">章尾必须发生的改变</div>
              <div className="tx-plan-changes-list">
                {plan.chapterEndChanges.map((c, i) => (
                  <div key={i} className="tx-plan-change">
                    {c.dimension && <span className="tx-plan-change-lbl">{c.dimension}</span>}
                    <p className="tx-plan-change-text">{c.text}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* HOOK LEDGER — flat, per-hook derived lifecycle */}
          {hookRows.length > 0 && (
            <section className="tx-plan-hooks-sec" aria-label="本章 Hook 账本">
              <div className="tx-plan-hooks-title">
                <IconBook size={11} />
                本章 Hook 账本
              </div>
              {hookRows.map(({ lane, entry }, i) => {
                const badge = hookStateBadge(lane, entry)
                const active = lane === 'advance' ? entry.transition?.to : undefined
                return (
                  <div key={i} className="tx-plan-hook-row">
                    <div className="tx-plan-hook-top">
                      {entry.id && <span className="tx-plan-hook-id">{entry.id}</span>}
                      {/* terse `Hxxx → outcome` memos leave title empty — fall
                          back to the outcome so the row is never blank. */}
                      <span className="tx-plan-hook-sum">{entry.title || entry.outcome}</span>
                      {badge && (
                        <span className={`tx-plan-hook-badge is-${badge.kind}`}>{badge.label}</span>
                      )}
                    </div>
                    {lane === 'advance' && (
                      <div className="tx-plan-hook-strip">
                        {PROGRESS_SEGMENTS.map((seg) => (
                          <div
                            key={seg}
                            className={`tx-plan-seg${active === seg ? ` is-active is-${seg}` : ''}`}
                          >
                            {seg}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </section>
          )}

          {/* GUARDRAILS — foldable, collapsed */}
          {plan.guardrails.length > 0 && (
            <Foldable
              id="guardrails"
              title="SUSPENSE GUARDRAILS"
              icon={<IconAlertTriangle size={11} />}
              expanded={expanded.guardrails ?? false}
              danger
              onToggle={() => toggle('guardrails')}
            >
              <div className="tx-plan-guard-box">
                <ul className="tx-plan-guard-list">
                  {plan.guardrails.map((t, i) => (
                    <li key={i} className="tx-plan-guard-item">{t}</li>
                  ))}
                </ul>
              </div>
            </Foldable>
          )}
        </div>

        {footer && <footer className="tx-plan-foot">{footer}</footer>}
      </article>
    </div>
  )
}

export function PlanSkeleton() {
  return (
    <div className="tx-plan tx-plan-skeleton" aria-label="规划中" aria-busy="true">
      <div className="tx-plan-card">
        <header className="tx-plan-head">
          <div className="tx-plan-skel tx-plan-skel-title" />
          <div className="tx-plan-skel-tags">
            <span className="tx-plan-skel tx-plan-skel-tag" />
            <span className="tx-plan-skel tx-plan-skel-tag" />
          </div>
        </header>
        <div className="tx-plan-pbody">
          <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '92%' }} />
          <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '70%' }} />
          <div className="tx-plan-skel tx-plan-skel-line" style={{ width: '84%' }} />
        </div>
      </div>
    </div>
  )
}
