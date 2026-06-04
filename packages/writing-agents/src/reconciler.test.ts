import { describe, it, expect } from 'vitest'
import { coerceDeltaEnums, liftTemporalFactCandidates } from './reconciler.js'
import { RuntimeStateDeltaSchema, type RuntimeStateDelta } from '@muses/writing-contracts'

describe('coerceDeltaEnums', () => {
  it('no-op on already-valid delta', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', name: 'Alice', role: 'protagonist' },
          { id: 'b', name: 'Bob', role: 'ally' },
        ],
      },
      hookOps: {
        upsert: [
          { id: 'H1', status: 'planted', payoffTiming: 'mid-arc' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(warnings).toEqual([])
    expect(delta.characterOps.upsert[0]!.role).toBe('protagonist')
    expect(delta.characterOps.upsert[1]!.role).toBe('ally')
    expect(delta.hookOps.upsert[0]!.status).toBe('planted')
    expect(delta.hookOps.upsert[0]!.payoffTiming).toBe('mid-arc')
  })

  it('coerces unknown role to "minor" and emits warning', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', name: 'Alice', role: 'supporting' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.characterOps.upsert[0]!.role).toBe('minor')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/characterOps\.upsert\[0\]\.role/)
    expect(warnings[0]).toMatch(/"supporting"/)
    expect(warnings[0]).toMatch(/"minor"/)
  })

  it('coerces Chinese role labels (helps debug LLM output)', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', name: 'X', role: '配角' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.characterOps.upsert[0]!.role).toBe('minor')
    expect(warnings[0]).toContain('配角')
  })

  it('preserves valid role mixed with invalid in the same array', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', role: 'protagonist' },
          { id: 'b', role: 'friend' },
          { id: 'c', role: 'ally' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.characterOps.upsert.map((u) => u.role)).toEqual([
      'protagonist',
      'minor',
      'ally',
    ])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/\[1\]/)
  })

  it('coerces unknown hook status to "planted"', () => {
    const delta = {
      hookOps: {
        upsert: [{ id: 'H1', status: 'active', payoffTiming: 'mid-arc' }],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.hookOps.upsert[0]!.status).toBe('planted')
    expect(warnings[0]).toMatch(/status/)
    expect(warnings[0]).toMatch(/"active"/)
  })

  it('coerces unknown payoffTiming to "mid-arc"', () => {
    const delta = {
      hookOps: {
        upsert: [{ id: 'H1', status: 'planted', payoffTiming: 'long-term' }],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.hookOps.upsert[0]!.payoffTiming).toBe('mid-arc')
    expect(warnings[0]).toMatch(/payoffTiming/)
  })

  it('handles missing characterOps / hookOps gracefully', () => {
    const delta = {}
    const warnings: string[] = []
    expect(() => coerceDeltaEnums(delta, warnings)).not.toThrow()
    expect(warnings).toEqual([])
  })

  it('handles null / non-object delta gracefully', () => {
    const warnings: string[] = []
    coerceDeltaEnums(null, warnings)
    coerceDeltaEnums(undefined, warnings)
    coerceDeltaEnums('not an object', warnings)
    coerceDeltaEnums(42, warnings)
    expect(warnings).toEqual([])
  })

  it('accumulates multiple warnings across both fields', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', role: 'supporting' },
          { id: 'b', role: 'friend' },
        ],
      },
      hookOps: {
        upsert: [
          { id: 'H1', status: 'active', payoffTiming: 'long-term' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(warnings).toHaveLength(4)
  })

  it('does not touch upsert items that omit the role field entirely', () => {
    // Some upserts may legitimately patch existing characters without
    // touching role; we should not inject a default for them.
    const delta = {
      characterOps: {
        upsert: [
          { id: 'existing-char', currentLocation: '酒馆' },  // no role
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(warnings).toEqual([])
    expect((delta.characterOps.upsert[0] as Record<string, unknown>).role).toBeUndefined()
  })
})

describe("liftTemporalFactCandidates", () => {
  it("lifts extractor candidates into delta.temporalFactOps.upsert with stamped fields", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({ chapter: 5 });
    const out = liftTemporalFactCandidates(delta, [
      { subject: "林秋", predicate: "位于", object: "青阳殿", evidenceQuote: "林秋立于殿前" },
    ], 5);
    expect(out.temporalFactOps?.upsert).toHaveLength(1);
    const f = out.temporalFactOps!.upsert[0]!;
    expect(f.id).toMatch(/^tf/);
    expect(f.validFrom).toBe(5);
    expect(f.sourceChapter).toBe(5);
    expect(f.validUntil).toBeNull();
    expect(f.provenance).toBe("extracted");
    expect(f.subject).toBe("林秋");
  });

  it("preserves LLM-emitted temporalFactOps (e.g. expire) and appends lifts", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({
      chapter: 8,
      temporalFactOps: { expire: [{ id: "tf-old", until: 7 }] },
    });
    const out = liftTemporalFactCandidates(delta, [
      { subject: "a", predicate: "b", object: "c" },
    ], 8);
    expect(out.temporalFactOps?.expire).toHaveLength(1);
    expect(out.temporalFactOps?.upsert).toHaveLength(1);
  });

  it("no candidates → delta unchanged", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({ chapter: 5 });
    const out = liftTemporalFactCandidates(delta, [], 5);
    expect(out.temporalFactOps?.upsert ?? []).toHaveLength(0);
  });

  // MINOR (Codex review): a replayed/legacy ReconcilerInput (extractor.json
  // checkpoint produced before PM-1, or an external caller) may carry
  // `candidates.temporalFacts === undefined`. `candidates.length` must not throw.
  it("tolerates undefined candidates (legacy/replayed extractor output)", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({ chapter: 5 });
    const out = liftTemporalFactCandidates(delta, undefined as never, 5);
    expect(out).toBe(delta);
  });
});
