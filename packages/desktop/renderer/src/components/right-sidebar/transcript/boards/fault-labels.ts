/** reason → fixed short label (vune v4.1 S3-D3): banner/ticker width must be
 *  predictable, so the raw message never renders statically truncated — the
 *  short label fronts it and the full text scrolls / lives in the modal. */
export function faultReasonLabel(reason: string): string {
  switch (reason) {
    case 'stage-error':
      return '阶段出错'
    case 'contract-violation':
      return '输出不合规'
    case 'user-cancelled':
      return '已取消'
    case 'manual-pause':
      return '手动暂停'
    // TBO Ship1 B4 — causeCategory values (single label source for banners).
    case 'cancelled':
      return '已取消'
    case 'tool-fail':
      return '工具连败'
    case 'provider-error':
      return '模型服务出错'
    default:
      return reason
  }
}

export function faultKindLabel(kind: 'staged' | 'errored'): string {
  return kind === 'staged' ? '已暂存' : '出错'
}

/** Gate-parked phases resume into the takeover decision panel, not a stage
 *  re-run — mirror of TranscriptDivision's predicate (kept here to avoid a
 *  circular import through the boards shell). */
export function isTakeoverGatePhase(phase: string | undefined): boolean {
  return phase === 'awaiting_decisions' || phase === 'awaiting_continuity_acceptance'
}
