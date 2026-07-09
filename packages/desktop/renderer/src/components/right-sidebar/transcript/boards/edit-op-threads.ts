import type { EditOpCard } from './boards-view'

export interface OpOccurrence {
  card: EditOpCard
  /** How many ops were merged into this row (1 = no merge). */
  retries: number
  /** 0 = first appearance across ordered threads; >0 ⇒ ↻ + evidence collapsed. */
  occurrence: number
  /** Sorted full issue membership for co-belonging chips. */
  issueIds: string[]
}

export interface IssueThread {
  issueId: string | null
  status: 'fixed' | 'unlanded'
  ops: OpOccurrence[]
}

/** React key for a multi-issue occurrence — never bare opId. */
export function occurrenceKey(opId: string, issueId: string | null): string {
  return `${opId}::${issueId ?? '∅'}`
}

function mergeKey(c: EditOpCard): string {
  return JSON.stringify([c.tool, c.error?.code ?? '', c.summary, [...c.issueIds].sort()])
}

interface Merged {
  card: EditOpCard
  retries: number
  issueIds: string[]
  firstEncounter: number
}

/**
 * Panel threads from the unanchored (or any) op list.
 * Spec §3.3 steps 1–6.
 */
export function buildIssueThreads(ops: readonly EditOpCard[]): IssueThread[] {
  // 1. strip finish
  const work = ops.filter((o) => o.tool !== 'finish_revision')
  if (work.length === 0) return []

  // 2. merge retries
  const groups = new Map<string, EditOpCard[]>()
  for (const o of work) {
    const k = mergeKey(o)
    const g = groups.get(k)
    if (g) g.push(o)
    else groups.set(k, [o])
  }
  const merged: Merged[] = []
  let encounter = 0
  // preserve first-seen order of merge keys as they appear in seq order
  const bySeq = [...work].sort((a, b) => a.seq - b.seq || a.opId.localeCompare(b.opId))
  const seenKey = new Set<string>()
  for (const o of bySeq) {
    const k = mergeKey(o)
    if (seenKey.has(k)) continue
    seenKey.add(k)
    const g = groups.get(k)!
    g.sort((a, b) => a.seq - b.seq || a.opId.localeCompare(b.opId))
    const rep = g[0]!
    merged.push({
      card: rep,
      retries: g.length,
      issueIds: [...rep.issueIds].sort(),
      firstEncounter: encounter++,
    })
  }

  // 3. expand to per-issue buckets (seq order of merged)
  merged.sort((a, b) => a.card.seq - b.card.seq || a.firstEncounter - b.firstEncounter)

  type Bucket = {
    issueId: string | null
    ops: Array<{ merged: Merged }>
    minSeq: number
    firstEncounter: number
  }
  const buckets = new Map<string, Bucket>()
  const bucketKey = (id: string | null) => id ?? '∅'

  for (const m of merged) {
    const ids = m.issueIds.length === 0 ? [null] : m.issueIds
    for (const id of ids) {
      const k = bucketKey(id)
      let b = buckets.get(k)
      if (!b) {
        b = {
          issueId: id,
          ops: [],
          minSeq: m.card.seq,
          firstEncounter: m.firstEncounter,
        }
        buckets.set(k, b)
      }
      b.ops.push({ merged: m })
      if (m.card.seq < b.minSeq) b.minSeq = m.card.seq
      if (m.firstEncounter < b.firstEncounter) b.firstEncounter = m.firstEncounter
    }
  }

  // 4. status
  const threads: IssueThread[] = []
  for (const b of buckets.values()) {
    const status = b.ops.some((x) => x.merged.card.state === 'applied')
      ? 'fixed'
      : 'unlanded'
    threads.push({
      issueId: b.issueId,
      status,
      ops: b.ops.map((x) => ({
        card: x.merged.card,
        retries: x.merged.retries,
        occurrence: 0, // filled in step 6
        issueIds: x.merged.issueIds,
      })),
      // stash sort keys on object via parallel arrays — use decorated sort
    } as IssueThread & { minSeq?: number; firstEncounter?: number })
    const t = threads[threads.length - 1] as IssueThread & {
      minSeq: number
      firstEncounter: number
    }
    t.minSeq = b.minSeq
    t.firstEncounter = b.firstEncounter
  }

  // 5. sort: fixed → unlanded → null last; within group minSeq then firstEncounter
  threads.sort((a, b) => {
    const aNull = a.issueId === null ? 1 : 0
    const bNull = b.issueId === null ? 1 : 0
    if (aNull !== bNull) return aNull - bNull
    if (aNull === 0) {
      const aFix = a.status === 'fixed' ? 0 : 1
      const bFix = b.status === 'fixed' ? 0 : 1
      if (aFix !== bFix) return aFix - bFix
    }
    const aa = a as IssueThread & { minSeq: number; firstEncounter: number }
    const bb = b as IssueThread & { minSeq: number; firstEncounter: number }
    if (aa.minSeq !== bb.minSeq) return aa.minSeq - bb.minSeq
    return aa.firstEncounter - bb.firstEncounter
  })

  // 6. occurrence numbering in final thread order; within thread by seq
  const seen = new Map<string, number>()
  for (const t of threads) {
    t.ops.sort((a, b) => a.card.seq - b.card.seq || a.card.opId.localeCompare(b.card.opId))
    for (const o of t.ops) {
      const n = seen.get(o.card.opId) ?? 0
      o.occurrence = n
      seen.set(o.card.opId, n + 1)
    }
  }

  // strip sort stash
  for (const t of threads) {
    delete (t as { minSeq?: number }).minSeq
    delete (t as { firstEncounter?: number }).firstEncounter
  }

  return threads
}

/**
 * Issues that have ≥1 applied op among **all** attempt cards
 * (including inline-anchored). Spec §4.5 — do NOT derive from unanchored threads.
 */
export function fixedIssueIds(cards: readonly EditOpCard[]): Set<string> {
  const out = new Set<string>()
  for (const c of cards) {
    if (c.tool === 'finish_revision') continue
    if (c.state !== 'applied') continue
    for (const id of c.issueIds) out.add(id)
  }
  return out
}
