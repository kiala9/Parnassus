/**
 * tool-field-tracker — pure checkpoint emitter for streaming tool-call args.
 *
 * Feeds successive best-effort partialArgs snapshots (from pi-ai partial-json)
 * and emits scalar fields only when they can no longer grow:
 *   1. a later key appears in the same object, or
 *   2. a later array element opens (parent element closed), or
 *   3. flush() at stream end.
 *
 * Growing tail strings are never emitted mid-stream. Each path emits at most once.
 */

export interface SettledField {
  /** JSON path, e.g. "volumes[2].theme" / "cards[0].tone". */
  readonly path: string
  readonly value: string | number | boolean
}

export interface ToolFieldTracker {
  /** Feed a new partial args snapshot; return newly settled fields (in order). */
  feed(partialArgs: Record<string, unknown> | undefined): readonly SettledField[]
  /** Stream end: settle every still-open scalar leaf. */
  flush(): readonly SettledField[]
}

type Scalar = string | number | boolean

interface Leaf {
  readonly path: string
  readonly value: Scalar
  readonly settled: boolean
}

function isScalar(value: unknown): value is Scalar {
  return (
    typeof value === 'string'
    || typeof value === 'number'
    || typeof value === 'boolean'
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Walk a snapshot and collect scalar leaves. `settledByAncestor` is true when
 * some container higher up already proved this branch is closed (later sibling
 * key / later array element).
 */
function collectLeaves(
  value: unknown,
  path: string,
  settledByAncestor: boolean,
  out: Leaf[],
): void {
  if (isScalar(value)) {
    // Root scalar is rare for tool args; only emit if path non-empty or root.
    out.push({ path, value, settled: settledByAncestor || path === '' })
    return
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const childPath = `${path}[${i}]`
      const settledHere = settledByAncestor || i < value.length - 1
      collectLeaves(value[i], childPath, settledHere, out)
    }
    return
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      const childPath = path.length > 0 ? `${path}.${key}` : key
      const settledHere = settledByAncestor || i < keys.length - 1
      collectLeaves(value[key], childPath, settledHere, out)
    }
  }
}

function leavesFromSnapshot(
  partialArgs: Record<string, unknown> | undefined,
  forceSettle: boolean,
): Leaf[] {
  if (partialArgs === undefined) return []
  const out: Leaf[] = []
  collectLeaves(partialArgs, '', forceSettle, out)
  // Root object is never itself a leaf; only named/indexed scalar paths.
  return out.filter((leaf) => leaf.path.length > 0)
}

export function createToolFieldTracker(): ToolFieldTracker {
  const emitted = new Set<string>()
  let lastSnapshot: Record<string, unknown> | undefined

  function emitFrom(
    partialArgs: Record<string, unknown> | undefined,
    forceSettle: boolean,
  ): readonly SettledField[] {
    if (partialArgs === undefined) return []
    lastSnapshot = partialArgs
    const leaves = leavesFromSnapshot(partialArgs, forceSettle)
    const newly: SettledField[] = []
    for (const leaf of leaves) {
      if (!leaf.settled && !forceSettle) continue
      if (emitted.has(leaf.path)) continue
      emitted.add(leaf.path)
      newly.push({ path: leaf.path, value: leaf.value })
    }
    return newly
  }

  return {
    feed(partialArgs) {
      return emitFrom(partialArgs, false)
    },
    flush() {
      return emitFrom(lastSnapshot, true)
    },
  }
}
