import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type {
  AskQuestionResponse,
  AskQuestionSegment,
  FoundationAnchorKey,
  FoundationBriefRefV1,
  FoundationBriefSupplemental,
  FoundationCommentResolution,
  FoundationEvidenceArtifact,
  FoundationEvidenceRef,
  FoundationFusionDraft,
  FoundationFusionStrategy,
  FoundationInterviewV1,
  ModelOverrideKey,
} from '../../../../shared/session'
import { FOUNDATION_FUSION_STRATEGIES } from '../../../../shared/session'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import { useProviders } from '../../hooks/use-providers'
import { useRoutingConfig } from '../../hooks/use-routing-config'
import {
  flattenEnabledModels,
  getDefaultModelOption,
  getModelOptionByKey,
  modelKey,
} from '../../utils/model-selection'
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconGitBranch,
  IconInfo,
  IconMinus,
  IconPin,
  IconShield,
  IconSparkle,
  IconUndo,
  IconX,
} from '../icons'
import { ModelMenu } from '../composer-menus/ModelMenu'
import './AskQuestionPanel.css'

const FEEDBACK_TAGS = [
  '太常规',
  '太跳脱',
  '不够长线',
  '代价不足',
  '与已有设定冲突',
] as const

type AlternativeMode = 'write' | 'fusion' | 'reroll'
type FusionDeck = 'original' | 'fusion'

const ALTERNATIVE_MODES: readonly AlternativeMode[] = ['write', 'fusion', 'reroll']

function defaultFusionDraft(): FoundationFusionDraft {
  return {
    sourceOptionIds: [],
    strategy: 'free',
  }
}

const FUSION_KIND_LABELS: Record<FoundationFusionStrategy, string> = {
  free: '自由融合',
  dominant: '主从嫁接',
  staged: '阶段递进',
  parallel: '并行分工',
  causal: '因果闭环',
}

function fusionSourceRoles(
  strategy: FoundationFusionStrategy,
  count: number,
): readonly string[] {
  const triple = count >= 3
  switch (strategy) {
    case 'dominant':
      return triple ? ['核心', '变量', '代价'] : ['核心', '变量']
    case 'staged':
      return triple ? ['前期', '中期', '终局'] : ['主线', '终局']
    case 'parallel':
      return triple ? ['支线 A', '支线 B', '支线 C'] : ['支线 A', '支线 B']
    case 'causal':
      return triple ? ['触发', '放大', '回灌'] : ['触发', '反噬']
    case 'free':
      return triple ? ['来源', '来源', '来源'] : ['来源', '来源']
  }
}

interface FusionDiagramOption {
  id: string
  label: string
}

interface FusionDiagramPath {
  id: string
  d: string
  from: FusionDiagramPoint
  to: FusionDiagramPoint
  tone?: 'brand' | 'faint'
  dashed?: boolean
  staticDash?: boolean
  sweep?: readonly [start: number, end: number]
  workshopShimmer?: FusionDiagramShimmer
  arrow?: 'left' | 'right' | 'up' | 'down'
  drawDelayMs: number
}

interface FusionDiagramShimmer {
  x: number
  y: number
  width: number
  delayMs: number
}

interface FusionDiagramMarker {
  id: string
  point: FusionDiagramPoint
  kind: 'junction' | 'sync-active'
}

interface FusionDiagramLayout {
  signature: string
  width: number
  height: number
  paths: readonly FusionDiagramPath[]
  markers: readonly FusionDiagramMarker[]
}

interface FusionDiagramPoint {
  x: number
  y: number
}

interface FusionDiagramAnchor {
  x: number
  y: number
  width: number
  height: number
  centerX: number
  centerY: number
  right: number
  bottom: number
}

function fusionArrowPath(
  point: FusionDiagramPoint,
  direction: NonNullable<FusionDiagramPath['arrow']>,
): string {
  switch (direction) {
    case 'left':
      return `M ${point.x + 6} ${point.y - 3.4} L ${point.x} ${point.y} L ${point.x + 6} ${point.y + 3.4}`
    case 'up':
      return `M ${point.x - 3.4} ${point.y + 6} L ${point.x} ${point.y} L ${point.x + 3.4} ${point.y + 6}`
    case 'down':
      return `M ${point.x - 3.4} ${point.y - 6} L ${point.x} ${point.y} L ${point.x + 3.4} ${point.y - 6}`
    case 'right':
      return `M ${point.x - 6} ${point.y - 3.4} L ${point.x} ${point.y} L ${point.x - 6} ${point.y + 3.4}`
  }
}

function fusionDiagramDescription(
  strategy: FoundationFusionStrategy,
  options: readonly FusionDiagramOption[],
  roles: readonly string[],
): string {
  const sources = options
    .map((option, index) => `${String.fromCharCode(65 + index)} 为${roles[index] ?? '来源'}“${option.label}”`)
    .join('，')
  if (options.length === 1) return `${sources}，等待选择来源 B。`
  switch (strategy) {
    case 'free':
      return `${sources}。所有来源共同汇入融合节点，生成三个自由组合候选。`
    case 'dominant':
      return `${sources}。变量与代价注入核心来源 A。`
    case 'staged':
      return `${sources}。各来源接入同一推进时间轨，依次抵达终局。`
    case 'parallel':
      return `${sources}。各支线并行运行，随后汇合。`
    case 'causal':
      return `${sources}。影响依次传递，最后由末项回灌来源 A，形成闭环。`
  }
}

function FusionDiagram({
  options,
  sourceNumbers,
  strategy,
}: {
  options: readonly FusionDiagramOption[]
  sourceNumbers: readonly string[]
  strategy: FoundationFusionStrategy
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<FusionDiagramLayout | null>(null)
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const svgId = useId().replace(/:/g, '')
  const count = options.length
  const sourceKey = options
    .map((option, index) => `${option.id}:${option.label}:${sourceNumbers[index] ?? ''}`)
    .join('|')
  const diagramSignature = `${count}:${strategy}:${sourceKey}`
  const roles = count === 1 ? ['起点'] : fusionSourceRoles(strategy, count)
  const sizeLabel = count === 3 ? '三案' : '双案'
  const kindLabel = strategy === 'free'
    ? `${sizeLabel}自由融合`
    : `${sizeLabel}路径`

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || count === 0) {
      setLayout(null)
      return undefined
    }
    let disposed = false

    const anchor = (element: Element | null): FusionDiagramAnchor | null => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      const stageRect = stage.getBoundingClientRect()
      const x = rect.left - stageRect.left
      const y = rect.top - stageRect.top
      return {
        x,
        y,
        width: rect.width,
        height: rect.height,
        centerX: x + rect.width / 2,
        centerY: y + rect.height / 2,
        right: x + rect.width,
        bottom: y + rect.height,
      }
    }

    const layout = () => {
      const stageRect = stage.getBoundingClientRect()
      if (stageRect.width === 0 || stageRect.height === 0) {
        setLayout(null)
        return
      }
      const nodes = Array.from(stage.querySelectorAll('.ask-fusion-node-anchor'))
        .map(anchor)
        .filter((item): item is FusionDiagramAnchor => Boolean(item))
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (!first || !last) {
        setLayout(null)
        return
      }

      const next: FusionDiagramPath[] = []
      const markers: FusionDiagramMarker[] = []
      let edgeIndex = 0
      const pushPath = (
        path: Omit<FusionDiagramPath, 'drawDelayMs'>,
        drawDelayMs = 220 + (++edgeIndex * 90),
      ) => next.push({ ...path, drawDelayMs })
      if (count === 1) {
        const ghost = anchor(stage.querySelector('.ask-fusion-ghost'))
        if (ghost) {
          const from = { x: first.right + 7, y: first.centerY }
          const to = { x: ghost.x - 7, y: first.centerY }
          pushPath({
            id: 'pending-guide',
            from,
            to,
            d: `M ${from.x} ${from.y} H ${to.x}`,
            tone: 'faint',
            dashed: true,
          })
        }
      } else if (strategy === 'free') {
        const merge = anchor(stage.querySelector('.ask-fusion-general-merge'))
        if (merge) {
          const targetX = merge.x - 6
          const junctionX = targetX - 72
          const junctionRadius = 4
          const directIndex = count === 3
            ? nodes.reduce((closest, node, index) =>
                Math.abs(node.centerY - merge.centerY) < Math.abs(nodes[closest]!.centerY - merge.centerY)
                  ? index
                  : closest, 0)
            : -1
          nodes.forEach((node, index) => {
            const startX = node.right + 8
            const from = { x: startX, y: node.centerY }
            const to = { x: junctionX, y: merge.centerY }
            const available = Math.max(28, to.x - startX)
            const leadX = Math.min(to.x - 28, startX + available * .52)
            const bendSpan = Math.max(18, to.x - leadX)
            const entryControlX = leadX + bendSpan * .52
            const exitControlX = to.x - Math.min(14, bendSpan * .18)
            const shimmerEnd = index === directIndex ? to.x - 5 : leadX + 3
            pushPath({
              id: `free-source-${index}`,
              from,
              to,
              d: index === directIndex
                ? `M ${from.x} ${from.y} H ${to.x}`
                : `M ${from.x} ${from.y} H ${leadX} C ${entryControlX} ${from.y}, ${exitControlX} ${to.y}, ${to.x} ${to.y}`,
              workshopShimmer: {
                x: startX,
                y: node.centerY,
                width: Math.max(18, shimmerEnd - startX),
                delayMs: index * 90,
              },
            })
          })
          markers.push({
            id: 'free-junction',
            point: { x: junctionX, y: merge.centerY },
            kind: 'junction',
          })
          const from = { x: junctionX, y: merge.centerY }
          const to = { x: targetX, y: merge.centerY }
          pushPath({
            id: 'free-trunk',
            from,
            to,
            d: `M ${from.x} ${from.y} H ${to.x}`,
            workshopShimmer: {
              x: junctionX + junctionRadius + 4,
              y: merge.centerY,
              width: Math.max(16, targetX - junctionX - junctionRadius - 6),
              delayMs: 540,
            },
          })
        }
      } else if (strategy === 'parallel') {
        const merge = anchor(stage.querySelector('.ask-fusion-parallel-merge'))
        if (merge) {
          const sourceRight = Math.max(...nodes.map((node) => node.right))
          const busX = Math.min(
            merge.x - 48,
            sourceRight + Math.max(54, (merge.x - sourceRight) * .68),
          )
          nodes.forEach((node, index) => {
            const from = { x: node.right + 6, y: node.centerY }
            const to = { x: busX, y: node.centerY }
            pushPath({
              id: `parallel-lane-${index}`,
              from,
              to,
              d: `M ${from.x} ${from.y} H ${to.x}`,
              tone: 'faint',
              workshopShimmer: {
                x: from.x,
                y: node.centerY,
                width: Math.max(18, busX - from.x - 5),
                delayMs: 0,
              },
            })
          })
          markers.push({
            id: 'parallel-sync-center',
            point: { x: busX, y: merge.centerY },
            kind: 'sync-active',
          })
          const busFrom = { x: busX, y: first.centerY }
          const busTo = { x: busX, y: last.centerY }
          pushPath({
            id: 'parallel-bus',
            from: busFrom,
            to: busTo,
            d: `M ${busFrom.x} ${busFrom.y} V ${busTo.y}`,
            tone: 'faint',
            staticDash: true,
          })
          const mergeFrom = { x: busX, y: merge.centerY }
          const mergeTo = { x: merge.x - 6, y: merge.centerY }
          pushPath({
            id: 'parallel-merge',
            from: mergeFrom,
            to: mergeTo,
            d: `M ${mergeFrom.x} ${mergeFrom.y} H ${mergeTo.x}`,
            workshopShimmer: {
              x: busX + 5,
              y: merge.centerY,
              width: Math.max(16, merge.x - busX - 11),
              delayMs: 540,
            },
          })
        }
      } else if (strategy === 'staged') {
        const railY = Math.max(...nodes.map((node) => node.bottom)) + 13
        const railEnd = last.centerX + Math.max(34, (last.centerX - first.centerX) * .14)
        nodes.forEach((node, index) => {
          const from = { x: node.centerX, y: node.bottom + 4 }
          const to = { x: node.centerX, y: railY }
          pushPath({
            id: `stage-stem-${index}`,
            from,
            to,
            d: `M ${from.x} ${from.y} V ${to.y}`,
            tone: 'faint',
          })
        })
        const railFrom = { x: first.centerX, y: railY }
        const railTo = { x: railEnd, y: railY }
        pushPath({
          id: 'stage-rail',
          from: railFrom,
          to: railTo,
          d: `M ${railFrom.x} ${railFrom.y} H ${railTo.x}`,
          sweep: [0.18, 0.62],
          arrow: 'right',
        })
      } else if (strategy === 'causal') {
        for (let index = 0; index < nodes.length - 1; index += 1) {
          const current = nodes[index]!
          const following = nodes[index + 1]!
          const from = { x: current.right + 7, y: current.centerY }
          const to = { x: following.x - 7, y: following.centerY }
          const phaseStart = count === 3 ? 0.12 + index * .18 : 0.15
          const phaseEnd = count === 3 ? phaseStart + .18 : 0.42
          pushPath({
            id: `causal-forward-${index}`,
            from,
            to,
            d: `M ${from.x} ${from.y} H ${to.x}`,
            sweep: [phaseStart, phaseEnd],
            arrow: 'right',
          })
        }
        const arcY = Math.max(...nodes.map((node) => node.bottom)) + 22
        const corner = 10
        const from = { x: last.centerX, y: last.bottom + 5 }
        const to = { x: first.centerX, y: first.bottom + 5 }
        pushPath({
          id: 'causal-return',
          from,
          to,
          d: `M ${from.x} ${from.y} V ${arcY - corner} Q ${from.x} ${arcY} ${from.x - corner} ${arcY} H ${to.x + corner} Q ${to.x} ${arcY} ${to.x} ${arcY - corner} V ${to.y}`,
          sweep: count === 3 ? [0.50, 0.82] : [0.44, 0.80],
          arrow: 'up',
        })
      } else if (strategy === 'dominant') {
        nodes.slice(1).forEach((node, index) => {
          const startX = node.x - 7
          const endY = Math.min(Math.max(node.centerY, first.y + 12), first.bottom - 12)
          const bend = Math.max(22, (startX - first.right) * .5)
          const from = { x: startX, y: node.centerY }
          const to = { x: first.right + 7, y: endY }
          pushPath({
            id: `dominant-injection-${index}`,
            from,
            to,
            d: `M ${from.x} ${from.y} C ${from.x - bend} ${from.y}, ${to.x + bend} ${to.y}, ${to.x} ${to.y}`,
            sweep: [0.18 + index * .06, 0.44 + index * .06],
            arrow: 'left',
          })
        })
      }
      if (disposed) return
      setLayout({
        signature: diagramSignature,
        width: stageRect.width,
        height: stageRect.height,
        paths: next,
        markers,
      })
    }

    layout()
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(layout)
    observer?.observe(stage)
    stage.querySelectorAll(
      '.ask-fusion-node-anchor, .ask-fusion-ghost, .ask-fusion-general-merge, .ask-fusion-parallel-merge',
    ).forEach((element) => observer?.observe(element))
    if (typeof document !== 'undefined' && document.fonts) {
      void document.fonts.ready.then(() => {
        if (!disposed) layout()
      })
    }
    return () => {
      disposed = true
      observer?.disconnect()
    }
  }, [count, diagramSignature, strategy])

  const renderNode = (index: number, role: string, className = '') => {
    const option = options[index]
    if (!option) return null
    return (
      <span className="ask-fusion-node-anchor" key={option.id}>
        <span
          className={`ask-fusion-node${className}`}
          data-role={role}
          style={{ animationDelay: `${index * 70}ms` }}
        >
          <b>{String.fromCharCode(65 + index)}</b>
          <span className="ask-fusion-node-copy">
            <em>{role}</em>
            <strong title={option.label}>{option.label}</strong>
          </span>
          <i>{sourceNumbers[index]}</i>
        </span>
      </span>
    )
  }

  if (count === 0) {
    return (
      <span className="ask-fusion-trail-empty">
        <strong>按顺序点选上方原始卡片</strong>
        <small>第 1 张记为 A，之后自动接为 B / C</small>
      </span>
    )
  }

  const diagramClass = count === 1
    ? 'is-pending'
    : `is-${strategy}`
  const ariaLabel = count === 1
    ? '已选择来源 A，等待来源 B'
    : `${sizeLabel}${FUSION_KIND_LABELS[strategy]}`
  const activeLayout = layout?.signature === diagramSignature ? layout : null
  const diagramDescription = fusionDiagramDescription(strategy, options, roles)

  return (
    <div
      key={diagramSignature}
      ref={stageRef}
      className={`ask-fusion-diagram ${diagramClass}`}
      data-diagram={count === 1 ? 'pending' : strategy}
      role="img"
      aria-label={ariaLabel}
      aria-describedby={`${svgId}-description`}
    >
      <span id={`${svgId}-description`} className="ask-fusion-diagram-description">
        {diagramDescription}
      </span>
      {count >= 2 && <span className="ask-fusion-diagram-kind">{kindLabel}</span>}
      <svg
        className="ask-fusion-diagram-links"
        viewBox={activeLayout ? `0 0 ${activeLayout.width} ${activeLayout.height}` : undefined}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {(activeLayout?.paths ?? []).map((path) => (
          <g key={path.id} data-tone={path.tone ?? 'brand'} data-edge-id={path.id}>
            {path.dashed ? (
              <path
                className="ask-fusion-link is-dashed"
                data-edge-id={path.id}
                d={path.d}
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              <>
                <path
                  className={`ask-fusion-link-guide${path.staticDash ? ' is-static-dash' : ''}`}
                  d={path.d}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  className={`ask-fusion-link${path.staticDash ? ' is-static-dash' : ''}`}
                  data-edge-id={path.id}
                  d={path.d}
                  pathLength={1}
                  style={{ animationDelay: `${path.drawDelayMs}ms` }}
                  vectorEffect="non-scaling-stroke"
                />
                {!reducedMotion && path.sweep && (() => {
                  const [phaseStart, phaseEnd] = path.sweep
                  const fadeIn = Math.min(phaseStart + .025, phaseEnd)
                  const fadeOut = Math.max(phaseEnd - .025, fadeIn)
                  return (
                    <path
                      className="ask-fusion-link-sweep"
                      data-edge-id={path.id}
                      d={path.d}
                      pathLength={1}
                      strokeDasharray=".12 1.18"
                      strokeDashoffset="0"
                      opacity="0"
                      vectorEffect="non-scaling-stroke"
                    >
                      <animate
                        data-flow-motion="true"
                        attributeName="stroke-dashoffset"
                        values="0;0;-0.88;-0.88"
                        keyTimes={`0;${phaseStart};${phaseEnd};1`}
                        dur="5.2s"
                        repeatCount="indefinite"
                      />
                      <animate
                        data-flow-opacity="true"
                        attributeName="opacity"
                        values="0;0;1;1;0;0"
                        keyTimes={`0;${phaseStart};${fadeIn};${fadeOut};${phaseEnd};1`}
                        dur="5.2s"
                        repeatCount="indefinite"
                      />
                    </path>
                  )
                })()}
                {!reducedMotion && path.workshopShimmer && (
                  <foreignObject
                    className="ask-fusion-workshop-shimmer"
                    data-edge-id={path.id}
                    x={path.workshopShimmer.x}
                    y={path.workshopShimmer.y - 3}
                    width={path.workshopShimmer.width}
                    height="6"
                  >
                    <span className="ask-fusion-workshop-shimmer-track">
                      <i style={{ animationDelay: `${path.workshopShimmer.delayMs}ms` }} />
                    </span>
                  </foreignObject>
                )}
              </>
            )}
            {path.arrow && (
              <path
                className="ask-fusion-arrow"
                data-edge-id={path.id}
                d={fusionArrowPath(path.to, path.arrow)}
                style={{ animationDelay: `${path.drawDelayMs + 430}ms` }}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        ))}
        {(activeLayout?.markers ?? []).map((marker) => (
          <g
            key={marker.id}
            className={`ask-fusion-marker is-${marker.kind}`}
            data-marker-id={marker.id}
            transform={`translate(${marker.point.x} ${marker.point.y})`}
          >
            {marker.kind === 'junction' ? (
              <circle className="ask-fusion-marker-dot" r="4" />
            ) : (
              <rect className="ask-fusion-marker-shell" x="-7" y="-3.5" width="14" height="7" rx="3.5" />
            )}
          </g>
        ))}
      </svg>
      {count === 1 ? (
        <>
          {renderNode(0, '起点')}
          <span className="ask-fusion-ghost">再选一张作为 B</span>
        </>
      ) : strategy === 'free' ? (
        <>
          <span className="ask-fusion-general-rows">
            {options.map((option, index) => renderNode(index, roles[index] ?? '来源'))}
          </span>
          <span className="ask-fusion-general-merge-wrap">
            <span className="ask-fusion-general-merge">融合</span>
            <small>3 个候选 · 自由组合</small>
          </span>
        </>
      ) : strategy === 'dominant' ? (
        <>
          <span className="ask-fusion-core">
            {renderNode(0, roles[0] ?? '核心')}
          </span>
          <span className="ask-fusion-branches">
            {options.slice(1).map((option, index) =>
              renderNode(index + 1, roles[index + 1] ?? '变量'))}
          </span>
        </>
      ) : strategy === 'parallel' ? (
        <>
          <span className="ask-fusion-lanes">
            {options.map((option, index) => renderNode(index, roles[index] ?? '支线'))}
          </span>
          <span className="ask-fusion-parallel-merge">汇合</span>
        </>
      ) : (
        <>
          {options.map((option, index) => renderNode(index, roles[index] ?? '来源'))}
          {strategy === 'causal' && (
            <span className="ask-fusion-return">
              {count === 3 ? 'C 的代价回灌 A' : 'B 与 A 双向欠债'}
            </span>
          )}
        </>
      )}
    </div>
  )
}

function restoredSelectedId(segment: AskQuestionSegment): string | null {
  return segment.response?.kind === 'option' ? segment.response.optionId : null
}

function restoredNote(segment: AskQuestionSegment): string {
  if (segment.response?.kind === 'option') return segment.response.note ?? ''
  if (segment.response?.kind === 'freeform') return segment.response.text
  return ''
}

function restoredAlternativeMode(
  segment: AskQuestionSegment,
  interview: FoundationInterviewV1 | undefined,
): AlternativeMode {
  if (!interview) return 'write'
  if (segment.response?.kind === 'option') {
    const optionId = segment.response.optionId
    const choseFusion = segment.foundationFusion?.generation?.candidates
      .some((candidate) => candidate.id === optionId) ?? false
    return choseFusion ? 'fusion' : 'write'
  }
  if (segment.response) return 'write'
  return segment.foundationFusion ? 'fusion' : 'write'
}

function restoredFusionDeck(segment: AskQuestionSegment): FusionDeck {
  return segment.foundationFusion?.generation
    ? 'fusion'
    : 'original'
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

export interface AskQuestionPanelProps {
  messageId: string
  segment: AskQuestionSegment
  interview?: FoundationInterviewV1
  sending: boolean
  error: string | null
  onAnswer: (response: AskQuestionResponse) => Promise<void>
  onCommand: (command: IpcRequest['foundation:command']['command']) => Promise<void>
}

export interface FoundationBriefPanelProps {
  interview: FoundationInterviewV1
  sending: boolean
  error: string | null
  onCommand: (command: IpcRequest['foundation:command']['command']) => Promise<void>
  onClose?: () => void
}

interface FoundationBriefAnchorRow {
  key: string
  anchorKey?: FoundationAnchorKey
  supplementalId?: string
  label: string
  value: string
  summary: string | undefined
  previewNumber: string
  previewTitle: string
  previewDescription: string
  previewConsequence: string | undefined
  previewComment: string | undefined
  commentResolution: FoundationCommentResolution | undefined
  previewEvidence: FoundationEvidenceCitation[]
}

interface FoundationEvidenceCitation {
  readonly artifact: FoundationEvidenceArtifact
  readonly ref: FoundationEvidenceRef
  /** Exact V3 snapshots win; legacy references may fall back to the archived record. */
  readonly source: 'exact_snapshot' | 'legacy_archive'
  readonly content: string
}

function commentResolutionLabel(
  resolution: FoundationCommentResolution | undefined,
): string | undefined {
  if (!resolution) return undefined
  if (resolution.status === 'grounded') return '已检索'
  if (resolution.status === 'self_contained') return '本地理解'
  return '待确认'
}

function foundationOptionDecisionValue(option: AskQuestionSegment['options'][number]): string {
  return [
    option.label,
    `方案正文：${option.description}`,
    ...(option.consequence ? [`长期影响/代价：${option.consequence}`] : []),
  ].join('\n')
}

interface FoundationDecisionValueParts {
  readonly title: string
  readonly description: string
  readonly consequence?: string
}

type FoundationDecisionRef =
  | { readonly kind: 'anchor'; readonly key: FoundationAnchorKey }
  | { readonly kind: 'supplemental'; readonly id: string }

interface FoundationDerivedClaim {
  readonly text: string
  readonly decisionRefs: FoundationDecisionRef[]
}

type FoundationWeakLinkDispositionKind = 'revise' | 'accept_risk' | 'mark_non_blocking'

const FOUNDATION_WEAK_LINK_OPTIONS: ReadonlyArray<{
  readonly kind: FoundationWeakLinkDispositionKind
  readonly label: string
  readonly hint: string
  readonly title: string
}> = [{
  kind: 'revise',
  label: '转回改',
  hint: '返回关联决定重新回答',
  title: '保存处置后回到首个关联决定',
}, {
  kind: 'accept_risk',
  label: '接受风险',
  hint: '保留风险并写入 Brief',
  title: '保留这一风险，并写入处置记录',
}, {
  kind: 'mark_non_blocking',
  label: '标记不阻塞',
  hint: '不阻止确认，交给 Architect 自由处理',
  title: '不阻止确认；该缺口交给 Architect 自由处理',
}]

interface FoundationWeakLink {
  readonly id: string
  readonly kind: string
  readonly statement: string
  readonly decisionRefs: FoundationDecisionRef[]
  readonly severity: string
  readonly missingInformation?: string
}

/**
 * Kept local until older persisted Briefs have fully migrated. This gives the
 * renderer a strictly feature-detected V3 surface rather than assuming a
 * versioned session has every new field present.
 */
interface FoundationBriefSynthesisV3 {
  readonly projectDefinition?: FoundationDerivedClaim
  readonly coherenceClaims: FoundationDerivedClaim[]
  readonly serializationLogic: {
    readonly repeatableLoop?: FoundationDerivedClaim
    readonly escalationPath?: FoundationDerivedClaim
    readonly oppositionPressure?: FoundationDerivedClaim
    readonly costPropagation?: FoundationDerivedClaim
  }
  readonly terminalPromise?: FoundationDerivedClaim
  readonly weakLinks: FoundationWeakLink[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readDecisionRefs(value: unknown): FoundationDecisionRef[] {
  if (!Array.isArray(value)) return []
  const decisionRefs: FoundationDecisionRef[] = []
  for (const candidate of value as unknown[]) {
    if (!isPlainRecord(candidate) || typeof candidate.kind !== 'string') continue
    if (candidate.kind === 'anchor' && typeof candidate.key === 'string') {
      decisionRefs.push({ kind: 'anchor', key: candidate.key as FoundationAnchorKey })
      continue
    }
    if (candidate.kind === 'supplemental' && typeof candidate.id === 'string') {
      decisionRefs.push({ kind: 'supplemental', id: candidate.id })
    }
  }
  return decisionRefs
}

function readDerivedClaim(value: unknown): FoundationDerivedClaim | undefined {
  if (!isPlainRecord(value) || typeof value.text !== 'string') return undefined
  const text = value.text.trim()
  if (!text) return undefined
  return {
    text,
    decisionRefs: readDecisionRefs(value.decisionRefs),
  }
}

function readWeakLink(value: unknown): FoundationWeakLink | undefined {
  if (
    !isPlainRecord(value)
    || typeof value.id !== 'string'
    || typeof value.kind !== 'string'
    || typeof value.statement !== 'string'
    || typeof value.severity !== 'string'
  ) return undefined

  const statement = value.statement.trim()
  if (!statement) return undefined
  return {
    id: value.id,
    kind: value.kind,
    statement,
    decisionRefs: readDecisionRefs(value.decisionRefs),
    severity: value.severity,
    ...(typeof value.missingInformation === 'string' && value.missingInformation.trim()
      ? { missingInformation: value.missingInformation.trim() }
      : {}),
  }
}

function readFoundationBriefSynthesisV3(brief: unknown): FoundationBriefSynthesisV3 | undefined {
  if (!isPlainRecord(brief) || brief.version !== 3 || !isPlainRecord(brief.synthesis)) return undefined
  const synthesis = brief.synthesis
  const serialization = isPlainRecord(synthesis.serializationLogic)
    ? synthesis.serializationLogic
    : {}
  const projectDefinition = readDerivedClaim(synthesis.projectDefinition)
  const coherenceClaims = Array.isArray(synthesis.coherenceClaims)
    ? synthesis.coherenceClaims.flatMap((claim) => {
        const parsed = readDerivedClaim(claim)
        return parsed ? [parsed] : []
      })
    : []
  const repeatableLoop = readDerivedClaim(serialization.repeatableLoop)
  const escalationPath = readDerivedClaim(serialization.escalationPath)
  const oppositionPressure = readDerivedClaim(serialization.oppositionPressure)
  const costPropagation = readDerivedClaim(serialization.costPropagation)
  const terminalPromise = readDerivedClaim(synthesis.terminalPromise)
  const weakLinks = Array.isArray(synthesis.weakLinks)
    ? synthesis.weakLinks.flatMap((weakLink) => {
        const parsed = readWeakLink(weakLink)
        return parsed ? [parsed] : []
      })
    : []

  if (
    !projectDefinition
    && coherenceClaims.length === 0
    && !repeatableLoop
    && !escalationPath
    && !oppositionPressure
    && !costPropagation
    && !terminalPromise
    && weakLinks.length === 0
  ) return undefined

  return {
    ...(projectDefinition ? { projectDefinition } : {}),
    coherenceClaims,
    serializationLogic: {
      ...(repeatableLoop ? { repeatableLoop } : {}),
      ...(escalationPath ? { escalationPath } : {}),
      ...(oppositionPressure ? { oppositionPressure } : {}),
      ...(costPropagation ? { costPropagation } : {}),
    },
    ...(terminalPromise ? { terminalPromise } : {}),
    weakLinks,
  }
}

function evidenceKindLabel(kind: FoundationEvidenceArtifact['kind']): string {
  switch (kind) {
    case 'source_message': return '来源消息'
    case 'question': return '追问'
    case 'card': return '方案卡'
    case 'fusion_recipe': return '融合 Recipe'
    case 'fusion_card': return '融合方案卡'
    case 'decision': return '作者决定'
    case 'comment': return '作者补充'
    case 'brief': return 'Foundation Brief'
  }
}

function parsedEvidenceRecord(content: string): Record<string, unknown> | undefined {
  const source = content.trim()
  if (!/^[{[]/.test(source)) return undefined
  try {
    const parsed: unknown = JSON.parse(source)
    return isPlainRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function readableRecordText(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  const values = keys.flatMap((key) =>
    typeof record[key] === 'string' && record[key].trim()
      ? [record[key].trim()]
      : [])
  return values.length > 0 ? values.join('\n') : undefined
}

function readableEvidenceContent(
  artifact: FoundationEvidenceArtifact,
  content: string,
): string {
  const record = parsedEvidenceRecord(content)
  const source = content.trim()
  if (!record) {
    return /^[{[]/.test(source)
      ? '该归档记录尚无法以可阅读格式显示。'
      : source || '此归档记录未保存可阅读正文。'
  }

  if (artifact.kind === 'question') {
    return readableRecordText(record, ['question'])
      ?? artifact.title
      ?? '该追问未保存可阅读正文。'
  }
  if (artifact.kind === 'decision') {
    const response = isPlainRecord(record.response) ? record.response : undefined
    const choice = response?.kind === 'option' && typeof response.optionId === 'string'
      ? `已选择方案：${response.optionId}`
      : response?.kind === 'freeform' && typeof response.text === 'string'
        ? `作者自定义：${response.text}`
        : undefined
    const reason = typeof record.reason === 'string' && record.reason.trim()
      ? `补充：${record.reason.trim()}`
      : undefined
    return [choice, reason].filter((item): item is string => Boolean(item)).join('\n')
      || '该作者决定未保存可阅读正文。'
  }
  if (artifact.kind === 'fusion_recipe') {
    const strategy = typeof record.strategy === 'string' ? record.strategy : undefined
    const sources = Array.isArray(record.sourceOptionIds)
      ? record.sourceOptionIds.filter((value): value is string => typeof value === 'string').join(' → ')
      : undefined
    const instruction = typeof record.instruction === 'string' && record.instruction.trim()
      ? `说明：${record.instruction.trim()}`
      : undefined
    return [
      strategy ? `路径：${strategy}` : undefined,
      sources ? `来源：${sources}` : undefined,
      instruction,
    ].filter((item): item is string => Boolean(item)).join('\n') || '该融合 Recipe 未保存可阅读正文。'
  }
  if (artifact.kind === 'brief') {
    const synthesis = isPlainRecord(record.synthesis) ? record.synthesis : undefined
    const projectDefinition = synthesis && isPlainRecord(synthesis.projectDefinition)
      ? synthesis.projectDefinition
      : undefined
    return readableRecordText(projectDefinition ?? record, [
      'text',
      'narrativeSummary',
      'sourceSummary',
      'summary',
    ]) ?? '该 Brief 归档未保存可阅读摘要。'
  }
  return readableRecordText(record, ['text', 'content', 'description', 'summary', 'statement', 'value'])
    ?? '该归档记录尚无法以可阅读格式显示。'
}

function resolveFoundationEvidenceCitations(
  archive: FoundationInterviewV1['evidenceArchive'],
  refs: readonly FoundationEvidenceRef[] | undefined,
  requireExactSnapshot: boolean,
): FoundationEvidenceCitation[] {
  if (!archive || !refs?.length) return []
  const citations: FoundationEvidenceCitation[] = []
  const seen = new Set<string>()
  for (const ref of refs) {
    const artifact = archive.artifacts.find((candidate) =>
      candidate.artifactId === ref.artifactId
      && candidate.revision === ref.revision
      && candidate.contentHash === ref.contentHash)
    if (!artifact) continue
    const snapshot = ref.excerptSnapshot
    const exactSnapshot = typeof snapshot === 'string'
      && snapshot.trim().length > 0
      && artifact.content.includes(snapshot)
      ? snapshot
      : undefined
    const hasExactSnapshot = exactSnapshot !== undefined
    if (!hasExactSnapshot && requireExactSnapshot) continue
    const source = hasExactSnapshot ? 'exact_snapshot' : 'legacy_archive'
    const key = `${ref.artifactId}:${ref.revision}:${ref.contentHash}:${ref.excerptHash}:${source}`
    if (seen.has(key)) continue
    seen.add(key)
    citations.push({
      artifact,
      ref,
      source,
      content: exactSnapshot ?? artifact.content,
    })
  }
  return citations
}

function FoundationEvidenceCitationCard({
  citation,
  previewTitle,
  previewDescription,
}: {
  citation: FoundationEvidenceCitation
  previewTitle: string
  previewDescription: string
}) {
  const { artifact, content } = citation
  const record = parsedEvidenceRecord(content)
  const isCard = artifact.kind === 'card' || artifact.kind === 'fusion_card'
  const title = record && typeof record.label === 'string' && record.label.trim()
    ? record.label.trim()
    : artifact.title ?? evidenceKindLabel(artifact.kind)
  const description = record && typeof record.description === 'string' && record.description.trim()
    ? record.description.trim()
    : undefined
  const consequence = record && typeof record.consequence === 'string' && record.consequence.trim()
    ? record.consequence.trim()
    : undefined
  const comment = record && typeof record.comment === 'string' && record.comment.trim()
    ? record.comment.trim()
    : record && typeof record.reason === 'string' && record.reason.trim()
      ? record.reason.trim()
      : record && typeof record.structureLabel === 'string' && record.structureLabel.trim()
        ? `融合结构：${record.structureLabel.trim()}`
        : undefined
  const sameAsPreview = isCard
    && title === previewTitle
    && Boolean(description)
    && description === previewDescription
  const sourceLabel = citation.source === 'exact_snapshot' ? '精确摘录' : '兼容归档回退'

  return (
    <span className="ask-option-evidence-card" data-evidence-kind={artifact.kind}>
      <b>{sourceLabel} · {evidenceKindLabel(artifact.kind)}</b>
      {isCard ? (
        sameAsPreview ? (
          <small>与上方当前方案卡一致，已省略重复正文。</small>
        ) : (
          <>
            <strong className="ask-option-title">{title}</strong>
            <span className="ask-option-mechanism">{description ?? '该方案卡未保存可阅读方案正文。'}</span>
            <span className="ask-option-tradeoff">
              <em>权衡 Tradeoff</em>
              {consequence ?? '未提供额外权衡。'}
            </span>
            <span className="ask-option-comment">
              <em>补充 Comment</em>
              {comment ?? '未补充。'}
            </span>
          </>
        )
      ) : (
        <small>{readableEvidenceContent(artifact, content)}</small>
      )}
    </span>
  )
}

function FoundationClaimCopy({ text }: { text: string }) {
  const disclosureLimit = 260
  if (text.length <= disclosureLimit) {
    return <p className="ask-brief-claim-copy">{text}</p>
  }
  return (
    <details className="ask-brief-claim-disclosure">
      <summary>
        <span>{text.slice(0, disclosureLimit).trimEnd()}…</span>
        <small>展开全文</small>
      </summary>
      <p className="ask-brief-claim-copy">{text}</p>
    </details>
  )
}

function parseFoundationDecisionValue(value: string): FoundationDecisionValueParts | undefined {
  const match = value.match(/^([^\r\n]+)\r?\n方案正文：([\s\S]*?)(?:\r?\n长期影响\/代价：([\s\S]+))?$/)
  if (!match) return undefined

  const title = match[1]?.trim()
  const description = match[2]?.trim()
  const consequence = match[3]?.trim()
  if (!title || !description) return undefined

  return {
    title,
    description,
    ...(consequence ? { consequence } : {}),
  }
}

interface FoundationBriefPreviewState {
  rowKey: string
  left: number
  top: number
  width: number
  maxHeight: number
}

function foundationBriefPreviewPlacement(target: HTMLElement): Omit<FoundationBriefPreviewState, 'rowKey'> {
  const gutter = 12
  const gap = 10
  const width = Math.min(370, Math.max(240, window.innerWidth - gutter * 2))
  const rect = target.getBoundingClientRect()
  const left = rect.right + gap + width <= window.innerWidth - gutter
    ? rect.right + gap
    : Math.max(gutter, rect.left - gap - width)
  const top = Math.min(
    Math.max(gutter, rect.top - 36),
    Math.max(gutter, window.innerHeight - 280),
  )
  return {
    left,
    top,
    width,
    maxHeight: Math.max(180, window.innerHeight - top - gutter),
  }
}

function metric(value: number | undefined, reported: number, calls: number): string {
  if (value === undefined) return `未报告（${reported}/${calls} 次有指标）`
  return `${value.toLocaleString()}（${reported}/${calls} 次有指标）`
}

function FoundationUsage({ interview }: { interview: FoundationInterviewV1 }) {
  const usage = interview.usage
  return (
    <>
      <div className="ask-cost-grid" aria-label="访谈累计用量">
        <span>调用 {usage.calls}</span>
        <span>Prompt {usage.promptTokens.toLocaleString()}</span>
        <span>Output {usage.completionTokens.toLocaleString()}</span>
        <span>缓存读取 {metric(usage.cacheReadTokens, usage.cacheReadReportedCalls, usage.calls)}</span>
        <span>缓存写入 {metric(usage.cacheWriteTokens, usage.cacheWriteReportedCalls, usage.calls)}</span>
        <span>
          费用 {usage.costUsd === undefined ? '未报告' : `$${usage.costUsd.toFixed(4)}`}
          {`（${usage.costReportedCalls}/${usage.calls} 次有指标）`}
        </span>
      </div>
      {(interview.usageLineages ?? []).length > 1 && (
        <details className="ask-lineages">
          <summary>按缓存 lineage 查看</summary>
          {(interview.usageLineages ?? []).map((lineage) => (
            <div key={lineage.id}>
              <strong>{lineage.providerId} / {lineage.modelSlug}</strong>
              <span>{lineage.usage.calls} 次 · {lineage.usage.promptTokens} prompt · {lineage.usage.completionTokens} output</span>
            </div>
          ))}
        </details>
      )}
    </>
  )
}

export function AskQuestionPanel({
  messageId,
  segment,
  interview,
  sending,
  error,
  onAnswer,
  onCommand,
}: AskQuestionPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(() => restoredSelectedId(segment))
  const [note, setNote] = useState(() => restoredNote(segment))
  const [alternativeMode, setAlternativeMode] = useState<AlternativeMode>(
    () => restoredAlternativeMode(segment, interview),
  )
  const [feedbackTags, setFeedbackTags] = useState<string[]>([])
  const [feedbackNote, setFeedbackNote] = useState('')
  const [fusionDraft, setFusionDraft] = useState<FoundationFusionDraft>(
    segment.foundationFusion?.draft ?? defaultFusionDraft(),
  )
  const [fusionDeck, setFusionDeck] = useState<FusionDeck>(() => restoredFusionDeck(segment))
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [freshFusionGeneration, setFreshFusionGeneration] = useState<number | null>(null)
  const [generationAction, setGenerationAction] = useState<'fusion' | 'reroll' | null>(null)
  const fusionPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pinCommandPending = useRef(false)
  const lastFusionGeneration = useRef<number | null>(
    segment.foundationFusion?.generation?.generation ?? null,
  )
  const modelChipRef = useRef<HTMLButtonElement>(null)
  const { profiles } = useProviders()
  const { config: routingConfig } = useRoutingConfig()
  const models = useMemo(() => flattenEnabledModels(profiles), [profiles])
  const defaultModel = useMemo(() => {
    const defaults = routingConfig?.defaults
    const routedDefault = defaults
      ? getModelOptionByKey(profiles, modelKey(defaults.provider, defaults.model))
      : null
    return routedDefault ?? getDefaultModelOption(profiles)
  }, [profiles, routingConfig])
  const activeModelKey = interview
    ? `${interview.model.providerId}::${interview.model.modelSlug}` as ModelOverrideKey
    : undefined
  const activeModelLabel = models.find((model) => model.key === activeModelKey)?.model.name
    ?? interview?.model.modelSlug
    ?? '选择模型'

  useEffect(() => {
    if (fusionPersistTimer.current) clearTimeout(fusionPersistTimer.current)
    fusionPersistTimer.current = null
    setModelMenuOpen(false)
    setSelectedId(restoredSelectedId(segment))
    setNote(restoredNote(segment))
    setAlternativeMode(restoredAlternativeMode(segment, interview))
    setFeedbackTags([])
    setFeedbackNote('')
    setFusionDraft(segment.foundationFusion?.draft ?? defaultFusionDraft())
    setFusionDeck(restoredFusionDeck(segment))
    setGenerationAction(null)
    return () => {
      if (fusionPersistTimer.current) clearTimeout(fusionPersistTimer.current)
      fusionPersistTimer.current = null
    }
  }, [segment.questionId, segment.revision])

  useEffect(() => {
    const currentGeneration = segment.foundationFusion?.generation?.generation ?? null
    if (
      currentGeneration !== null
      && currentGeneration !== lastFusionGeneration.current
    ) {
      setFreshFusionGeneration(currentGeneration)
      setSelectedId(null)
      setAlternativeMode('fusion')
      setFusionDeck('fusion')
      const timer = setTimeout(() => setFreshFusionGeneration(null), 1800)
      lastFusionGeneration.current = currentGeneration
      return () => clearTimeout(timer)
    }
    lastFusionGeneration.current = currentGeneration
    setFreshFusionGeneration(null)
    return undefined
  }, [segment.foundationFusion?.generation?.generation])

  useEffect(() => {
    if (!modelMenuOpen) return
    const onPointerDown = (event: globalThis.MouseEvent) => {
      const target = event.target as Element | null
      if (!target?.closest('.ask-model-picker')) setModelMenuOpen(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setModelMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [modelMenuOpen])

  const generation = segment.foundationFusion?.generation
  const fusionSourceOptions = fusionDraft.sourceOptionIds
    .map((id) => segment.options.find((option) => option.id === id))
    .filter((option): option is AskQuestionSegment['options'][number] => Boolean(option))
  const fusionRecipeChanged = Boolean(generation && (
    generation.strategy !== fusionDraft.strategy
    || (generation.instruction ?? '') !== (fusionDraft.instruction?.trim() ?? '')
  ))
  const fusionSourcesChanged = Boolean(generation && !sameOrder(
    generation.sourceOptions.map((option) => option.id),
    fusionDraft.sourceOptionIds,
  ))
  const fusionStale = Boolean(generation && (
    generation.stale || fusionRecipeChanged || fusionSourcesChanged
  ))
  const revisingBrief = Boolean(
    interview
      && segment.anchorKey
      && (
        (
          interview.interactionMode?.kind === 'brief_revision'
          && interview.interactionMode.anchorKey === segment.anchorKey
        )
        || (
          !interview.interactionMode
          && interview.briefDraft
          && interview.anchors[segment.anchorKey].status === 'needs_review'
        )
      ),
  )
  const selectedOriginal = segment.options.find((option) => option.id === selectedId)
  const selectedFusion = generation?.candidates.find((option) => option.id === selectedId)
  const selected = alternativeMode === 'fusion' ? selectedFusion : selectedOriginal
  const locked = new Set(segment.lockedOptionIds ?? [])
  const fusionLocked = new Set(generation?.lockedCandidateIds ?? [])
  const progressCurrent = segment.progress?.current
    ?? (interview
      ? Object.values(interview.anchors).filter((anchor) =>
          anchor.status === 'answered' || anchor.status === 'custom' || anchor.status === 'na')
        .length + 1
      : 1)
  const progressTotal = segment.progress?.total ?? (interview ? 8 : 1)
  const revisionAnchorPosition = interview && segment.anchorKey
    ? Math.max(
        1,
        Object.values(interview.anchors).findIndex((anchor) => anchor.key === segment.anchorKey) + 1,
      )
    : progressCurrent
  const canConfirm = alternativeMode === 'fusion'
    ? Boolean(selectedFusion && fusionDeck === 'fusion')
    : Boolean(selectedOriginal || (!selectedOriginal && note.trim() && segment.allowFreeform))
  const lockedCount = locked.size
  const fusionLockedCount = fusionLocked.size
  const fusionRerollFullyLocked = Boolean(
    generation
    && generation.candidates.length > 0
    && fusionLockedCount === generation.candidates.length,
  )
  const rerollReplaceCount = segment.options.length - lockedCount
  const anchorLabel = interview && segment.anchorKey
    ? interview.anchors[segment.anchorKey].label
    : 'Ask Question'
  const showingFusionCandidates = alternativeMode === 'fusion'
    && fusionDeck === 'fusion'
    && Boolean(generation)
  const visibleOptions = showingFusionCandidates
    ? generation?.candidates ?? []
    : segment.options
  const loadingLabel = generationAction === 'fusion'
    ? '正在编排融合候选'
    : generationAction === 'reroll'
      ? '正在重抽候选'
      : null
  const generationBusy = generationAction !== null

  const fusionSourceNumbers = fusionSourceOptions.map((option) =>
    String(segment.options.indexOf(option) + 1).padStart(2, '0'))

  const switchAlternativeByKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    current: AlternativeMode,
  ) => {
    if (!interview || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    const currentIndex = ALTERNATIVE_MODES.indexOf(current)
    const direction = event.key === 'ArrowRight' ? 1 : -1
    const next = ALTERNATIVE_MODES[
      (currentIndex + direction + ALTERNATIVE_MODES.length) % ALTERNATIVE_MODES.length
    ]!
    selectAlternative(next)
    const tabs = event.currentTarget.parentElement
    tabs?.querySelector<HTMLButtonElement>(`[data-alternative="${next}"]`)?.focus()
  }

  const selectAlternative = (next: AlternativeMode) => {
    if (next === alternativeMode) return
    setSelectedId(null)
    setAlternativeMode(next)
    if (next === 'fusion') {
      setFusionDeck(generation ? 'fusion' : 'original')
    }
  }

  const sendFusionDraft = async (draft: FoundationFusionDraft): Promise<void> => {
    if (!interview) return
    await onCommand({
      kind: 'update-fusion-draft',
      messageId,
      questionId: segment.questionId,
      revision: segment.revision,
      draft,
    })
  }

  const persistFusionDraft = (draft: FoundationFusionDraft) => {
    if (fusionPersistTimer.current) clearTimeout(fusionPersistTimer.current)
    fusionPersistTimer.current = null
    setFusionDraft(draft)
    setSelectedId(null)
    void sendFusionDraft(draft).catch(() => undefined)
  }

  const updateFusionInstruction = (instruction: string) => {
    const next: FoundationFusionDraft = instruction
      ? { ...fusionDraft, instruction }
      : {
          sourceOptionIds: [...fusionDraft.sourceOptionIds],
          strategy: fusionDraft.strategy,
        }
    setFusionDraft(next)
    setSelectedId(null)
    if (fusionPersistTimer.current) clearTimeout(fusionPersistTimer.current)
    fusionPersistTimer.current = setTimeout(() => {
      fusionPersistTimer.current = null
      void sendFusionDraft(next).catch(() => undefined)
    }, 350)
  }

  const toggleFusionSource = (optionId: string) => {
    const sourceOptionIds = [...fusionDraft.sourceOptionIds]
    const existingIndex = sourceOptionIds.indexOf(optionId)
    if (existingIndex >= 0) sourceOptionIds.splice(existingIndex, 1)
    else if (sourceOptionIds.length < 3) sourceOptionIds.push(optionId)
    else return
    setFusionDeck('original')
    persistFusionDraft({ ...fusionDraft, sourceOptionIds })
  }

  const chooseFusionStrategy = (strategy: FoundationFusionStrategy) => {
    persistFusionDraft({ ...fusionDraft, strategy })
  }

  const restoreFusionRecipe = () => {
    if (!generation) return
    const generationSourceIds = generation.sourceOptions.map((option) => option.id)
    const sourceOptionIds = generationSourceIds.every((id) =>
      segment.options.some((option) => option.id === id))
      ? generationSourceIds
      : fusionDraft.sourceOptionIds
    const restoredDraft: FoundationFusionDraft = {
      sourceOptionIds,
      strategy: generation.strategy,
      ...(generation.instruction ? { instruction: generation.instruction } : {}),
    }
    setFusionDeck('fusion')
    persistFusionDraft(restoredDraft)
  }

  const generateFusion = async () => {
    if (!interview || fusionDraft.sourceOptionIds.length < 2 || pinCommandPending.current) return
    if (fusionPersistTimer.current) clearTimeout(fusionPersistTimer.current)
    fusionPersistTimer.current = null
    setSelectedId(null)
    setAlternativeMode('fusion')
    if (generation) setFusionDeck('fusion')
    setGenerationAction('fusion')
    try {
      await sendFusionDraft(fusionDraft)
      await onCommand({
        kind: 'generate-fusion',
        messageId,
        questionId: segment.questionId,
        revision: segment.revision,
        draft: fusionDraft,
      })
    } catch {
      // useSession surfaces the IPC error in the panel.
    } finally {
      setGenerationAction(null)
    }
  }

  const confirm = async () => {
    if (selected) {
      await onAnswer({
        kind: 'option',
        optionId: selected.id,
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      return
    }
    if (note.trim()) await onAnswer({ kind: 'freeform', text: note.trim() })
  }

  const reroll = async () => {
    if (!interview || pinCommandPending.current) return
    setSelectedId(null)
    setGenerationAction('reroll')
    try {
      await onCommand({
        kind: 'reroll',
        messageId,
        questionId: segment.questionId,
        revision: segment.revision,
        tags: feedbackTags,
        ...(feedbackNote.trim() ? { note: feedbackNote.trim() } : {}),
      })
    } finally {
      setGenerationAction(null)
    }
  }

  const toggleLock = async (optionId: string) => {
    if (pinCommandPending.current) return
    pinCommandPending.current = true
    try {
      await onCommand({
        kind: 'toggle-lock',
        messageId,
        questionId: segment.questionId,
        revision: segment.revision,
        optionId,
      })
    } catch {
      // useSession surfaces the IPC error in the panel.
    } finally {
      pinCommandPending.current = false
    }
  }

  const close = async () => {
    if (interview) await onCommand({ kind: 'pause' })
    else await onAnswer({ kind: 'cancelled' })
  }

  const restart = async () => {
    if (!interview) return
    if (!window.confirm('将清空本轮选择，并以当前 Scratch 材料建立新的来源快照和缓存 lineage。继续吗？')) return
    await onCommand({ kind: 'restart', confirmed: true })
  }

  const switchModel = async (key: ModelOverrideKey) => {
    if (!interview || key === `${interview.model.providerId}::${interview.model.modelSlug}`) return
    if (!window.confirm('切换模型会创建新的缓存 lineage；已有答案和累计统计会保留。继续吗？')) return
    await onCommand({
      kind: 'switch-model',
      modelOverride: key,
      ...(interview.model.reasoningLevel
        ? { reasoningLevel: interview.model.reasoningLevel }
        : {}),
      confirmed: true,
    })
  }

  return (
    <section
      className={`ask-panel ask-interview-panel${revisingBrief ? ' is-revising' : ''}`}
      aria-label="Ask Question"
    >
      <header className="ask-panel-header">
        <span className="ask-panel-kicker">
          {revisingBrief ? 'Foundation Revision' : interview ? 'Foundation Interview' : 'Ask Question'}
        </span>
        <div className="ask-panel-anchor">
          <strong>{anchorLabel}</strong>
          {revisingBrief ? (
            <span
              className="ask-revision-state"
              aria-label={`正在回改第 ${revisionAnchorPosition} 个锚点`}
            >
              <IconEdit size={10} aria-hidden="true" />
              <span>回改</span>
              <b>R-{String(revisionAnchorPosition).padStart(2, '0')}</b>
            </span>
          ) : (
            <span
              className="ask-progress"
              aria-label={`问题进度 ${progressCurrent} / ${progressTotal}`}
            >
              <span className="ask-progress-ticks" aria-hidden="true">
                {Array.from({ length: progressTotal }, (_, index) => (
                  <i
                    key={index}
                    className={index < progressCurrent ? 'is-done' : undefined}
                  />
                ))}
              </span>
              <span className="ask-progress-count">
                {String(progressCurrent).padStart(2, '0')} / {String(progressTotal).padStart(2, '0')}
              </span>
            </span>
          )}
        </div>
        <div className="ask-header-actions">
          {interview && (
            <div className="composer-chip-wrap ask-model-picker">
              <button
                ref={modelChipRef}
                type="button"
                className={`composer-chip${modelMenuOpen ? ' composer-chip-open' : ''}`}
                aria-label="访谈模型"
                aria-expanded={modelMenuOpen}
                disabled={sending || models.length === 0}
                onClick={() => setModelMenuOpen((open) => !open)}
              >
                <span className="composer-chip-icon" aria-hidden="true">
                  <IconSparkle size={12} />
                </span>
                <span className="ask-model-label">{activeModelLabel}</span>
                <IconChevronDown size={11} aria-hidden="true" />
              </button>
              {modelMenuOpen && (
                <ModelMenu
                  models={models}
                  selectedKey={activeModelKey}
                  defaultKey={defaultModel?.key}
                  onDismiss={() => setModelMenuOpen(false)}
                  returnFocusRef={modelChipRef}
                  onSelect={(key) => {
                    setModelMenuOpen(false)
                    void switchModel(key)
                  }}
                />
              )}
            </div>
          )}
          <button type="button" className="ask-icon-btn" aria-label="关闭并暂停" onClick={() => void close()}>
            <IconX size={15} />
          </button>
        </div>
      </header>

      <div className="ask-panel-scroll">
        <div className="ask-manuscript">
          <section className="ask-manuscript-section ask-question-intro">
            <div className="ask-manuscript-eyebrow">
              <strong>{revisingBrief ? 'R' : String(progressCurrent).padStart(2, '0')}</strong>
              <span>
                {segment.anchorKey
                  ? `${revisingBrief ? 'Revision' : 'Anchor'} · ${segment.anchorKey.replaceAll('_', ' ')}`
                  : 'Question'}
              </span>
            </div>
            <h2 className="ask-question">{segment.question}</h2>
            <p className="ask-question-hint">
              {revisingBrief
                ? '正在回改：原决定与后续锚点仍保留，确认新答案后才写回决定账本。'
                : (
                    <>
                      点选最接近的方向；钉住的条目重抽时保留。
                      {interview
                        ? ' 不止单选：也可以补充、自定义、融合或反馈重抽。'
                        : ' 都不合适时可直接写自己的答案。'}
                    </>
                  )}
            </p>
          </section>

          <section className="ask-manuscript-section">
            {alternativeMode === 'fusion' && (
              <div className="ask-deck-bar">
                <div className="ask-deck-tabs" role="tablist" aria-label="Fusion 卡组">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={fusionDeck === 'original'}
                    disabled={generationBusy}
                    onClick={() => {
                      setSelectedId(null)
                      setFusionDeck('original')
                    }}
                  >
                    原始卡组 <span>{segment.options.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={fusionDeck === 'fusion'}
                    disabled={generationBusy || !generation}
                    onClick={() => {
                      setSelectedId(null)
                      setFusionDeck('fusion')
                    }}
                  >
                    融合候选 <span>{generation?.candidates.length ?? 0}</span>
                  </button>
                </div>
                <span
                  className="ask-deck-meta"
                  data-diverged={fusionDeck === 'fusion' && fusionStale}
                >
                  {fusionDeck === 'original'
                    ? fusionSourceOptions.length >= 2
                      ? `${fusionSourceOptions.length === 3 ? '三案' : '双案'}路径已就绪 · 点击卡片可撤销或重排`
                      : '按顺序拾取 · 点击整张卡片，前后次序即融合结构'
                    : fusionStale
                      ? (
                          <>
                            <span>旧融合卡组 #{generation?.generation ?? 0} · 条件有变化，仍可接管</span>
                            <button
                              type="button"
                              disabled={sending || generationBusy}
                              onClick={restoreFusionRecipe}
                            >
                              恢复生成 Recipe
                            </button>
                          </>
                        )
                      : `融合卡组 #${generation?.generation ?? 0} · ${generation ? FOUNDATION_FUSION_STRATEGIES[generation.strategy].label : ''}`}
                </span>
              </div>
            )}
            <div className="ask-option-grid" data-stale={showingFusionCandidates && fusionStale}>
              {loadingLabel && (
                <span className="ask-generation-status" role="status" aria-live="polite">
                  {loadingLabel}
                </span>
              )}
              {visibleOptions.map((option, index) => {
                const isFusionCandidate = showingFusionCandidates && 'structureLabel' in option
                const pickupIndex = alternativeMode === 'fusion' && !showingFusionCandidates
                  ? fusionDraft.sourceOptionIds.indexOf(option.id)
                  : -1
                const isPicked = pickupIndex >= 0
                const isSelected = option.id === selectedId
                const isLocked = isFusionCandidate
                  ? fusionLocked.has(option.id)
                  : locked.has(option.id)
                const structureLabel = 'structureLabel' in option
                  && typeof option.structureLabel === 'string'
                  ? option.structureLabel
                  : ''
                const showFreshStructure = isFusionCandidate
                  && freshFusionGeneration === generation?.generation
                const isDeveloping = generationAction === 'fusion'
                  ? alternativeMode === 'fusion' && (showingFusionCandidates ? !isLocked : true)
                  : generationAction === 'reroll' && !isLocked
                const structureNoteId = `ask-fusion-note-${segment.questionId}-${index}`
                return (
                  <article
                    key={option.id}
                    className="ask-option"
                    data-selected={isSelected}
                    data-locked={isLocked}
                    data-fusion-candidate={isFusionCandidate}
                    data-structure-revealed={showFreshStructure}
                    data-pick-order={isPicked ? pickupIndex + 1 : undefined}
                    data-developing={isDeveloping}
                    aria-busy={isDeveloping || undefined}
                  >
                    <button
                      type="button"
                      className="ask-option-pick"
                      disabled={sending || generationBusy}
                      aria-pressed={isFusionCandidate ? isSelected : isPicked || isSelected}
                      aria-label={alternativeMode === 'fusion'
                        ? isFusionCandidate
                          ? `${option.label}，${option.description}`
                          : isPicked
                            ? `${option.label}，融合顺序 ${String.fromCharCode(65 + pickupIndex)}，点击撤销`
                            : `${option.label}，点击加入融合路径`
                        : undefined}
                      onClick={() => {
                        if (alternativeMode !== 'fusion') {
                          setSelectedId(isSelected ? null : option.id)
                        } else if (isFusionCandidate) {
                          setSelectedId(isSelected ? null : option.id)
                        } else {
                          toggleFusionSource(option.id)
                        }
                      }}
                    >
                      <span className="ask-option-index">
                        {isFusionCandidate ? 'F-' : ''}{String(index + 1).padStart(2, '0')}
                      </span>
                      <strong className="ask-option-title">{option.label}</strong>
                      <span className="ask-option-mechanism">{option.description}</span>
                      {option.consequence && (
                        <span className="ask-option-tradeoff">
                          <em>权衡 Tradeoff</em>
                          {option.consequence}
                        </span>
                      )}
                      <span className="ask-option-verdict" aria-hidden={!isSelected}>
                        <IconCheck size={10} />
                        已选
                      </span>
                      {isPicked && (
                        <span className="ask-fusion-pickup">
                          <b>{String.fromCharCode(65 + pickupIndex)}</b>
                          <small>第 {pickupIndex + 1} 选</small>
                        </span>
                      )}
                    </button>
                    {isDeveloping && (
                      <div className="ask-option-developing" aria-hidden="true">
                        <strong>{String(index + 1).padStart(2, '0')} · DEVELOPING</strong>
                        <span className="ask-option-developing-bars">
                          <i />
                          <i />
                          <i />
                        </span>
                      </div>
                    )}
                    {showFreshStructure && (
                      <span className="ask-fusion-structure" aria-live="polite">
                        {structureLabel}
                      </span>
                    )}
                    {interview && (alternativeMode !== 'fusion' || isFusionCandidate) && (
                      <div className="ask-option-tools">
                        <button
                          type="button"
                          className="ask-pin-btn"
                          disabled={
                            sending || generationBusy
                            || (isFusionCandidate && fusionStale && !isLocked)
                          }
                          aria-label={isLocked
                            ? `取消钉住 ${option.label}`
                            : isFusionCandidate
                              ? `钉住 ${option.label}，下次融合重抽时保留`
                              : `钉住 ${option.label}，重抽时保留`}
                          aria-pressed={isLocked}
                          onClick={() => void toggleLock(option.id)}
                        >
                          <IconPin size={13} />
                        </button>
                        {isFusionCandidate && (
                          <span className="ask-fusion-note">
                            <button
                              type="button"
                              className="ask-fusion-note-btn"
                              aria-label={`融合结构说明：${structureLabel}`}
                              aria-describedby={structureNoteId}
                            >
                              <IconInfo size={13} />
                            </button>
                            <span
                              id={structureNoteId}
                              className="ask-fusion-note-tooltip"
                              role="tooltip"
                            >
                              {structureLabel}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          </section>

          <section className="ask-manuscript-section">
            <div className="ask-alternative-heading">
              {interview ? '都不合适？换一条路 · Alternatives' : '自由回答 · Alternative'}
            </div>
            <div className={`ask-alternative-ledger${interview ? ' is-foundation' : ''}`}>
              <div
                className={`ask-alternative-tabs${interview ? '' : ' is-single'}`}
                role="tablist"
                aria-label="备选路径"
              >
                <button
                  type="button"
                  id={`ask-write-${segment.questionId}`}
                  className="ask-alternative-tab"
                  role="tab"
                  data-alternative="write"
                  aria-selected={alternativeMode === 'write'}
                  aria-controls={`ask-write-panel-${segment.questionId}`}
                  tabIndex={alternativeMode === 'write' ? 0 : -1}
                  disabled={generationBusy}
                  onClick={() => selectAlternative('write')}
                  onKeyDown={(event) => switchAlternativeByKey(event, 'write')}
                >
                  <span className="ask-alternative-icon"><IconEdit size={13} /></span>
                  <span className="ask-alternative-copy">
                    <strong>补充 / 自定义</strong>
                    <small>写自己的答案，或说明为什么选它</small>
                  </span>
                  <span className="ask-alternative-state">当前</span>
                </button>
                {interview && (
                  <button
                    type="button"
                    id={`ask-fusion-${segment.questionId}`}
                    className="ask-alternative-tab"
                    role="tab"
                    data-alternative="fusion"
                    aria-selected={alternativeMode === 'fusion'}
                    aria-controls={`ask-fusion-panel-${segment.questionId}`}
                    tabIndex={alternativeMode === 'fusion' ? 0 : -1}
                    disabled={generationBusy}
                    onClick={() => selectAlternative('fusion')}
                    onKeyDown={(event) => switchAlternativeByKey(event, 'fusion')}
                  >
                    <span className="ask-alternative-icon"><IconGitBranch size={13} /></span>
                    <span className="ask-alternative-copy">
                      <strong>融合方案</strong>
                      <small>依次拾取 2–3 张卡，再抽三种组合</small>
                    </span>
                    <span className="ask-alternative-state">当前</span>
                  </button>
                )}
                {interview && (
                  <button
                    type="button"
                    id={`ask-reroll-${segment.questionId}`}
                    className="ask-alternative-tab"
                    role="tab"
                    data-alternative="reroll"
                    aria-selected={alternativeMode === 'reroll'}
                    aria-controls={`ask-reroll-panel-${segment.questionId}`}
                    tabIndex={alternativeMode === 'reroll' ? 0 : -1}
                    disabled={generationBusy}
                    onClick={() => selectAlternative('reroll')}
                    onKeyDown={(event) => switchAlternativeByKey(event, 'reroll')}
                  >
                    <span className="ask-alternative-icon"><IconSparkle size={13} /></span>
                    <span className="ask-alternative-copy">
                      <strong>反馈重抽</strong>
                      <small>保留钉住项，只替换其余候选</small>
                    </span>
                    <span className="ask-alternative-state">当前</span>
                  </button>
                )}
              </div>

              {alternativeMode === 'write' ? (
                <div
                  id={`ask-write-panel-${segment.questionId}`}
                  className="ask-alternative-body ask-alternative-write"
                  role="tabpanel"
                  aria-labelledby={`ask-write-${segment.questionId}`}
                  tabIndex={0}
                >
                  <textarea
                    value={note}
                    disabled={generationBusy}
                    aria-label={selected ? '补充选择理由' : '自定义答案'}
                    placeholder={selected
                      ? '补充选择理由，或写出希望合并、保留的部分……'
                      : '直接写你的答案，原文会写入决定账本……'}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              ) : alternativeMode === 'fusion' && interview ? (
                <div
                  id={`ask-fusion-panel-${segment.questionId}`}
                  className="ask-alternative-body ask-fusion-body"
                  role="tabpanel"
                  aria-labelledby={`ask-fusion-${segment.questionId}`}
                  tabIndex={0}
                >
                  <div className="ask-fusion-rail" role="group" aria-label="融合关系">
                    {(Object.keys(FOUNDATION_FUSION_STRATEGIES) as FoundationFusionStrategy[])
                      .map((strategy) => {
                        const meta = FOUNDATION_FUSION_STRATEGIES[strategy]
                        return (
                          <button
                            key={strategy}
                            type="button"
                            aria-pressed={fusionDraft.strategy === strategy}
                            aria-label={`${meta.label}，${meta.hint}`}
                            disabled={sending || generationBusy}
                            onClick={() => chooseFusionStrategy(strategy)}
                          >
                            <strong>{meta.label}</strong>
                            <small>{meta.structure}</small>
                          </button>
                        )
                      })}
                  </div>

                  <div className="ask-fusion-field">
                    <span className="ask-fusion-field-label">
                      <span>融合路径</span>
                      <small>
                        {fusionSourceOptions.length === 3
                          ? '3 项 · 三案'
                          : fusionSourceOptions.length === 2
                            ? '2 项 · 双案'
                            : fusionSourceOptions.length === 1
                              ? '1 项 · 继续选择'
                              : '尚未拾取'}
                      </small>
                    </span>
                    <div
                      className="ask-fusion-trail"
                      data-source-count={fusionSourceOptions.length}
                      role="region"
                      aria-label="融合路径结构图，可横向滚动"
                      aria-live="polite"
                      tabIndex={fusionSourceOptions.length > 0 ? 0 : undefined}
                    >
                      <FusionDiagram
                        options={fusionSourceOptions}
                        sourceNumbers={fusionSourceNumbers}
                        strategy={fusionDraft.strategy}
                      />
                    </div>
                  </div>

                  <label className="ask-fusion-field ask-fusion-instruction">
                    <span className="ask-fusion-field-label">
                      <span>融合说明</span>
                      <small>
                        {fusionDraft.instruction?.trim()
                          ? '已填写 · 原文写入决定账本'
                          : '可选 · 原文写入决定账本'}
                      </small>
                    </span>
                    <textarea
                      value={fusionDraft.instruction ?? ''}
                      disabled={generationBusy}
                      placeholder={fusionSourceOptions.length < 2
                        ? '可先补充保留什么、融入什么；选满两张后即可生成（可选）'
                        : fusionDraft.strategy === 'free'
                          ? '可选：补充你希望保留或避开的内容；留空则由模型自由融合'
                          : fusionSourceOptions.length === 3
                            ? '例如：让 A 保留调查骨架，B 负责升级，C 回收为终局代价（可选）'
                            : '例如：保留 A 的核心机制，让 B 接管终局或代价（可选）'}
                      onChange={(event) => updateFusionInstruction(event.target.value)}
                    />
                  </label>

                  {fusionDeck === 'fusion' && selectedFusion && (
                    <label className="ask-fusion-field ask-fusion-instruction">
                      <span className="ask-fusion-field-label">
                        <span>补充选择理由</span>
                        <small>{note.trim() ? '已填写 · 原文写入决定账本' : '可选 · 作为作者补充决定保存'}</small>
                      </span>
                      <textarea
                        value={note}
                        disabled={generationBusy}
                        aria-label="补充选择理由"
                        placeholder="补充为什么选择这张融合卡，或说明后续应保留、调整的部分……"
                        onChange={(event) => setNote(event.target.value)}
                      />
                    </label>
                  )}

                  <div className="ask-fusion-actions">
                    <span className="ask-fusion-call-note">
                      <i aria-hidden="true" />
                      {fusionSourceOptions.length >= 2
                        ? `将按 ${fusionSourceNumbers.join(' + ')} 生成三张${fusionSourceOptions.length === 3 ? '三案' : '双案'}候选${fusionSourceOptions.length === 2 ? ' · 仍可点击第三张加入 C' : ' · 顺序参与推演'}`
                        : fusionSourceOptions.length === 1
                          ? '还需拾取第 2 张卡；再次点击 A 可撤销'
                          : '依次选择至少 2 张卡 · 再次点击可撤销并自动重排'}
                    </span>
                    <span className="ask-fusion-safe-note">
                      <i aria-hidden="true" />
                      增加一次模型调用 · 合法结果返回前保留原卡
                    </span>
                    <button
                      type="button"
                      className="ask-confirm-btn ask-brief-action ask-fusion-confirm"
                      disabled={
                        sending || generationBusy
                        || fusionSourceOptions.length < 2
                        || fusionRerollFullyLocked
                      }
                      aria-busy={sending || generationBusy}
                      onClick={() => void generateFusion()}
                    >
                      <span className="ask-brief-action-mark" aria-hidden="true">
                        <IconSparkle size={13} />
                      </span>
                      <span>
                        {sending || generationBusy
                          ? '正在生成融合候选…'
                          : fusionRerollFullyLocked
                            ? '三张候选均已钉住'
                          : generation && fusionStale
                            ? '按新条件重新抽取'
                            : generation
                              ? '按此关系重新抽取'
                              : fusionSourceOptions.length === 3
                                ? '抽取 3 个三案融合方案'
                                : fusionSourceOptions.length === 2
                                  ? '抽取 3 个双案融合方案'
                                  : '先选择至少 2 张卡'}
                      </span>
                      <IconChevronRight
                        className="ask-brief-action-arrow"
                        size={13}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </div>
              ) : interview ? (
                <div
                  id={`ask-reroll-panel-${segment.questionId}`}
                  className="ask-alternative-body ask-alternative-reroll"
                  role="tabpanel"
                  aria-labelledby={`ask-reroll-${segment.questionId}`}
                  tabIndex={0}
                >
                  {(segment.rerollCount ?? 0) >= 2 && (
                    <div className="ask-cost-warning">
                      <strong>这是本轴第三次重抽前提示</strong>
                      <FoundationUsage interview={interview} />
                    </div>
                  )}
                  <div className="ask-feedback-tags" aria-label="重抽反馈标签">
                    {FEEDBACK_TAGS.map((tag) => {
                      const active = feedbackTags.includes(tag)
                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setFeedbackTags((current) =>
                            current.includes(tag)
                              ? current.filter((item) => item !== tag)
                              : [...current, tag])}
                        >
                          {tag}
                        </button>
                      )
                    })}
                  </div>
                  <input
                    className="ask-feedback-note"
                    value={feedbackNote}
                    aria-label="自由补充反馈"
                    placeholder="自由补充反馈"
                    onChange={(event) => setFeedbackNote(event.target.value)}
                  />
                  <button
                    type="button"
                    className="ask-reroll-confirm"
                    disabled={sending || generationBusy || rerollReplaceCount === 0}
                    onClick={() => void reroll()}
                  >
                    <IconSparkle size={13} />
                    确认重抽
                  </button>
                </div>
              ) : null}
            </div>
          </section>
          {error && <div className="ask-error">{error}</div>}
        </div>
      </div>

      <footer className="ask-panel-footer">
        <div className="ask-footer-status" aria-live="polite">
          {alternativeMode === 'fusion' ? (
            fusionDeck === 'original' ? (
              <>
                <span>路径 <b>融合方案</b></span>
                <span className="ask-footer-source">
                  来源 <b>{fusionSourceOptions.length >= 2 ? fusionSourceOptions.map((option) => option.label).join(' → ') : '待指定'}</b>
                </span>
              </>
            ) : selectedFusion ? (
              <>
                <span>已选 <b>{selectedFusion.label}</b></span>
                <span>结构 <b>{selectedFusion.structureLabel}</b></span>
                <span>钉住 <b>{fusionLockedCount} / {generation?.candidates.length ?? 0}</b></span>
              </>
            ) : fusionStale ? (
              <>
                <span>旧结果 <b>可接管</b></span>
                <span className="ask-footer-source">
                  生成来源 <b>{generation?.sourceOptions.map((option) => option.label).join(' → ')}</b>
                </span>
                <span>钉住 <b>{fusionLockedCount} / {generation?.candidates.length ?? 0}</b></span>
              </>
            ) : (
              <>
                <span>卡组 <b>融合候选</b></span>
                <span className="ask-footer-source">
                  来源 <b>{generation?.sourceOptions.map((option) => option.label).join(' → ')}</b>
                </span>
                <span>钉住 <b>{fusionLockedCount} / {generation?.candidates.length ?? 0}</b></span>
              </>
            )
          ) : (
            <>
              <span>
                {selectedOriginal ? <>已选 <b>{selectedOriginal.label}</b></> : '未选择 · 将使用自由作答'}
              </span>
              {interview && <span>钉住 <b>{lockedCount} / {segment.options.length}</b></span>}
            </>
          )}
        </div>
        <div className="ask-footer-secondary">
          {revisingBrief && (
            <button
              type="button"
              className="ask-footer-return"
              disabled={sending}
              onClick={() => void onCommand({
                kind: 'return-to-brief',
                messageId,
                questionId: segment.questionId,
                revision: segment.revision,
              })}
            >
              回到 Foundation Brief
            </button>
          )}
          {segment.allowSkip && (
            <button type="button" disabled={sending} onClick={() => void onAnswer({ kind: 'skipped' })}>
              暂时跳过
            </button>
          )}
          {interview && segment.anchorKey && (
            <button
              type="button"
              disabled={sending}
              onClick={() => void onCommand({ kind: 'mark-na', anchorKey: segment.anchorKey as FoundationAnchorKey })}
            >
              标记 N/A
            </button>
          )}
          {interview && (
            <button type="button" disabled={sending} onClick={() => void onCommand({ kind: 'generate-brief' })}>
              强制生成 Brief
            </button>
          )}
          {interview && (
            <button className="ask-footer-restart" type="button" disabled={sending} onClick={() => void restart()}>
              以当前材料重新开始
            </button>
          )}
        </div>
        <button
          type="button"
          className="ask-confirm-btn ask-brief-action ask-interview-action"
          disabled={!canConfirm || sending}
          aria-busy={sending}
          onClick={() => void confirm()}
        >
          <span className="ask-brief-action-mark" aria-hidden="true">
            {alternativeMode === 'fusion'
              ? <IconGitBranch size={13} />
              : <IconCheck size={13} />}
          </span>
          <span>
            {sending ? '处理中…' : alternativeMode === 'fusion' ? '确认融合方案' : '确认并继续'}
          </span>
          <IconChevronRight className="ask-brief-action-arrow" size={13} aria-hidden="true" />
        </button>
      </footer>
    </section>
  )
}

export function FoundationBriefPanel({
  interview,
  sending,
  error,
  onCommand,
  onClose,
}: FoundationBriefPanelProps) {
  const lifecycle = interview.briefLifecycle
  const lifecycleView = lifecycle?.view
  const sameBriefRef = (
    left: FoundationBriefRefV1 | undefined,
    right: FoundationBriefRefV1 | undefined,
  ) => Boolean(
    left
    && right
    && left.briefId === right.briefId
    && left.revision === right.revision
    && left.contentHash === right.contentHash,
  )
  const hasReadyCandidate = lifecycleView?.phase === 'candidate'
    && lifecycleView.candidateState === 'ready'
  const hasStaleCandidate = lifecycleView?.candidateState === 'stale'
  const findArtifact = (ref: FoundationBriefRefV1 | undefined) =>
    ref
      ? lifecycle?.artifacts.find((candidate) =>
          candidate.ref.briefId === ref.briefId
          && candidate.ref.revision === ref.revision
          && candidate.ref.contentHash === ref.contentHash)
      : undefined
  const displayArtifact = findArtifact(lifecycleView?.displayBriefRef)
  const candidateArtifact = findArtifact(lifecycle?.candidateRef)
  const confirmedArtifact = findArtifact(lifecycleView?.activeConfirmation?.briefRef)
  const canCompareReadyCandidate = Boolean(
    hasReadyCandidate
    && candidateArtifact
    && confirmedArtifact
    && (
      candidateArtifact.ref.briefId !== confirmedArtifact.ref.briefId
      || candidateArtifact.ref.revision !== confirmedArtifact.ref.revision
      || candidateArtifact.ref.contentHash !== confirmedArtifact.ref.contentHash
    ),
  )
  type BriefArtifactView = 'current' | 'confirmed' | 'compare'
  const [briefArtifactView, setBriefArtifactView] = useState<BriefArtifactView>('current')
  const candidateComparisonKey = canCompareReadyCandidate
    ? `${candidateArtifact!.ref.briefId}:${candidateArtifact!.ref.revision}:${candidateArtifact!.ref.contentHash}:${confirmedArtifact!.ref.briefId}:${confirmedArtifact!.ref.revision}:${confirmedArtifact!.ref.contentHash}`
    : ''
  useEffect(() => {
    setBriefArtifactView('current')
  }, [candidateComparisonKey])
  const activeArtifact = canCompareReadyCandidate
    ? briefArtifactView === 'confirmed'
      ? confirmedArtifact
      : candidateArtifact
    : displayArtifact
  const viewingComparison = canCompareReadyCandidate && briefArtifactView === 'compare'
  const confirmationArtifact = candidateArtifact ?? displayArtifact
  const confirmationTargetIsVisible = !lifecycle || Boolean(
    confirmationArtifact
    && activeArtifact
    && sameBriefRef(confirmationArtifact.ref, activeArtifact.ref)
    && (!canCompareReadyCandidate || briefArtifactView === 'current'),
  )
  const brief = activeArtifact?.brief ?? displayArtifact?.brief ?? interview.briefDraft
  const legacyBrief = brief?.version === 3 ? undefined : brief
  const v3Brief = brief?.version === 3 ? brief : undefined
  const isFreshConfirmed = lifecycleView?.freshness === 'fresh'
    && lifecycleView.phase === 'confirmed'
  const isStaleConfirmed = lifecycleView?.freshness === 'stale'
    && !hasReadyCandidate
  const isGenerating = lifecycle?.operation.kind === 'generating'
  const pendingAnchorKeys = interview.interactionMode?.kind === 'brief_review'
    ? interview.interactionMode.pendingAnchorKeys
    : []
  const currentSupplemental: FoundationBriefSupplemental[] = (interview.supplementalQuestions ?? []).map((decision) => ({
    id: decision.id,
    question: decision.question,
    status: decision.status,
    value: decision.status === 'answered' && decision.option
      ? foundationOptionDecisionValue(decision.option)
      : decision.status === 'custom'
        ? decision.customText ?? ''
        : '暂时跳过',
    ...(decision.reason ? { reason: decision.reason } : {}),
    ...(decision.fusion ? { fusion: decision.fusion } : {}),
  }))
  const legacyBriefSupplemental = legacyBrief?.supplementalQuestions ?? []
  const v3BriefSupplemental = v3Brief?.supplementalQuestions ?? []
  const briefSupplemental: FoundationBriefSupplemental[] = v3Brief
    ? v3BriefSupplemental.map((question) => ({
        id: question.id,
        question: question.question,
        status: question.status,
        value: question.status === 'answered' && question.option
          ? foundationOptionDecisionValue(question.option)
          : question.status === 'custom'
            ? question.customText ?? ''
            : '暂时跳过',
        ...(question.fusion ? { fusion: question.fusion } : {}),
        ...(question.commentResolution ? { commentResolution: question.commentResolution } : {}),
      }))
    : legacyBriefSupplemental
  const pendingSupplementalCount = currentSupplemental.filter((current) => {
    const saved = briefSupplemental.find((candidate) => candidate.id === current.id)
    if (!saved) return true
    const { commentResolution: _resolution, ...comparable } = saved
    void _resolution
    return JSON.stringify(current) !== JSON.stringify(comparable)
  }).length
  const briefNeedsRefresh = lifecycle
    ? isStaleConfirmed || hasStaleCandidate
    : Boolean(
        legacyBrief && (
          pendingAnchorKeys.length > 0
          || pendingSupplementalCount > 0
          || (legacyBrief.version === 2
            && legacyBrief.reviewState === 'needs_review'
            && (legacyBrief.unresolvedCommentIds?.length ?? 0) === 0)
        ),
      )
  const needsRefreshPresentation = isStaleConfirmed
    || hasStaleCandidate
    || (!lifecycle && briefNeedsRefresh)
  const previewId = useId()
  const briefVersionPanelId = useId()
  const candidateBriefTabId = `${briefVersionPanelId}-candidate-tab`
  const confirmedBriefTabId = `${briefVersionPanelId}-confirmed-tab`
  const comparisonBriefTabId = `${briefVersionPanelId}-compare-tab`
  const candidateBriefPanelId = `${briefVersionPanelId}-candidate-panel`
  const confirmedBriefPanelId = `${briefVersionPanelId}-confirmed-panel`
  const comparisonBriefPanelId = `${briefVersionPanelId}-compare-panel`
  const activeBriefPanelId = briefArtifactView === 'confirmed'
    ? confirmedBriefPanelId
    : briefArtifactView === 'compare'
      ? comparisonBriefPanelId
      : candidateBriefPanelId
  const activeBriefTabId = briefArtifactView === 'confirmed'
    ? confirmedBriefTabId
    : briefArtifactView === 'compare'
      ? comparisonBriefTabId
      : candidateBriefTabId
  const previewCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [preview, setPreview] = useState<FoundationBriefPreviewState | null>(null)
  const [briefPage, setBriefPage] = useState(interview.briefPage ?? 0)
  const [weakLinkNotes, setWeakLinkNotes] = useState<Record<string, string>>({})
  const [weakLinkPending, setWeakLinkPending] = useState<{
    weakLinkId: string
    disposition: FoundationWeakLinkDispositionKind
  } | null>(null)
  const [weakLinkErrors, setWeakLinkErrors] = useState<Record<string, string>>({})
  const weakLinkCardRefs = useRef<Record<string, HTMLElement | null>>({})
  const v3Synthesis = readFoundationBriefSynthesisV3(brief)
  const restart = async () => {
    if (!window.confirm('将清空本轮选择，并以当前 Scratch 材料建立新的来源快照和缓存 lineage。继续吗？')) return
    await onCommand({ kind: 'restart', confirmed: true })
  }
  const anchorRows: FoundationBriefAnchorRow[] = v3Brief
    ? v3Brief.anchors.map((briefAnchor, index) => {
        const option = briefAnchor.option
        const custom = briefAnchor.customText?.trim()
        const isNa = briefAnchor.status === 'na'
        const value: string = option?.label
          ?? custom
          ?? (isNa ? 'N/A' : briefAnchor.status)
        const previewDescription: string = option?.description
          ?? custom
          ?? (isNa ? '该锚点已明确标记为不适用。' : value)
        return {
          key: briefAnchor.key,
          anchorKey: briefAnchor.key,
          label: briefAnchor.label,
          value,
          summary: briefAnchor.commentResolution?.authorCommentRaw,
          previewNumber: `${briefAnchor.fusion ? 'F-' : ''}${String(index + 1).padStart(2, '0')}`,
          previewTitle: option?.label ?? (custom ? '作者自定义方案' : isNa ? 'N/A' : value),
          previewDescription,
          previewConsequence: option?.consequence,
          previewComment: briefAnchor.commentResolution?.authorCommentRaw,
          commentResolution: briefAnchor.commentResolution,
          previewEvidence: resolveFoundationEvidenceCitations(
            interview.evidenceArchive,
            briefAnchor.commentResolution?.evidenceRefs,
            true,
          ),
        }
      })
    : (legacyBrief
      ? legacyBrief.anchors.map((briefAnchor) => ({
          decision: interview.anchors[briefAnchor.key],
          briefAnchor,
        }))
      : Object.values(interview.anchors).map((decision) => ({
          decision,
          briefAnchor: undefined,
        })))
      .map(({ decision, briefAnchor }, index) => {
        const briefValueParts = briefAnchor
          ? parseFoundationDecisionValue(briefAnchor.value)
          : undefined
        const value: string = briefValueParts?.title
          ?? briefAnchor?.value
          ?? decision.option?.label
          ?? decision.customText
          ?? (decision.status === 'na' ? 'N/A' : decision.status)
        const custom = decision.customText?.trim()
        const isNa = decision.status === 'na'
        const currentDecisionValue = decision.option
          ? foundationOptionDecisionValue(decision.option)
          : custom ?? (isNa ? 'N/A' : undefined)
        const decisionMatchesBrief = !briefAnchor
          || currentDecisionValue === briefAnchor.value
          || (Boolean(decision.option) && decision.option?.label === briefAnchor.value)
        const previewDescription: string = decisionMatchesBrief
          ? decision.option?.description
            ?? custom
            ?? (isNa ? '该锚点已明确标记为不适用。' : briefAnchor?.value ?? value)
          : briefValueParts?.description
            ?? (briefAnchor?.status === 'custom'
              ? briefAnchor.value
              : briefAnchor?.status === 'na'
                ? '该锚点已明确标记为不适用。'
                : '旧版摘要未保存完整方案正文。')
        return {
          key: decision.key,
          anchorKey: decision.key,
          label: decision.label,
          value,
          summary: briefAnchor?.reason ?? decision.reason,
          previewNumber: `${decision.fusion || briefAnchor?.fusion ? 'F-' : ''}${String(index + 1).padStart(2, '0')}`,
          previewTitle: decisionMatchesBrief
            ? decision.option?.label ?? (custom ? '作者自定义方案' : isNa ? 'N/A' : value)
            : briefValueParts?.title
            ?? briefAnchor?.value
            ?? (custom ? '作者自定义方案' : isNa ? 'N/A' : value),
          previewDescription,
          previewConsequence: decisionMatchesBrief
            ? decision.option?.consequence
            : briefValueParts?.consequence,
          previewComment: briefAnchor?.reason ?? decision.reason,
          commentResolution: briefAnchor?.commentResolution,
          previewEvidence: resolveFoundationEvidenceCitations(
            interview.evidenceArchive,
            briefAnchor?.commentResolution?.evidenceRefs,
            false,
          ),
        }
      })
  const supplementalRows: FoundationBriefAnchorRow[] = v3Brief
    ? v3BriefSupplemental.map((briefQuestion, index) => {
        const option = briefQuestion.option
        const custom = briefQuestion.customText?.trim()
        const skipped = briefQuestion.status === 'skipped'
        const value = option?.label
          ?? custom
          ?? (skipped ? '暂时跳过' : briefQuestion.status)
        return {
          key: `supplemental:${briefQuestion.id}`,
          supplementalId: briefQuestion.id,
          label: '补充追问',
          value,
          summary: briefQuestion.question,
          previewNumber: `${briefQuestion.fusion ? 'F-' : ''}${String(9 + index).padStart(2, '0')}`,
          previewTitle: option?.label
            ?? (custom ? '作者自定义方案' : skipped ? '暂时跳过' : value),
          previewDescription: option?.description
            ?? custom
            ?? (skipped ? '该补充追问已暂时跳过。' : value),
          previewConsequence: option?.consequence,
          previewComment: briefQuestion.commentResolution?.authorCommentRaw,
          commentResolution: briefQuestion.commentResolution,
          previewEvidence: resolveFoundationEvidenceCitations(
            interview.evidenceArchive,
            briefQuestion.commentResolution?.evidenceRefs,
            true,
          ),
        }
      })
    : (legacyBrief ? legacyBriefSupplemental : currentSupplemental).map((briefQuestion, index) => {
        const decision = (interview.supplementalQuestions ?? [])
          .find((candidate) => candidate.id === briefQuestion.id)
        const custom = decision?.customText?.trim()
        const briefValueParts = legacyBrief
          ? parseFoundationDecisionValue(briefQuestion.value)
          : undefined
        const currentDecisionValue = decision?.option
          ? foundationOptionDecisionValue(decision.option)
          : custom ?? (decision?.status === 'skipped' ? '暂时跳过' : undefined)
        const decisionMatchesBrief = !legacyBrief
          || currentDecisionValue === briefQuestion.value
          || (Boolean(decision?.option) && decision?.option?.label === briefQuestion.value)
        const value = legacyBrief
          ? briefValueParts?.title || briefQuestion.value || '暂时跳过'
          : decision?.option?.label
            || custom
            || (decision?.status === 'skipped' ? '暂时跳过' : undefined)
            || briefQuestion.value
            || '暂时跳过'
        return {
          key: `supplemental:${briefQuestion.id}`,
          supplementalId: briefQuestion.id,
          label: '补充追问',
          value,
          summary: briefQuestion.question,
          previewNumber: `${decision?.fusion || briefQuestion.fusion ? 'F-' : ''}${String(9 + index).padStart(2, '0')}`,
          previewTitle: decisionMatchesBrief
            ? decision?.option?.label
              ?? (custom ? '作者自定义方案' : decision?.status === 'skipped' ? '暂时跳过' : value)
            : briefValueParts?.title ?? value,
          previewDescription: decisionMatchesBrief
            ? decision?.option?.description
              ?? custom
              ?? value
            : briefValueParts?.description
              ?? (briefQuestion.status === 'custom'
                ? briefQuestion.value
                : briefQuestion.status === 'skipped'
                  ? '该补充追问已暂时跳过。'
                  : '旧版摘要未保存完整方案正文。'),
          previewConsequence: decisionMatchesBrief
            ? decision?.option?.consequence
            : briefValueParts?.consequence,
          previewComment: decision?.reason ?? briefQuestion.reason,
          commentResolution: briefQuestion.commentResolution,
          previewEvidence: resolveFoundationEvidenceCitations(
            interview.evidenceArchive,
            briefQuestion.commentResolution?.evidenceRefs,
            false,
          ),
        }
      })
  const ledgerRows = [...anchorRows, ...supplementalRows]
  const pageCount = Math.max(1, Math.ceil(ledgerRows.length / 8))
  const activePage = Math.min(briefPage, pageCount - 1)
  const pageRows = ledgerRows.slice(activePage * 8, activePage * 8 + 8)
  const activePreview = preview
    ? ledgerRows.find((row) => row.key === preview.rowKey)
    : undefined
  const clearPreviewCloseTimer = () => {
    if (!previewCloseTimer.current) return
    clearTimeout(previewCloseTimer.current)
    previewCloseTimer.current = null
  }
  const openPreview = (rowKey: string, target: HTMLElement) => {
    clearPreviewCloseTimer()
    setPreview({ rowKey, ...foundationBriefPreviewPlacement(target) })
  }
  const closePreview = () => {
    clearPreviewCloseTimer()
    setPreview(null)
  }
  const queuePreviewClose = () => {
    clearPreviewCloseTimer()
    previewCloseTimer.current = setTimeout(() => {
      previewCloseTimer.current = null
      setPreview(null)
    }, 100)
  }

  useEffect(() => () => clearPreviewCloseTimer(), [])

  useEffect(() => {
    setBriefPage(Math.min(interview.briefPage ?? 0, pageCount - 1))
  }, [interview.briefPage, pageCount])

  useEffect(() => {
    if (!preview) return undefined
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') closePreview()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [preview])

  const resolvedCount = Object.values(interview.anchors).filter((anchor) =>
    anchor.status === 'answered' || anchor.status === 'custom' || anchor.status === 'na')
    .length
  const pendingLedgerCount = pendingAnchorKeys.length + pendingSupplementalCount
  const unresolvedCommentIds = lifecycleView && lifecycleView.commentGate.kind !== 'clear'
    ? lifecycleView.commentGate.commentIds
    : brief?.version === 2 ? brief.unresolvedCommentIds ?? [] : []
  const unresolvedCommentRows = ledgerRows.filter((row) => {
    const commentId = row.anchorKey
      ? `anchor:${row.anchorKey}`
      : row.supplementalId
        ? `supplemental:${row.supplementalId}`
        : ''
    return unresolvedCommentIds.includes(commentId)
  })
  const pendingLedgerLabels = [
    ...pendingAnchorKeys.map((key) => interview.anchors[key].label),
    ...currentSupplemental.flatMap((current, index) => {
      const saved = briefSupplemental.find((candidate) => candidate.id === current.id)
      if (!saved) return [`补充追问 ${String(9 + index).padStart(2, '0')}`]
      const { commentResolution: _resolution, ...comparable } = saved
      void _resolution
      return JSON.stringify(current) !== JSON.stringify(comparable)
        ? [`补充追问 ${String(9 + index).padStart(2, '0')}`]
        : []
    }),
  ]
  const changeBriefPage = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(nextPage, pageCount - 1))
    if (clamped === activePage) return
    setPreview(null)
    setBriefPage(clamped)
    void onCommand({ kind: 'set-brief-page', page: clamped })
  }
  const operationId = () => globalThis.crypto?.randomUUID?.()
    ?? `foundation-operation-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const lifecycleExpectation = (expectedBriefRef = lifecycleView?.displayBriefRef) => ({
    expectedBasisRevision: lifecycle?.liveBasis.revision ?? 0,
    expectedBasisFingerprint: lifecycle?.liveBasis.fingerprint ?? '',
    expectedBriefRef: expectedBriefRef!,
    expectedConfirmationId: lifecycleView?.activeConfirmation?.confirmationId ?? null,
    operationId: operationId(),
  })
  const weakLinkGate = lifecycleView?.weakLinkGate ?? { kind: 'clear' as const, weakLinkIds: [] }
  const weakLinkGateNeedsDisposition = weakLinkGate.kind === 'needs_disposition'
  const pendingWeakLinkIds = weakLinkGateNeedsDisposition ? weakLinkGate.weakLinkIds : []
  const weakLinkConfirmationBlocked = pendingWeakLinkIds.length > 0
  const canCarryForward = Boolean(
    isStaleConfirmed
    && lifecycleView?.activeConfirmation
    && lifecycleView.commentGate.kind === 'clear'
    && weakLinkGate.kind === 'clear'
    && !isGenerating,
  )
  const rowForDecisionRef = (ref: FoundationDecisionRef) => ledgerRows.find((row) =>
    ref.kind === 'anchor'
      ? row.anchorKey === ref.key
      : row.supplementalId === ref.id)
  const decisionRefLabel = (ref: FoundationDecisionRef) => {
    const row = rowForDecisionRef(ref)
    if (row) return `${row.label} · ${row.value}`
    return ref.kind === 'anchor'
      ? `锚点 · ${ref.key.replaceAll('_', ' ')}`
      : `补充追问 · ${ref.id}`
  }
  const renderDecisionChips = (decisionRefs: readonly FoundationDecisionRef[]) => (
    <span className="ask-brief-decision-chips" aria-label="关联决定">
      {decisionRefs.length === 0 ? (
        <span className="ask-brief-decision-chip is-missing">未标注关联决定</span>
      ) : decisionRefs.map((ref) => {
        const row = rowForDecisionRef(ref)
        const label = decisionRefLabel(ref)
        if (!row) {
          return <span key={`${ref.kind}:${'key' in ref ? ref.key : ref.id}`} className="ask-brief-decision-chip is-missing">{label}</span>
        }
        return (
          <button
            key={row.key}
            type="button"
            className="ask-brief-decision-chip"
            aria-label={`查看${label}的决定与证据`}
            aria-controls={`${previewId}-${row.key}`}
            aria-expanded={preview?.rowKey === row.key}
            onMouseEnter={(event) => openPreview(row.key, event.currentTarget)}
            onMouseLeave={queuePreviewClose}
            onFocus={(event) => openPreview(row.key, event.currentTarget)}
            onBlur={queuePreviewClose}
            onClick={(event) => openPreview(row.key, event.currentTarget)}
          >
            {label}
          </button>
        )
      })}
    </span>
  )
  const renderClaimCard = (
    label: string,
    claim: FoundationDerivedClaim | undefined,
    className = '',
    key?: string,
  ) => claim && (
    <article key={key} className={`ask-brief-claim${className ? ` ${className}` : ''}`}>
      <span className="ask-brief-claim-label">{label}</span>
      <FoundationClaimCopy text={claim.text} />
      {renderDecisionChips(claim.decisionRefs)}
    </article>
  )
  const weakLinkSeverityLabel = (severity: string) => {
    switch (severity.toLowerCase()) {
      case 'blocking':
      case 'blocker':
      case 'critical':
        return '阻断'
      case 'warning':
      case 'high':
        return '需处理'
      case 'low':
      case 'info':
        return '提示'
      default:
        return severity
    }
  }
  const weakLinkKindLabel = (kind: string) => {
    switch (kind) {
      case 'contradiction':
        return '前后矛盾'
      case 'unsupported_bridge':
        return '支撑跳跃'
      case 'serialization_gap':
        return '连载缺口'
      case 'terminal_gap':
        return '终局缺口'
      default:
        return undefined
    }
  }
  const weakLinkOptionIcon = (kind: FoundationWeakLinkDispositionKind) => {
    switch (kind) {
      case 'revise':
        return <IconUndo size={13} aria-hidden="true" />
      case 'accept_risk':
        return <IconShield size={13} aria-hidden="true" />
      case 'mark_non_blocking':
        return <IconMinus size={13} aria-hidden="true" />
    }
  }
  const weakLinkDispositionLabel = (kind: FoundationWeakLinkDispositionKind) => {
    switch (kind) {
      case 'revise': return '已转回改'
      case 'accept_risk': return '已接受风险'
      case 'mark_non_blocking': return '已交给 Architect'
    }
  }
  const weakLinkDispositionFor = (weakLinkId: string) => {
    const activeRef = activeArtifact?.ref
    if (!activeRef) return undefined
    return [...(lifecycle?.weakLinkDispositions ?? [])]
      .reverse()
      .find((entry) => sameBriefRef(entry.briefRef, activeRef) && entry.weakLinkId === weakLinkId)
  }
  const weakLinkNeedsDisposition = (weakLinkId: string) => pendingWeakLinkIds.includes(weakLinkId)
  const canDisposeWeakLink = (weakLinkId: string) => Boolean(
    lifecycle
    && lifecycleView?.displayBriefRef
    && activeArtifact?.ref
    && sameBriefRef(activeArtifact.ref, lifecycleView.displayBriefRef)
    && weakLinkNeedsDisposition(weakLinkId)
    && !isGenerating
    && !viewingComparison
    && (!canCompareReadyCandidate || briefArtifactView === 'current'),
  )
  const weakLinkPendingCount = v3Synthesis
    ? v3Synthesis.weakLinks.filter((weakLink) => weakLinkNeedsDisposition(weakLink.id)).length
    : 0
  const weakLinkDisposedCount = v3Synthesis
    ? v3Synthesis.weakLinks.filter((weakLink) => weakLinkDispositionFor(weakLink.id)).length
    : 0
  const moveWeakLinkOptionFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    )
    if (options.length === 0) return
    event.preventDefault()
    const index = options.indexOf(document.activeElement as HTMLButtonElement)
    let next = index
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = options.length - 1
    else if (event.key === 'ArrowRight') next = index < 0 ? 0 : (index + 1) % options.length
    else next = index < 0 ? options.length - 1 : (index - 1 + options.length) % options.length
    options[next]?.focus()
  }
  const focusFirstPendingWeakLink = () => {
    const firstPending = v3Synthesis?.weakLinks.find((weakLink) => weakLinkNeedsDisposition(weakLink.id))
    if (!firstPending) return
    const card = weakLinkCardRefs.current[firstPending.id]
    if (!card) return
    card.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    card.focus({ preventScroll: true })
  }
  const disposeWeakLink = async (
    weakLink: FoundationWeakLink,
    disposition: FoundationWeakLinkDispositionKind,
  ) => {
    const expectedBriefRef = activeArtifact?.ref
    if (!expectedBriefRef || weakLinkPending || !canDisposeWeakLink(weakLink.id)) return
    setWeakLinkPending({ weakLinkId: weakLink.id, disposition })
    setWeakLinkErrors((current) => {
      if (!current[weakLink.id]) return current
      const next = { ...current }
      delete next[weakLink.id]
      return next
    })
    try {
      const note = weakLinkNotes[weakLink.id]?.trim()
      await onCommand({
        kind: 'dispose-weak-link',
        weakLinkId: weakLink.id,
        disposition,
        ...(note ? { note } : {}),
        ...lifecycleExpectation(expectedBriefRef),
      } as unknown as IpcRequest['foundation:command']['command'])
    } catch {
      // The owning session hook also publishes command failures through `error`;
      // mirror the failure next to the card so the author can retry in place.
      setWeakLinkErrors((current) => ({ ...current, [weakLink.id]: '处置保存失败，请重试。' }))
    } finally {
      setWeakLinkPending(null)
    }
  }
  const candidateSynthesis = readFoundationBriefSynthesisV3(candidateArtifact?.brief)
  const confirmedSynthesis = readFoundationBriefSynthesisV3(confirmedArtifact?.brief)
  const comparisonCopy = (candidate: typeof candidateArtifact, synthesis: FoundationBriefSynthesisV3 | undefined) =>
    synthesis?.projectDefinition?.text
    ?? (candidate?.brief.version !== 3 ? candidate?.brief.narrativeSummary : undefined)
    ?? '该版本未提供可对照的摘要。'
  const briefRefLabel = (ref: FoundationBriefRefV1 | undefined) => ref
    ? `${ref.briefId} · r${ref.revision} · ${ref.contentHash.slice(0, 8)}`
    : '未提供版本引用'
  const comparisonProjectDefinitionChanged = comparisonCopy(candidateArtifact, candidateSynthesis)
    !== comparisonCopy(confirmedArtifact, confirmedSynthesis)
  const briefArtifactViews: readonly BriefArtifactView[] = ['current', 'confirmed', 'compare']
  const switchBriefArtifactViewByKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    current: BriefArtifactView,
  ) => {
    if (!canCompareReadyCandidate) return
    let next: BriefArtifactView | undefined
    if (event.key === 'Home') next = briefArtifactViews[0]
    else if (event.key === 'End') next = briefArtifactViews[briefArtifactViews.length - 1]
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const direction = event.key === 'ArrowRight' ? 1 : -1
      const index = briefArtifactViews.indexOf(current)
      next = briefArtifactViews[(index + direction + briefArtifactViews.length) % briefArtifactViews.length]
    }
    if (!next) return
    event.preventDefault()
    setBriefArtifactView(next)
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-brief-artifact-view="${next}"]`)
      ?.focus()
  }

  return (
    <section className="ask-panel ask-brief-panel" aria-label="Foundation Brief">
      <header className="ask-panel-header">
        <span className="ask-panel-kicker">Foundation Brief</span>
        <div className="ask-panel-anchor">
          <strong>立项摘要</strong>
          <span className="ask-verdict-chip">
            {isGenerating
              ? '更新中'
              : needsRefreshPresentation
                ? isStaleConfirmed ? '待复核' : '待刷新'
                : isFreshConfirmed
                  ? '已确认'
                  : brief ? '待确认' : '可立项'}
          </span>
        </div>
        <div className="ask-header-actions">
          <button
            type="button"
            className="ask-icon-btn"
            aria-label="关闭并保留"
            onClick={() => onClose ? onClose() : void onCommand({ kind: 'pause' })}
          >
            <IconX size={15} />
          </button>
        </div>
      </header>
      <div className="ask-panel-scroll">
        <div className="ask-manuscript ask-brief-manuscript">
          <section className="ask-manuscript-section">
            <div className="ask-manuscript-eyebrow">
              <strong>Σ</strong>
              <span>Synthesis · 闭环判定</span>
            </div>
            <h2 className="ask-brief-headline">
              {needsRefreshPresentation
                ? isStaleConfirmed
                  ? '当前材料已经变化，旧版立项摘要仍被保留'
                  : hasStaleCandidate
                    ? '生成摘要后材料又有变化，这版候选需要更新'
                    : '立项账本已经更新，先完成联动复核'
                : hasReadyCandidate
                  ? '新版立项摘要已生成，等待你的确认'
                  : isFreshConfirmed
                    ? '这版立项摘要已确认，可继续转为新书'
                    : brief ? '锚点已经收束为立项摘要' : '锚点已经足以收束为立项摘要'}
            </h2>
            <p className="ask-brief-copy">
              {isStaleConfirmed
                ? `这仍是上次确认的旧稿。${lifecycleView?.staleChanges.length
                  ? `待复核变化：${lifecycleView.staleChanges.map((change) => change.label).join('、')}。`
                  : '当前依据与确认时不同。'}你可以沿用旧稿，也可以按当前材料更新；只有后者会调用模型。`
                : hasStaleCandidate
                  ? '这份候选生成后，当前材料又发生了变化，因此不能直接确认。旧确认稿仍会保留；请按当前材料重新更新。'
                : !lifecycle && briefNeedsRefresh
                  ? `已更新 ${pendingLedgerCount} 项（${pendingLedgerLabels.join('、')}）。旧摘要已冻结；可继续回改或追加问题，完成后统一刷新一次。`
                : v3Synthesis
                  ? '这版 Brief 以项目定义、连贯性、连载逻辑、终局承诺和薄弱环节组织；每项都可回溯到关联决定。'
                  : legacyBrief?.sourceSummary ?? interview.readinessRationale ?? '当前材料已准备好进入立项复核。'}
            </p>
            {canCompareReadyCandidate && (
              <div className="ask-brief-version-control">
                <div className="ask-brief-version-tabs" role="tablist" aria-label="新版候选与已确认旧稿">
                  <button
                    type="button"
                    id={candidateBriefTabId}
                    role="tab"
                    data-brief-artifact-view="current"
                    aria-selected={briefArtifactView === 'current'}
                    aria-controls={candidateBriefPanelId}
                    tabIndex={briefArtifactView === 'current' ? 0 : -1}
                    onClick={() => setBriefArtifactView('current')}
                    onKeyDown={(event) => switchBriefArtifactViewByKey(event, 'current')}
                  >
                    新版候选 · r{candidateArtifact?.ref.revision}
                  </button>
                  <button
                    type="button"
                    id={confirmedBriefTabId}
                    role="tab"
                    data-brief-artifact-view="confirmed"
                    aria-selected={briefArtifactView === 'confirmed'}
                    aria-controls={confirmedBriefPanelId}
                    tabIndex={briefArtifactView === 'confirmed' ? 0 : -1}
                    onClick={() => setBriefArtifactView('confirmed')}
                    onKeyDown={(event) => switchBriefArtifactViewByKey(event, 'confirmed')}
                  >
                    已确认旧稿 · r{confirmedArtifact?.ref.revision}
                  </button>
                  <button
                    type="button"
                    id={comparisonBriefTabId}
                    role="tab"
                    data-brief-artifact-view="compare"
                    aria-selected={briefArtifactView === 'compare'}
                    aria-controls={comparisonBriefPanelId}
                    tabIndex={briefArtifactView === 'compare' ? 0 : -1}
                    onClick={() => setBriefArtifactView('compare')}
                    onKeyDown={(event) => switchBriefArtifactViewByKey(event, 'compare')}
                  >
                    对比两版
                  </button>
                </div>
                {briefArtifactView === 'compare' && (
                  <div
                    id={comparisonBriefPanelId}
                    className="ask-brief-version-compare"
                    role="tabpanel"
                    aria-labelledby={comparisonBriefTabId}
                  >
                    <article>
                      <span>已确认旧稿</span>
                      <small>{briefRefLabel(confirmedArtifact?.ref)}</small>
                      <FoundationClaimCopy text={comparisonCopy(confirmedArtifact, confirmedSynthesis)} />
                    </article>
                    <article>
                      <span>新版候选</span>
                      <small>{briefRefLabel(candidateArtifact?.ref)}</small>
                      <FoundationClaimCopy text={comparisonCopy(candidateArtifact, candidateSynthesis)} />
                    </article>
                    <p>
                      {comparisonProjectDefinitionChanged
                        ? '项目定义已变化；请切换到新版候选，按关联决定完成复核后再确认。'
                        : '项目定义未变化；仍请核对下方结构化主张和版本引用。'}
                    </p>
                  </div>
                )}
              </div>
            )}
            {legacyBrief && (
              <div
                id={canCompareReadyCandidate ? activeBriefPanelId : undefined}
                className="ask-brief-narrative"
                role={canCompareReadyCandidate ? 'tabpanel' : undefined}
                aria-labelledby={canCompareReadyCandidate ? activeBriefTabId : undefined}
              >
                <span>连贯立项摘要</span>
                <p>{legacyBrief.narrativeSummary}</p>
              </div>
            )}
          </section>

          {v3Synthesis && !viewingComparison && (
            <section
              id={canCompareReadyCandidate ? activeBriefPanelId : undefined}
              className="ask-manuscript-section ask-brief-synthesis"
              role={canCompareReadyCandidate ? 'tabpanel' : undefined}
              aria-labelledby={canCompareReadyCandidate ? activeBriefTabId : `${previewId}-structured-synthesis`}
            >
              <div className="ask-brief-synthesis-head">
                <span id={`${previewId}-structured-synthesis`}>结构化闭环 · Structured Synthesis</span>
                <small>每项可悬停或聚焦关联决定，查看原始方案与证据。</small>
              </div>
              {renderClaimCard('项目定义', v3Synthesis.projectDefinition, 'is-project-definition')}
              {v3Synthesis.coherenceClaims.length > 0 && (
                <div className="ask-brief-coherence-claims" aria-label="连贯性主张">
                  <div className="ask-brief-synthesis-subhead">连贯性主张</div>
                  {v3Synthesis.coherenceClaims.map((claim, index) =>
                    renderClaimCard(`主张 ${String(index + 1).padStart(2, '0')}`, claim, '', `coherence-${index}`))}
                </div>
              )}
              {Object.values(v3Synthesis.serializationLogic).some(Boolean) && (
                <div className="ask-brief-serialization" aria-label="序列化逻辑">
                  <div className="ask-brief-synthesis-subhead">连载序列化逻辑</div>
                  <div className="ask-brief-serialization-grid">
                    {renderClaimCard('可重复循环', v3Synthesis.serializationLogic.repeatableLoop)}
                    {renderClaimCard('升级路径', v3Synthesis.serializationLogic.escalationPath)}
                    {renderClaimCard('对手压力', v3Synthesis.serializationLogic.oppositionPressure)}
                    {renderClaimCard('代价传播', v3Synthesis.serializationLogic.costPropagation)}
                  </div>
                </div>
              )}
              {renderClaimCard('终局承诺', v3Synthesis.terminalPromise, 'is-terminal-promise')}
              {v3Synthesis.weakLinks.length > 0 && (
                <div className="ask-brief-weak-links" aria-label="薄弱环节与处置">
                  <div className="ask-brief-weak-links-head">
                    <div className="ask-brief-weak-links-title">
                      <span className="ask-brief-synthesis-subhead">
                        {weakLinkPendingCount > 0 ? `薄弱环节 · ${weakLinkPendingCount} 项待处置` : '薄弱环节'}
                      </span>
                      <small>
                        {weakLinkPendingCount > 0
                          ? '确认 Foundation Brief 前，请逐项选择处理方式。'
                          : weakLinkDisposedCount > 0
                            ? '全部处置已保存。'
                            : '当前弱链不阻止确认。'}
                      </small>
                    </div>
                    <span
                      className={`ask-brief-weak-links-count${weakLinkPendingCount > 0 ? ' is-pending' : ' is-done'}`}
                    >
                      {weakLinkPendingCount > 0
                        ? `待处置 ${weakLinkPendingCount}`
                        : weakLinkDisposedCount > 0
                          ? `已处置 ${weakLinkDisposedCount} / ${v3Synthesis.weakLinks.length}`
                          : '不阻塞确认'}
                    </span>
                  </div>
                  {v3Synthesis.weakLinks.map((weakLink) => {
                    const isSaving = weakLinkPending?.weakLinkId === weakLink.id
                    const savingDisposition = isSaving ? weakLinkPending?.disposition : undefined
                    const disposition = weakLinkDispositionFor(weakLink.id)
                    const needsDisposition = weakLinkNeedsDisposition(weakLink.id)
                    const canDispose = canDisposeWeakLink(weakLink.id)
                    const note = weakLinkNotes[weakLink.id] ?? disposition?.note ?? ''
                    const controlsDisabled = sending || weakLinkPending !== null || !canDispose
                    const actionUnavailableLabel = disposition
                      ? '处置已保存；当前 Brief 版本下不可更改。'
                      : !needsDisposition
                        ? '该弱链的生命周期处置已清除；确认网关不再等待此项。'
                        : viewingComparison || !sameBriefRef(activeArtifact?.ref, lifecycleView?.displayBriefRef)
                          ? '请切回当前候选；处置命令只能作用于生命周期当前展示的 Brief。'
                          : '当前会话尚未提供可执行的 Brief 处置上下文。'
                    return (
                      <article
                        key={weakLink.id}
                        ref={(element) => {
                          weakLinkCardRefs.current[weakLink.id] = element
                        }}
                        tabIndex={-1}
                        className={`ask-brief-weak-link${needsDisposition ? ' is-pending' : ''}${disposition ? ' is-disposed' : ''}${isSaving ? ' is-saving' : ''}`}
                        data-severity={weakLink.severity.toLowerCase()}
                      >
                        <div className="ask-brief-weak-link-head">
                          <span className="ask-brief-weak-link-kind">
                            {weakLinkKindLabel(weakLink.kind) && <em>{weakLinkKindLabel(weakLink.kind)}</em>}
                            <span>{weakLink.kind}</span>
                          </span>
                          <span className="ask-brief-weak-link-head-tags">
                            <span className="ask-brief-weak-link-severity">{weakLinkSeverityLabel(weakLink.severity)}</span>
                            <span
                              className={`ask-brief-weak-link-status${disposition ? ' is-done' : needsDisposition ? ' is-pending' : ''}`}
                            >
                              {disposition && <IconCheck size={9} aria-hidden="true" />}
                              {disposition
                                ? weakLinkDispositionLabel(disposition.disposition)
                                : needsDisposition
                                  ? '待你决定'
                                  : '不阻塞确认'}
                            </span>
                          </span>
                        </div>
                        <FoundationClaimCopy text={weakLink.statement} />
                        {renderDecisionChips(weakLink.decisionRefs)}
                        {weakLink.missingInformation && (
                          <details className="ask-brief-weak-link-missing">
                            <summary>仍缺少的信息</summary>
                            <p>{weakLink.missingInformation}</p>
                          </details>
                        )}
                        {disposition?.note && (
                          <p className="ask-brief-weak-link-disposition" aria-live="polite">
                            处置说明：{disposition.note}
                          </p>
                        )}
                        <div className="ask-brief-weak-link-choice">
                          <span className={`ask-brief-weak-link-choice-label${needsDisposition ? ' is-pending' : ''}`}>
                            {disposition
                              ? '已选处置方式'
                              : needsDisposition
                                ? (
                                  <>
                                    请选择处置方式
                                    <b className="ask-brief-weak-link-choice-required">必选</b>
                                  </>
                                )
                                : '该弱链当前不阻止确认。'}
                          </span>
                          <div
                            className="ask-brief-weak-link-actions"
                            role="group"
                            aria-label={`处置薄弱环节：${weakLink.kind}`}
                            onKeyDown={moveWeakLinkOptionFocus}
                          >
                            {FOUNDATION_WEAK_LINK_OPTIONS.map((option) => {
                              const selected = disposition?.disposition === option.kind
                              const savingThis = savingDisposition === option.kind
                              return (
                                <button
                                  key={option.kind}
                                  type="button"
                                  className={`ask-brief-weak-link-option${selected ? ' is-selected' : ''}${savingThis ? ' is-saving' : ''}`}
                                  aria-label={`${option.label}：${weakLink.kind}`}
                                  aria-pressed={selected}
                                  disabled={controlsDisabled}
                                  title={canDispose ? option.title : actionUnavailableLabel}
                                  onClick={() => void disposeWeakLink(weakLink, option.kind)}
                                >
                                  <span className="ask-brief-weak-link-option-icon" aria-hidden="true">
                                    {savingThis
                                      ? <span className="ask-brief-weak-link-option-spinner" />
                                      : weakLinkOptionIcon(option.kind)}
                                  </span>
                                  <span className="ask-brief-weak-link-option-copy">
                                    <span className="ask-brief-weak-link-option-label">{option.label}</span>
                                    <small>{savingThis ? '保存中…' : option.hint}</small>
                                  </span>
                                  <span className="ask-brief-weak-link-option-check" aria-hidden="true">
                                    {selected && <IconCheck size={10} />}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                        {weakLinkErrors[weakLink.id] && (
                          <p className="ask-brief-weak-link-error" role="alert">
                            {weakLinkErrors[weakLink.id]}
                          </p>
                        )}
                        <details className="ask-brief-weak-link-note">
                          <summary>{note ? '处置说明' : '添加处置说明（可选）'}</summary>
                          <textarea
                            aria-label={`为「${weakLink.kind}」补充处置说明`}
                            value={note}
                            disabled={controlsDisabled}
                            onChange={(event) => setWeakLinkNotes((current) => ({
                              ...current,
                              [weakLink.id]: event.target.value,
                            }))}
                          />
                        </details>
                        {isSaving && <span className="ask-brief-weak-link-saving" role="status">正在保存处置…</span>}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          <section className="ask-manuscript-section">
            <div className="ask-brief-ledger">
              <div className="ask-brief-ledger-head">
                <span>锚点闭环 · Anchor Ledger</span>
                <span className="ask-brief-ledger-meta">
                  <span className="ask-brief-ledger-summary">
                    {resolvedCount} / 8 已定 · {needsRefreshPresentation
                      ? hasStaleCandidate && !isStaleConfirmed
                        ? '候选依据已变化'
                        : `${lifecycleView?.staleChanges.length ?? pendingLedgerCount} 类变化待复核`
                      : supplementalRows.length > 0
                        ? `补充追问 ${supplementalRows.length}`
                        : '点回改可返回重问'}
                  </span>
                  {pageCount > 1 && (
                    <span className="ask-brief-pager" aria-label="立项账本分页">
                      <button
                        type="button"
                        className="ask-brief-page-button is-previous"
                        aria-label="上一页"
                        disabled={activePage === 0}
                        onClick={() => changeBriefPage(activePage - 1)}
                      >
                        <IconChevronRight size={11} aria-hidden="true" />
                      </button>
                      <span className="ask-brief-page-indicator" aria-live="polite">
                        {activePage + 1} / {pageCount}
                      </span>
                      <button
                        type="button"
                        className="ask-brief-page-button"
                        aria-label="下一页"
                        disabled={activePage === pageCount - 1}
                        onClick={() => changeBriefPage(activePage + 1)}
                      >
                        <IconChevronRight size={11} aria-hidden="true" />
                      </button>
                    </span>
                  )}
                </span>
              </div>
              <div className="ask-brief-anchors">
                {pageRows.map((anchor, index) => (
                  <article key={anchor.key} className="ask-brief-anchor">
                    <span className="ask-brief-anchor-num">
                      {String(activePage * 8 + index + 1).padStart(2, '0')}
                    </span>
                    <span className="ask-brief-anchor-copy">
                      <em>{anchor.label}</em>
                      <strong>{anchor.value}</strong>
                      {anchor.summary && <small>{anchor.summary}</small>}
                    </span>
                    <span className="ask-brief-anchor-actions">
                      {commentResolutionLabel(anchor.commentResolution) && (
                        <span
                          className={`ask-brief-comment-state is-${anchor.commentResolution!.status}`}
                        >
                          {commentResolutionLabel(anchor.commentResolution)}
                        </span>
                      )}
                      <button
                        type="button"
                        className="ask-brief-anchor-info"
                        aria-label={`查看第 ${String(activePage * 8 + index + 1).padStart(2, '0')} 项${anchor.label}的完整方案卡`}
                        aria-controls={`${previewId}-${anchor.key}`}
                        aria-expanded={preview?.rowKey === anchor.key}
                        onMouseEnter={(event) => openPreview(anchor.key, event.currentTarget)}
                        onMouseLeave={queuePreviewClose}
                        onFocus={(event) => openPreview(anchor.key, event.currentTarget)}
                        onBlur={queuePreviewClose}
                        onClick={(event) => openPreview(anchor.key, event.currentTarget)}
                      >
                        <IconInfo size={12} />
                      </button>
                      <button
                        type="button"
                        className="ask-brief-anchor-revise"
                        disabled={sending}
                        onClick={() => void onCommand(anchor.anchorKey
                          ? { kind: 'revise-anchor', anchorKey: anchor.anchorKey }
                          : { kind: 'revise-supplemental', supplementalId: anchor.supplementalId! })}
                      >
                        回改
                      </button>
                    </span>
                  </article>
                ))}
              </div>
            </div>
            {activePreview && preview && typeof document !== 'undefined' && createPortal(
              <article
                id={`${previewId}-${activePreview.key}`}
                className="ask-brief-preview"
                role="tooltip"
                aria-label={`${activePreview.label}完整方案卡`}
                style={{
                  left: preview.left,
                  top: preview.top,
                  width: preview.width,
                  maxHeight: preview.maxHeight,
                }}
                onMouseEnter={clearPreviewCloseTimer}
                onMouseLeave={queuePreviewClose}
              >
                <div className="ask-brief-preview-head">
                  <span className="ask-option-index">{activePreview.previewNumber}</span>
                  <span className="ask-brief-preview-status">
                    <IconCheck size={10} aria-hidden="true" />
                    已定
                  </span>
                </div>
                <span className="ask-brief-preview-axis">{activePreview.label}</span>
                <strong className="ask-option-title">{activePreview.previewTitle}</strong>
                <span className="ask-option-mechanism">{activePreview.previewDescription}</span>
                <span className="ask-option-tradeoff">
                  <em>权衡 Tradeoff</em>
                  {activePreview.previewConsequence ?? '未提供额外权衡。'}
                </span>
                <span className="ask-option-comment">
                  <em>补充 Comment</em>
                  {activePreview.previewComment ?? '未补充。'}
                </span>
                {activePreview.commentResolution && (
                  <span className={`ask-option-comment-resolution is-${activePreview.commentResolution.status}`}>
                    <em>解析结果 · {commentResolutionLabel(activePreview.commentResolution)}</em>
                    {activePreview.commentResolution.status === 'unresolved'
                      ? activePreview.commentResolution.unresolvedReason ?? '现有证据不足，需作者回改确认。'
                      : activePreview.commentResolution.canonicalSupplement
                        ?? activePreview.commentResolution.interpretation
                        ?? '已完成解析。'}
                  </span>
                )}
                {activePreview.previewEvidence.length > 0 && (
                  <span className="ask-option-evidence-list">
                    <em>引用证据 Evidence</em>
                    {activePreview.previewEvidence.map((citation) => (
                      <FoundationEvidenceCitationCard
                        key={`${citation.ref.artifactId}:${citation.ref.revision}:${citation.ref.excerptHash}`}
                        citation={citation}
                        previewTitle={activePreview.previewTitle}
                        previewDescription={activePreview.previewDescription}
                      />
                    ))}
                  </span>
                )}
              </article>,
              document.body,
            )}
            {brief && brief.unresolved.length > 0 && (
              <p className="ask-unresolved">
                未决项：{brief.unresolved.map((key) => interview.anchors[key].label).join('、')}
              </p>
            )}
            {unresolvedCommentRows.length > 0 && (
              <div className="ask-unresolved ask-unresolved-comments">
                <span>以下作者补充尚未落证，确认与转书已暂停：</span>
                {unresolvedCommentRows.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    disabled={sending}
                    onClick={() => void onCommand(row.anchorKey
                      ? { kind: 'revise-anchor', anchorKey: row.anchorKey }
                      : { kind: 'revise-supplemental', supplementalId: row.supplementalId! })}
                  >
                    回改「{row.label}」
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="ask-manuscript-section ask-brief-usage">
            <div className="ask-alternative-heading">访谈用量 · Interview Usage</div>
            <FoundationUsage interview={interview} />
          </section>
          {error && <div className="ask-error">{error}</div>}
        </div>
      </div>
      <footer className="ask-panel-footer">
        <div className="ask-footer-status">
          <span>
            {isGenerating
              ? <>摘要 <b>更新中</b></>
              : needsRefreshPresentation
                ? <>摘要 <b>{isStaleConfirmed ? '待复核' : '待刷新'}</b></>
                : isFreshConfirmed
                  ? <>摘要 <b>已确认</b></>
                  : brief ? <>摘要 <b>待确认</b></> : <>闭环 <b>可生成</b></>}
          </span>
          <span>锚点 <b>{resolvedCount} / 8</b></span>
          {supplementalRows.length > 0 && (
            <span>追问 <b>{supplementalRows.length}</b></span>
          )}
          {v3Synthesis && (
            <span>
              薄弱环节 <b>{v3Synthesis.weakLinks.length}</b>
              {weakLinkConfirmationBlocked && <b> · {pendingWeakLinkIds.length} 待处置</b>}
            </span>
          )}
          {weakLinkConfirmationBlocked && (
            <button
              type="button"
              className="ask-footer-locate-weak-link"
              aria-label="定位到第一个待处置的薄弱环节"
              onClick={focusFirstPendingWeakLink}
            >
              定位待处置
            </button>
          )}
        </div>
        <div className="ask-footer-secondary">
          <button
            type="button"
            disabled={sending || resolvedCount < 8}
            onClick={() => void onCommand({ kind: 'ask-supplemental' })}
          >
            追加问题
          </button>
          <button type="button" disabled={sending} onClick={() => void restart()}>
            以当前材料重新开始
          </button>
          {isStaleConfirmed && (
            <button
              type="button"
              className="ask-brief-carry-action"
              disabled={sending || !canCarryForward}
              title={lifecycleView?.commentGate.kind !== 'clear'
                ? '仍有 Comment 需要落证，暂不能沿用旧稿'
                : weakLinkGate.kind !== 'clear'
                  ? '仍有薄弱环节待处置，暂不能沿用旧稿'
                  : '确认继续使用当前展示的旧稿，不调用模型'}
              onClick={() => {
                const confirmation = lifecycleView?.activeConfirmation
                if (!confirmation) return
                void onCommand({
                  kind: 'carry-forward-brief',
                  ...lifecycleExpectation(confirmation.briefRef),
                })
              }}
            >
              沿用旧稿 · 不调用模型
            </button>
          )}
        </div>
        {isFreshConfirmed ? (
          <button
            type="button"
            className="ask-confirm-btn ask-brief-action"
            onClick={onClose}
          >
            <span className="ask-brief-action-mark" aria-hidden="true">
              <IconCheck size={13} />
            </span>
            <span>完成复核</span>
            <IconChevronRight className="ask-brief-action-arrow" size={13} aria-hidden="true" />
          </button>
        ) : brief && !briefNeedsRefresh ? (
          <button
            type="button"
            className="ask-confirm-btn ask-brief-action"
            disabled={
              sending
              || unresolvedCommentRows.length > 0
              || weakLinkConfirmationBlocked
              || !confirmationTargetIsVisible
            }
            aria-busy={sending}
            title={weakLinkConfirmationBlocked
              ? `仍有 ${pendingWeakLinkIds.length} 个薄弱环节待处置，暂不能确认`
              : !confirmationTargetIsVisible
                ? '当前展示的是已确认旧稿；请切回新版候选后再确认'
                : undefined}
            onClick={() => void onCommand({
              kind: 'confirm-brief',
              ...lifecycleExpectation(confirmationArtifact?.ref),
            })}
          >
            <span className="ask-brief-action-mark" aria-hidden="true">
              <IconCheck size={13} />
            </span>
            <span>{sending
              ? '确认中…'
              : weakLinkConfirmationBlocked
                ? `先处置 ${pendingWeakLinkIds.length} 个薄弱环节`
                : !confirmationTargetIsVisible
                  ? '切回新版候选以确认'
                  : '确认 Foundation Brief'}</span>
            <IconChevronRight className="ask-brief-action-arrow" size={13} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="ask-confirm-btn ask-brief-action"
            disabled={sending || isGenerating}
            aria-busy={sending || isGenerating}
            onClick={() => void onCommand({
              kind: 'generate-brief',
              ...(lifecycle ? lifecycleExpectation() : {}),
            })}
          >
            <span className="ask-brief-action-mark" aria-hidden="true">
              <IconSparkle size={13} />
            </span>
            <span>
              {sending || isGenerating
                ? '更新中…'
                : briefNeedsRefresh ? '按当前材料更新 Brief' : '生成 Foundation Brief'}
            </span>
            <IconChevronRight className="ask-brief-action-arrow" size={13} aria-hidden="true" />
          </button>
        )}
      </footer>
    </section>
  )
}
