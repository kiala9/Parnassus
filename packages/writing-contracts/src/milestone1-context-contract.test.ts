import { describe, expect, it } from "vitest";

import {
  AuthorAccessV0Schema,
  BeatContractCollectionV0Schema,
  BeatContractV0Schema,
  CanonicalAtomRefSchema,
  ChapterOrEventRefV0Schema,
  ChapterRiskFlagSchema,
  CharacterKnowledgeV0Schema,
  CodexSurfaceIntentSchema,
  CodexUseProfileSchema,
  CodexUseV0Schema,
  DisclosurePolicyV0Schema,
  FactAtomSchema,
  FactTestSchema,
  JsonValueSchema,
  NarrativeFunctionSchema,
  ReaderDisclosureStateV0Schema,
  RuleAtomSchema,
  RuleEvaluationBindingSchema,
  RuleExprSchema,
  SurfacePolicySchema,
  UsageRequirementSchema,
  ValidationCoverageV0Schema,
  validateM1AuthorityCoverage,
  type BeatContractCollectionV0,
  type BeatContractV0,
  type RevisionRef,
} from "./index.js";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;

function revision(
  artifactId: string,
  contentHash = HASH_A,
): RevisionRef {
  return {
    authority: "test-authority",
    artifactId,
    revision: "rev-1",
    contentHash,
  };
}

function beat(overrides: Partial<BeatContractV0> = {}): BeatContractV0 {
  return {
    beatId: "beat-1",
    required: true,
    dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
    intent: "The character operates the artifact",
    orderAfter: [],
    proofCriteria: [
      {
        criterionId: "criterion-1",
        claimSchemaId: "claim.action",
        claimSchemaVersion: 0,
        expected: { action: "operate" },
      },
    ],
    expectedStateDeltaIds: ["delta-1"],
    ...overrides,
  };
}

function collection(): BeatContractCollectionV0 {
  return {
    beats: [beat()],
    codexUses: [
      {
        useId: "use-1",
        entityId: "entity-1",
        profile: "OPERATE",
        surfaceIntent: "IMPLICIT",
        required: true,
      },
    ],
    declaredExpectedStateDeltaIds: ["delta-1"],
  };
}

function contractCodes(result: ReturnType<typeof BeatContractCollectionV0Schema.safeParse>) {
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.params?.contractCode);
}

describe("M1 shared values and enums", () => {
  it("accepts every exact planning enum member", () => {
    expect(NarrativeFunctionSchema.options).toEqual([
      "HOOK",
      "SETUP",
      "ESCALATION",
      "REVERSAL",
      "REVEAL",
      "PAYOFF",
      "RECOVERY",
      "TRANSITION",
    ]);
    expect(ChapterRiskFlagSchema.options).toEqual([
      "RULE_HEAVY",
      "SECRET_HEAVY",
      "MULTI_CHARACTER",
      "LONG_DISTANCE_CONTINUITY",
      "TIME_JUMP",
      "POV_SHIFT",
    ]);
    expect(CodexUseProfileSchema.options).toEqual([
      "MENTION",
      "PARTICIPATE",
      "OPERATE",
      "CONSTRAIN",
      "FORESHADOW",
      "REVEAL",
    ]);
    expect(CodexSurfaceIntentSchema.options).toEqual([
      "NONE",
      "IMPLICIT",
      "EXPLICIT",
    ]);
    expect(UsageRequirementSchema.options).toEqual([
      "MUST_SURFACE",
      "MUST_CONSTRAIN",
      "MAY_ENRICH",
    ]);
    expect(SurfacePolicySchema.options).toEqual([
      "EXPLICIT_ALLOWED",
      "HINT_ONLY",
      "FORBIDDEN",
    ]);
  });

  it("accepts nested strict JSON values", () => {
    const value = {
      nullable: null,
      finite: 3.5,
      flags: [true, false],
      nested: { text: "七日" },
    };
    expect(JsonValueSchema.parse(value)).toEqual(value);
  });

  it.each([
    ["undefined", undefined],
    ["bigint", 1n],
    ["function", () => undefined],
    ["symbol", Symbol("not-json")],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["Date", new Date("2026-08-08T00:00:00.000Z")],
    ["Map", new Map([["key", "value"]])],
    ["class instance", new (class Value { field = "value"; })()],
    ["nested undefined", { nested: [undefined] }],
  ])("rejects %s at the JSON boundary", (_label, value) => {
    expect(JsonValueSchema.safeParse(value).success).toBe(false);
  });

  it("rejects cyclic JSON candidates deterministically", () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(JsonValueSchema.safeParse(cyclic).success).toBe(false);
  });

  it("rejects symbol-keyed and non-enumerable object state", () => {
    expect(JsonValueSchema.safeParse({ [Symbol("hidden")]: true }).success).toBe(
      false,
    );
    const hidden: Record<string, unknown> = {};
    Object.defineProperty(hidden, "value", { value: undefined });
    expect(JsonValueSchema.safeParse(hidden).success).toBe(false);
  });
});

describe("CodexUseV0 and BeatContractV0", () => {
  it("accepts strict forward-only Codex use and beat contracts", () => {
    expect(CodexUseV0Schema.parse(collection().codexUses[0])).toEqual(
      collection().codexUses[0],
    );
    expect(BeatContractV0Schema.parse(beat())).toEqual(beat());
  });

  it("rejects blank IDs, reverse edges, NONE, empty dependency and empty proof", () => {
    expect(
      CodexUseV0Schema.safeParse({ ...collection().codexUses[0], useId: " " })
        .success,
    ).toBe(false);
    expect(
      CodexUseV0Schema.safeParse({
        ...collection().codexUses[0],
        beatIds: ["beat-1"],
      }).success,
    ).toBe(false);
    expect(
      BeatContractV0Schema.safeParse({
        ...beat(),
        dependency: { kind: "NONE" },
      }).success,
    ).toBe(false);
    expect(
      BeatContractV0Schema.safeParse({
        ...beat(),
        dependency: { kind: "BOUND", codexUseIds: [] },
      }).success,
    ).toBe(false);
    expect(
      BeatContractV0Schema.safeParse({ ...beat(), proofCriteria: [] }).success,
    ).toBe(false);
  });

  it.each([
    [
      "duplicate use refs",
      { dependency: { kind: "BOUND", codexUseIds: ["use-1", "use-1"] } },
    ],
    ["self order", { orderAfter: ["beat-1"] }],
    ["duplicate order refs", { orderAfter: ["beat-0", "beat-0"] }],
    [
      "duplicate criteria",
      {
        proofCriteria: [
          beat().proofCriteria[0],
          beat().proofCriteria[0],
        ],
      },
    ],
    ["duplicate delta refs", { expectedStateDeltaIds: ["delta-1", "delta-1"] }],
  ])("rejects %s locally", (_label, override) => {
    expect(BeatContractV0Schema.safeParse(beat(override)).success).toBe(false);
  });

  it("rejects duplicate collection IDs with standard error metadata", () => {
    const input = collection();
    input.beats.push(
      beat({
        proofCriteria: [
          {
            criterionId: "criterion-2",
            claimSchemaId: "claim.second",
            claimSchemaVersion: 0,
            expected: true,
          },
        ],
      }),
    );
    input.codexUses.push({ ...input.codexUses[0]! });
    const parsed = BeatContractCollectionV0Schema.safeParse(input);
    expect(parsed.success).toBe(false);
    expect(contractCodes(parsed)).toContain("INCOMPLETE_CONTEXT_CONTRACT");
  });

  it.each([
    [
      "missing use",
      (input: BeatContractCollectionV0) => {
        input.beats[0]!.dependency.codexUseIds = ["missing-use"];
      },
      "UNRESOLVED_REF",
    ],
    [
      "missing order beat",
      (input: BeatContractCollectionV0) => {
        input.beats[0]!.orderAfter = ["missing-beat"];
      },
      "UNRESOLVED_REF",
    ],
    [
      "missing typed delta",
      (input: BeatContractCollectionV0) => {
        input.beats[0]!.expectedStateDeltaIds = ["missing-delta"];
      },
      "UNRESOLVED_REF",
    ],
  ])("rejects %s without repairing it", (_label, mutate, code) => {
    const input = collection();
    mutate(input);
    const parsed = BeatContractCollectionV0Schema.safeParse(input);
    expect(parsed.success).toBe(false);
    expect(contractCodes(parsed)).toContain(code);
  });

  it("rejects cyclic beat order", () => {
    const input = collection();
    input.beats[0]!.orderAfter = ["beat-2"];
    input.beats.push(
      beat({
        beatId: "beat-2",
        orderAfter: ["beat-1"],
        proofCriteria: [
          {
            criterionId: "criterion-2",
            claimSchemaId: "claim.second",
            claimSchemaVersion: 0,
            expected: true,
          },
        ],
      }),
    );
    const parsed = BeatContractCollectionV0Schema.safeParse(input);
    expect(parsed.success).toBe(false);
    expect(contractCodes(parsed)).toContain("INCOMPLETE_CONTEXT_CONTRACT");
  });
});

describe("canonical fact and rule inputs", () => {
  const entitySubject = { kind: "ENTITY" as const, entityId: "entity-1" };

  it("accepts strict canonical atom references and fact atoms", () => {
    expect(
      CanonicalAtomRefSchema.parse({ kind: "FACT", factId: "fact-1", revision: 0 }),
    ).toEqual({ kind: "FACT", factId: "fact-1", revision: 0 });
    expect(
      FactAtomSchema.safeParse({
        factId: "fact-1",
        entityId: "entity-1",
        predicateSchemaId: "duration",
        predicateSchemaVersion: 0,
        value: { amount: 7, unit: "day" },
        editorialRevision: 0,
        enforcement: "CLOSED_WORLD",
        sourceSpanId: "span-1",
      }).success,
    ).toBe(true);
    expect(
      FactAtomSchema.safeParse({
        factId: "fact-1",
        entityId: "entity-1",
        predicateSchemaId: "duration",
        predicateSchemaVersion: -1,
        value: 7,
        editorialRevision: 0,
        enforcement: "CLOSED_WORLD",
        sourceSpanId: "span-1",
      }).success,
    ).toBe(false);
  });

  it.each(["EQ", "NE", "IN", "RANGE", "EXISTS"] as const)(
    "preserves optional expected for %s",
    (operator) => {
      const base = {
        subject: entitySubject,
        predicateSchemaId: "predicate-1",
        predicateSchemaVersion: 0,
        operator,
      };
      expect(FactTestSchema.safeParse(base).success).toBe(true);
      expect(
        FactTestSchema.safeParse({ ...base, expected: { any: [1, 2] } }).success,
      ).toBe(true);
    },
  );

  it("preserves recursive ALL/ANY/NOT/IMPLIES rule expressions", () => {
    const test = {
      kind: "TEST" as const,
      test: {
        subject: entitySubject,
        predicateSchemaId: "predicate-1",
        predicateSchemaVersion: 0,
        operator: "EXISTS" as const,
      },
    };
    const expression = {
      kind: "IMPLIES" as const,
      if: { kind: "ALL" as const, items: [test, { kind: "NOT" as const, item: test }] },
      then: { kind: "ANY" as const, items: [test] },
    };
    expect(RuleExprSchema.parse(expression)).toEqual(expression);
    expect(
      RuleAtomSchema.safeParse({
        ruleId: "rule-1",
        expression,
        sourceSpanId: "span-1",
        editorialRevision: 0,
        enforcement: "CONSTRAINT",
      }).success,
    ).toBe(true);
  });

  it("accepts a strict role binding against a pinned event-order snapshot", () => {
    expect(
      RuleEvaluationBindingSchema.safeParse({
        ruleRef: { kind: "RULE", ruleId: "rule-1", revision: 0 },
        beatId: "beat-1",
        atStoryEventId: "event-1",
        eventOrderSnapshotRevision: revision("event-order"),
        roleBindings: { wielder: "entity-1" },
        bindingSchemaVersion: "binding-v1",
      }).success,
    ).toBe(true);
  });

  it("requires unique nonblank declarative coverage identifiers", () => {
    const valid = {
      supportedPredicateSchemas: ["duration@1"],
      supportedRuleOperators: ["TEST"],
      supportedRuleSubjectKinds: ["ENTITY"],
      supportedBindingSchemaVersions: ["binding-v1"],
      supportedClaimTypes: ["explicit-duration"],
      validatorSetVersion: "validators-v1",
    };
    expect(ValidationCoverageV0Schema.safeParse(valid).success).toBe(true);
    expect(
      ValidationCoverageV0Schema.safeParse({
        ...valid,
        supportedPredicateSchemas: ["duration@1", "duration@1"],
      }).success,
    ).toBe(false);
    expect(
      ValidationCoverageV0Schema.safeParse({
        ...valid,
        supportedRuleSubjectKinds: ["ENTITY", "NARRATOR"],
      }).success,
    ).toBe(false);
  });
});

describe("M1 disclosure, POV, and author-access authority", () => {
  const policy = {
    factId: "fact-1",
    earliestExplicitAt: { kind: "CHAPTER" as const, chapterNumber: 3 },
    preRevealModes: ["NONE", "HINT"] as const,
    allowedHintRefs: [] as RevisionRef[],
    forbiddenAliases: [] as string[],
    authorityRevision: revision("policy-1"),
  };
  const readerState = {
    manuscriptSnapshotRevision: revision("manuscript-1"),
    factId: "fact-1",
    state: "UNREVEALED" as const,
    evidenceSpanRefs: [] as RevisionRef[],
  };
  const knowledge = {
    focalizerId: "character-1",
    factId: "fact-1",
    beatIds: ["beat-1"] as [string, ...string[]],
    state: "KNOWS" as const,
    authorityRevision: revision("knowledge-1"),
  };
  const atomRef = { kind: "FACT" as const, factId: "fact-1", revision: 0 };
  const authorAccess = {
    authorityRevision: revision("access-1", HASH_B),
    grants: [{ atomRef, principal: "WRITER" as const, readLevel: "FULL" as const }],
  };

  it("accepts reasoned CHAPTER/EVENT references and rejects unstable ones", () => {
    expect(
      ChapterOrEventRefV0Schema.safeParse({ kind: "CHAPTER", chapterNumber: 1 })
        .success,
    ).toBe(true);
    expect(
      ChapterOrEventRefV0Schema.safeParse({ kind: "EVENT", eventId: "event-1" })
        .success,
    ).toBe(true);
    expect(
      ChapterOrEventRefV0Schema.safeParse({ kind: "CHAPTER", chapterNumber: 0 })
        .success,
    ).toBe(false);
  });

  it("preserves explicit empty disclosure authority arrays", () => {
    expect(DisclosurePolicyV0Schema.parse(policy).allowedHintRefs).toEqual([]);
    expect(ReaderDisclosureStateV0Schema.parse(readerState).evidenceSpanRefs).toEqual([]);
    expect(
      DisclosurePolicyV0Schema.safeParse({ ...policy, revealChapter: 3 }).success,
    ).toBe(false);
  });

  it("rejects duplicate disclosure refs and aliases", () => {
    const hint = revision("hint-1");
    expect(
      DisclosurePolicyV0Schema.safeParse({
        ...policy,
        allowedHintRefs: [hint, hint],
      }).success,
    ).toBe(false);
    expect(
      DisclosurePolicyV0Schema.safeParse({
        ...policy,
        forbiddenAliases: ["alias", "alias"],
      }).success,
    ).toBe(false);
    const span = revision("span-1");
    expect(
      ReaderDisclosureStateV0Schema.safeParse({
        ...readerState,
        evidenceSpanRefs: [span, span],
      }).success,
    ).toBe(false);
  });

  it("requires BELIEVES_FALSE value and forbids it for other states", () => {
    expect(CharacterKnowledgeV0Schema.safeParse(knowledge).success).toBe(true);
    expect(
      CharacterKnowledgeV0Schema.safeParse({
        ...knowledge,
        state: "BELIEVES_FALSE",
      }).success,
    ).toBe(false);
    expect(
      CharacterKnowledgeV0Schema.safeParse({
        ...knowledge,
        state: "BELIEVES_FALSE",
        believedValue: "false identity",
      }).success,
    ).toBe(true);
    expect(
      CharacterKnowledgeV0Schema.safeParse({
        ...knowledge,
        believedValue: "contradiction",
      }).success,
    ).toBe(false);
    expect(
      CharacterKnowledgeV0Schema.safeParse({ ...knowledge, beatIds: [] }).success,
    ).toBe(false);
  });

  it("rejects overlapping author-access grants for one atom/principal", () => {
    expect(AuthorAccessV0Schema.safeParse(authorAccess).success).toBe(true);
    expect(
      AuthorAccessV0Schema.safeParse({
        ...authorAccess,
        grants: [
          authorAccess.grants[0],
          { ...authorAccess.grants[0], readLevel: "OPERATIONAL" },
        ],
      }).success,
    ).toBe(false);
  });

  function coverageInput() {
    return {
      disclosureOperationFactIds: ["fact-1"],
      povRequirements: [
        { focalizerId: "character-1", factId: "fact-1", beatId: "beat-1" },
      ],
      authorAccessRequirements: [
        { atomRef, principal: "WRITER" as const, minimumReadLevel: "FULL" as const },
      ],
      disclosurePolicies: [policy],
      readerDisclosureStates: [readerState],
      characterKnowledge: [knowledge],
      authorAccess: {
        ...authorAccess,
        grants: authorAccess.grants.map((grant) => ({
          ...grant,
          atomRef: { ...grant.atomRef },
        })),
      },
    };
  }

  it("validates exact complete M1 authority coverage", () => {
    expect(validateM1AuthorityCoverage(coverageInput())).toEqual({
      valid: true,
      errors: [],
    });
  });

  it("returns deterministic standard errors for every missing authority", () => {
    const input = coverageInput();
    input.disclosurePolicies = [];
    input.characterKnowledge = [];
    input.authorAccess.grants = [];
    const first = validateM1AuthorityCoverage(input);
    const second = validateM1AuthorityCoverage(input);
    expect(second).toEqual(first);
    expect(first.valid).toBe(false);
    expect(first.errors.map((error) => error.code)).toEqual([
      "DISCLOSURE_COVERAGE_UNAVAILABLE",
      "POLICY_CONFLICT",
      "POV_COVERAGE_UNAVAILABLE",
    ]);
  });

  it.each([
    [
      "disclosure operation",
      (input: ReturnType<typeof coverageInput>) => {
        input.disclosureOperationFactIds.push("fact-1");
      },
      "DISCLOSURE_COVERAGE_UNAVAILABLE",
    ],
    [
      "POV",
      (input: ReturnType<typeof coverageInput>) => {
        input.povRequirements.push({ ...input.povRequirements[0]! });
      },
      "POV_COVERAGE_UNAVAILABLE",
    ],
    [
      "author access",
      (input: ReturnType<typeof coverageInput>) => {
        input.authorAccessRequirements.push({
          ...input.authorAccessRequirements[0]!,
        });
      },
      "POLICY_CONFLICT",
    ],
  ])("rejects duplicate %s requirements", (_label, mutate, expectedCode) => {
    const input = coverageInput();
    mutate(input);
    expect(validateM1AuthorityCoverage(input).errors.map((error) => error.code)).toContain(
      expectedCode,
    );
  });

  it("parses unknown input so raw casts cannot bypass invalid authorities", () => {
    const duplicateGrantInput = coverageInput();
    duplicateGrantInput.authorAccess.grants.push({
      ...duplicateGrantInput.authorAccess.grants[0]!,
      readLevel: "OPERATIONAL",
    });
    expect(
      validateM1AuthorityCoverage(duplicateGrantInput).errors.map((error) => error.code),
    ).toContain("POLICY_CONFLICT");

    const invalidPolicyInput = coverageInput();
    invalidPolicyInput.disclosurePolicies[0] = {
      ...invalidPolicyInput.disclosurePolicies[0]!,
      factId: " ",
    };
    expect(
      validateM1AuthorityCoverage(invalidPolicyInput).errors.map((error) => error.code),
    ).toContain("DISCLOSURE_COVERAGE_UNAVAILABLE");
  });

  it("rejects duplicate disclosure and knowledge authorities", () => {
    const duplicateDisclosure = coverageInput();
    duplicateDisclosure.disclosurePolicies.push({
      ...duplicateDisclosure.disclosurePolicies[0]!,
    });
    expect(validateM1AuthorityCoverage(duplicateDisclosure).errors).toContainEqual({
      code: "DISCLOSURE_COVERAGE_UNAVAILABLE",
      requirementKey: "disclosure:fact-1",
    });

    const duplicateKnowledge = coverageInput();
    duplicateKnowledge.characterKnowledge.push({
      ...duplicateKnowledge.characterKnowledge[0]!,
      authorityRevision: revision("knowledge-duplicate"),
    });
    expect(validateM1AuthorityCoverage(duplicateKnowledge).errors).toContainEqual({
      code: "AMBIGUOUS_KNOWLEDGE",
      requirementKey: "pov:character-1|fact-1|beat-1",
    });
  });

  it("reports duplicate or conflicting POV coverage as ambiguous", () => {
    const input = coverageInput();
    input.characterKnowledge.push({
      ...knowledge,
      state: "BELIEVES_FALSE",
      believedValue: "wrong",
      authorityRevision: revision("knowledge-2"),
    });
    expect(validateM1AuthorityCoverage(input).errors).toContainEqual({
      code: "AMBIGUOUS_KNOWLEDGE",
      requirementKey: "pov:character-1|fact-1|beat-1",
    });
  });

  it("does not infer disclosure state from POV or author access", () => {
    const input = coverageInput();
    input.readerDisclosureStates = [];
    expect(validateM1AuthorityCoverage(input).errors).toContainEqual({
      code: "DISCLOSURE_COVERAGE_UNAVAILABLE",
      requirementKey: "disclosure:fact-1",
    });
  });
});
