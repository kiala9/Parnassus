/**
 * Component 5 v4 (spec §7.1) — round-scoped extraction scratch.
 *
 * The watchdog (standby reconciler-family agent) edits extraction data
 * incrementally while a revise round is in flight. Those edits must not
 * touch canon until the round actually publishes: a reviser round is CAS /
 * fail-closed and can die wholesale (guard reject, abort), and a dead
 * round's extraction edits would otherwise be dirty writes. Mirror of the
 * DraftStore pattern: `begin()` opens a deep-copied scratch, `applyEdits()`
 * mutates only the scratch, `publish()` promotes it to canon, `discard()`
 * drops it. Rounds snapshot canon (`snapshot()`/`restore()`) so 回到上一稿
 * restores extraction state by swap, never by reverse edits.
 *
 * Ops are scoped to what a chapter proposal's delta can express and are
 * validated **against the delta only** — global-ledger conflicts are 小CA's
 * jurisdiction, not the workspace's. Referentially invalid ops are rejected
 * loudly (NoSilentFallback), never skipped silently.
 */

import type {
  Character,
  Hook,
  StatePatchProposal,
  TemporalFact,
} from "@muses/writing-contracts";

export type WatchdogEditOp =
  | { readonly kind: "fact.add"; readonly fact: TemporalFact }
  | { readonly kind: "fact.amend"; readonly factId: string; readonly patch: Partial<TemporalFact> }
  /** Remove a fact the extraction wrongly claimed (delete from delta upserts). */
  | { readonly kind: "fact.drop"; readonly factId: string }
  /** Close an EXISTING ledger fact at this chapter (delta.retract entry). */
  | { readonly kind: "fact.retract"; readonly factId: string }
  | { readonly kind: "hook.upsert"; readonly hook: Hook }
  | { readonly kind: "hook.drop"; readonly hookId: string }
  | { readonly kind: "character.upsert"; readonly character: Character }
  | { readonly kind: "character.drop"; readonly name: string }
  | { readonly kind: "summary.amend"; readonly events: string };

export interface WatchdogOpRejection {
  readonly op: WatchdogEditOp;
  readonly reason: string;
}

export interface WatchdogApplyResult {
  readonly applied: number;
  readonly rejected: ReadonlyArray<WatchdogOpRejection>;
}

export interface ExtractionSnapshot {
  readonly candidates: unknown;
  readonly proposal: StatePatchProposal;
}

export class ExtractionWorkspace {
  private canon: ExtractionSnapshot | undefined;
  private scratch: ExtractionSnapshot | undefined;
  private scratchRound: number | undefined;

  /** Round-1 background chain completion installs canon. */
  seed(candidates: unknown, proposal: StatePatchProposal): void {
    this.canon = { candidates, proposal };
    this.scratch = undefined;
    this.scratchRound = undefined;
  }

  hasCanon(): boolean {
    return this.canon !== undefined;
  }

  canonProposal(): StatePatchProposal | undefined {
    return this.canon?.proposal;
  }

  canonCandidates(): unknown {
    return this.canon?.candidates;
  }

  /** Deep copy of canon for the rounds[] snapshot tuple. */
  snapshot(): ExtractionSnapshot | undefined {
    return this.canon === undefined ? undefined : structuredClone(this.canon);
  }

  /** Revert path: swap canon back to a prior snapshot. Open scratch dies —
   *  it was derived from the canon being replaced. */
  restore(snap: ExtractionSnapshot): void {
    this.canon = structuredClone(snap);
    this.scratch = undefined;
    this.scratchRound = undefined;
  }

  begin(roundIndex: number): void {
    if (this.canon === undefined) {
      throw new Error("ExtractionWorkspace.begin: no canon seeded");
    }
    if (this.scratch !== undefined) {
      throw new Error(
        `ExtractionWorkspace.begin: scratch already open for round ${this.scratchRound}`,
      );
    }
    this.scratch = structuredClone(this.canon);
    this.scratchRound = roundIndex;
  }

  hasOpenScratch(): boolean {
    return this.scratch !== undefined;
  }

  /** The in-flight scratch proposal (slice rendering for the watchdog). */
  scratchProposal(): StatePatchProposal | undefined {
    return this.scratch?.proposal;
  }

  applyEdits(ops: ReadonlyArray<WatchdogEditOp>): WatchdogApplyResult {
    if (this.scratch === undefined) {
      throw new Error("ExtractionWorkspace.applyEdits: no open scratch");
    }
    const delta = this.scratch.proposal.jsonDelta;
    const rejected: WatchdogOpRejection[] = [];
    let applied = 0;

    for (const op of ops) {
      const reason = applyOne(delta, op);
      if (reason === undefined) applied += 1;
      else rejected.push({ op, reason });
    }
    return { applied, rejected };
  }

  /** Round published (CAS succeeded) → scratch becomes canon. */
  publish(): void {
    if (this.scratch === undefined) {
      throw new Error("ExtractionWorkspace.publish: no open scratch");
    }
    this.canon = this.scratch;
    this.scratch = undefined;
    this.scratchRound = undefined;
  }

  /** Round died (guard reject / abort) → scratch is dropped, canon intact. */
  discard(): void {
    this.scratch = undefined;
    this.scratchRound = undefined;
  }
}

type Delta = StatePatchProposal["jsonDelta"];

/** Returns undefined when applied, else the rejection reason. */
function applyOne(delta: Delta, op: WatchdogEditOp): string | undefined {
  switch (op.kind) {
    case "fact.add": {
      const ops = ensureFactOps(delta);
      if (ops.upsert.some((f) => f.id === op.fact.id)) {
        return `fact.add: id "${op.fact.id}" already in delta upserts (use fact.amend)`;
      }
      ops.upsert.push(op.fact);
      return undefined;
    }
    case "fact.amend": {
      const target = delta.temporalFactOps?.upsert.find((f) => f.id === op.factId);
      if (!target) return `fact.amend: id "${op.factId}" not in delta upserts`;
      Object.assign(target, op.patch, { id: target.id });
      return undefined;
    }
    case "fact.drop": {
      const ops = delta.temporalFactOps;
      const idx = ops?.upsert.findIndex((f) => f.id === op.factId) ?? -1;
      if (ops === undefined || idx < 0) {
        return `fact.drop: id "${op.factId}" not in delta upserts`;
      }
      ops.upsert.splice(idx, 1);
      return undefined;
    }
    case "fact.retract": {
      const ops = ensureFactOps(delta);
      if (ops.retract.includes(op.factId)) {
        return `fact.retract: id "${op.factId}" already retracted`;
      }
      ops.retract.push(op.factId);
      return undefined;
    }
    case "hook.upsert": {
      const ops = ensureHookOps(delta);
      const idx = ops.upsert.findIndex((h) => h.id === op.hook.id);
      if (idx >= 0) ops.upsert[idx] = op.hook;
      else ops.upsert.push(op.hook);
      return undefined;
    }
    case "hook.drop": {
      const ops = delta.hookOps;
      const idx = ops?.upsert.findIndex((h) => h.id === op.hookId) ?? -1;
      if (ops === undefined || idx < 0) {
        return `hook.drop: id "${op.hookId}" not in delta upserts`;
      }
      ops.upsert.splice(idx, 1);
      ops.mention = ops.mention.filter((id) => id !== op.hookId);
      ops.resolve = ops.resolve.filter((id) => id !== op.hookId);
      ops.defer = ops.defer.filter((id) => id !== op.hookId);
      return undefined;
    }
    case "character.upsert": {
      const ops = ensureCharacterOps(delta);
      const idx = ops.upsert.findIndex((c) => c.name === op.character.name);
      if (idx >= 0) ops.upsert[idx] = op.character;
      else ops.upsert.push(op.character);
      return undefined;
    }
    case "character.drop": {
      const ops = delta.characterOps;
      const idx = ops?.upsert.findIndex((c) => c.name === op.name) ?? -1;
      if (ops === undefined || idx < 0) {
        return `character.drop: name "${op.name}" not in delta upserts`;
      }
      ops.upsert.splice(idx, 1);
      return undefined;
    }
    case "summary.amend": {
      const entry = delta.summaryAppends.find((s) => s.chapter === delta.chapter);
      if (!entry) return `summary.amend: no summaryAppends entry for chapter ${delta.chapter}`;
      entry.events = op.events;
      return undefined;
    }
  }
}

function ensureFactOps(delta: Delta): NonNullable<Delta["temporalFactOps"]> {
  delta.temporalFactOps ??= { upsert: [], retract: [], expire: [] };
  return delta.temporalFactOps;
}

function ensureHookOps(delta: Delta): NonNullable<Delta["hookOps"]> {
  delta.hookOps ??= { upsert: [], mention: [], resolve: [], defer: [] };
  return delta.hookOps;
}

function ensureCharacterOps(delta: Delta): NonNullable<Delta["characterOps"]> {
  delta.characterOps ??= { upsert: [], remove: [] };
  return delta.characterOps;
}
