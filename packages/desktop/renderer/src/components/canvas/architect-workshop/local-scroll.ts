type ScrollAxis = 'horizontal' | 'vertical'

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Center a target by mutating only its explicitly owned scroll container.
 * DOM scrollIntoView is deliberately forbidden here because it may scroll
 * every ancestor up to the Workshop canvas.
 */
export function centerElementLocally(
  owner: HTMLElement,
  target: HTMLElement,
  axis: ScrollAxis,
): void {
  const ownerRect = owner.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()

  if (axis === 'horizontal') {
    const delta =
      targetRect.left + targetRect.width / 2 -
      (ownerRect.left + ownerRect.width / 2)
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return
    const maxScroll = Math.max(0, owner.scrollWidth - owner.clientWidth)
    owner.scrollLeft = clamp(owner.scrollLeft + delta, 0, maxScroll)
    return
  }

  const delta =
    targetRect.top + targetRect.height / 2 -
    (ownerRect.top + ownerRect.height / 2)
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return
  const maxScroll = Math.max(0, owner.scrollHeight - owner.clientHeight)
  owner.scrollTop = clamp(owner.scrollTop + delta, 0, maxScroll)
}
