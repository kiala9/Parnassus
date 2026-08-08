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
  RULE_EXPR_MAX_DEPTH,
  RULE_EXPR_MAX_NODES,
  SurfacePolicySchema,
  UsageRequirementSchema,
  ValidationCoverageV0Schema,
  validateBeatContractCollectionV0,
  validateM1AuthorityCoverage,
  validateRuleExprV0,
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

  it("rejects array subclasses and custom array prototypes", () => {
    class JsonArraySubclass extends Array<unknown> {}
    expect(JsonValueSchema.safeParse(new JsonArraySubclass(1, 2)).success).toBe(
      false,
    );
    const customPrototypeArray: unknown[] = [1, 2];
    Object.setPrototypeOf(customPrototypeArray, { marker: true });
    expect(JsonValueSchema.safeParse(customPrototypeArray).success).toBe(false);
  });

  it("rejects accessor, hidden, symbol, and extra array fields without invoking getters", () => {
    let getterCalls = 0;
    const accessorArray: unknown[] = [];
    Object.defineProperty(accessorArray, "0", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "secret";
      },
    });
    expect(JsonValueSchema.safeParse(accessorArray).success).toBe(false);
    expect(getterCalls).toBe(0);

    const hiddenIndex: unknown[] = [];
    Object.defineProperty(hiddenIndex, "0", {
      enumerable: false,
      value: "hidden",
    });
    expect(JsonValueSchema.safeParse(hiddenIndex).success).toBe(false);
    expect(JsonValueSchema.safeParse(Object.assign([1], { extra: true })).success).toBe(
      false,
    );
    const symbolArray = [1] as unknown[] & { [key: symbol]: unknown };
    symbolArray[Symbol("extra")] = true;
    expect(JsonValueSchema.safeParse(symbolArray).success).toBe(false);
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

  it.each([
    ["NONE dependency", (value: Record<string, unknown>) => {
      value.dependency = { kind: "NONE" };
    }],
    ["empty BOUND", (value: Record<string, unknown>) => {
      value.dependency = { kind: "BOUND", codexUseIds: [] };
    }],
    ["empty proof", (value: Record<string, unknown>) => {
      value.proofCriteria = [];
    }],
    ["missing dependency", (value: Record<string, unknown>) => {
      delete value.dependency;
    }],
    ["missing intent", (value: Record<string, unknown>) => {
      delete value.intent;
    }],
    ["missing order", (value: Record<string, unknown>) => {
      delete value.orderAfter;
    }],
    ["missing proof", (value: Record<string, unknown>) => {
      delete value.proofCriteria;
    }],
  ])("maps %s to a typed standard incomplete-contract issue", (_label, mutate) => {
    const input = collection() as unknown as { beats: Record<string, unknown>[] };
    mutate(input.beats[0]!);
    const result = validateBeatContractCollectionV0(input);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.issues.length).toBeGreaterThan(0);
      expect(result.issues.every((issue) => issue.code === "INCOMPLETE_CONTEXT_CONTRACT"))
        .toBe(true);
      expect(result.issues.every((issue) => "code" in issue && "path" in issue)).toBe(
        true,
      );
    }
  });

  it("preserves standard unresolved and unsupported collection codes", () => {
    const unresolved = collection();
    unresolved.beats[0]!.dependency.codexUseIds = ["missing"];
    const unresolvedResult = validateBeatContractCollectionV0(unresolved);
    expect(unresolvedResult.valid).toBe(false);
    if (!unresolvedResult.valid) {
      expect(unresolvedResult.issues.map((issue) => issue.code)).toContain(
        "UNRESOLVED_REF",
      );
    }

    const unsupported = collection();
    unsupported.declaredExpectedStateDeltaIds.push("delta-1");
    const unsupportedResult = validateBeatContractCollectionV0(unsupported);
    expect(unsupportedResult.valid).toBe(false);
    if (!unsupportedResult.valid) {
      expect(unsupportedResult.issues.map((issue) => issue.code)).toContain(
        "UNSUPPORTED_CANON_CONSTRAINT",
      );
    }
  });

  it("validates a 12k linear beat graph without recursive overflow", () => {
    const input = collection();
    input.beats = Array.from({ length: 12_000 }, (_, index) =>
      beat({
        beatId: `beat-${index}`,
        orderAfter: index === 0 ? [] : [`beat-${index - 1}`],
        proofCriteria: [
          {
            criterionId: `criterion-${index}`,
            claimSchemaId: "claim.action",
            claimSchemaVersion: 0,
            expected: true,
          },
        ],
      }),
    );
    const result = validateBeatContractCollectionV0(input);
    expect(result.valid).toBe(true);
  }, 20_000);

  it("returns one precise cycle issue for a long cycle without marking dependents", () => {
    const input = collection();
    input.beats = Array.from({ length: 12_000 }, (_, index) =>
      beat({
        beatId: `beat-${index}`,
        orderAfter:
          index === 0 ? ["beat-11998"] : index === 11_999 ? ["beat-11998"] : [`beat-${index - 1}`],
        proofCriteria: [
          {
            criterionId: `criterion-${index}`,
            claimSchemaId: "claim.action",
            claimSchemaVersion: 0,
            expected: true,
          },
        ],
      }),
    );
    const result = validateBeatContractCollectionV0(input);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      const cycleIssues = result.issues.filter(
        (issue) => issue.message === "Beat order graph must be acyclic",
      );
      expect(cycleIssues).toEqual([
        {
          code: "INCOMPLETE_CONTEXT_CONTRACT",
          path: ["beats"],
          message: "Beat order graph must be acyclic",
        },
      ]);
    }
  }, 20_000);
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

  it("preserves explicit expected: undefined as accepted optional-field semantics", () => {
    expect(
      FactTestSchema.safeParse({
        subject: entitySubject,
        predicateSchemaId: "predicate-1",
        predicateSchemaVersion: 0,
        operator: "EXISTS",
        expected: undefined,
      }).success,
    ).toBe(true);
  });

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

  it("normalizes nested TEST exactly like direct FactTest parsing", () => {
    const rawTest = {
      subject: { kind: "ENTITY" as const, entityId: "  entity-1  " },
      predicateSchemaId: "  predicate-1  ",
      predicateSchemaVersion: 0,
      operator: "EQ" as const,
      expected: "value",
    };
    const direct = FactTestSchema.parse(rawTest);
    const nested = RuleExprSchema.parse({ kind: "TEST", test: rawTest });
    expect(nested).toEqual({ kind: "TEST", test: direct });
    if (nested.kind === "TEST") {
      expect(nested.test).not.toBe(rawTest);
      expect(nested.test.subject).not.toBe(rawTest.subject);
    }
  });

  it("rebuilds and normalizes every composite shape without changing order", () => {
    const rawTest = (id: string) => ({
      kind: "TEST" as const,
      test: {
        subject: { kind: "ENTITY" as const, entityId: `  entity-${id}  ` },
        predicateSchemaId: `  predicate-${id}  `,
        predicateSchemaVersion: 0,
        operator: "EXISTS" as const,
      },
    });
    const source = {
      kind: "IMPLIES" as const,
      if: {
        kind: "ALL" as const,
        items: [rawTest("a"), { kind: "NOT" as const, item: rawTest("b") }],
      },
      then: { kind: "ANY" as const, items: [rawTest("c"), rawTest("d")] },
    };
    const parsed = RuleExprSchema.parse(source);
    expect(parsed).toEqual({
      kind: "IMPLIES",
      if: {
        kind: "ALL",
        items: [
          {
            kind: "TEST",
            test: {
              subject: { kind: "ENTITY", entityId: "entity-a" },
              predicateSchemaId: "predicate-a",
              predicateSchemaVersion: 0,
              operator: "EXISTS",
            },
          },
          {
            kind: "NOT",
            item: {
              kind: "TEST",
              test: {
                subject: { kind: "ENTITY", entityId: "entity-b" },
                predicateSchemaId: "predicate-b",
                predicateSchemaVersion: 0,
                operator: "EXISTS",
              },
            },
          },
        ],
      },
      then: {
        kind: "ANY",
        items: [
          {
            kind: "TEST",
            test: {
              subject: { kind: "ENTITY", entityId: "entity-c" },
              predicateSchemaId: "predicate-c",
              predicateSchemaVersion: 0,
              operator: "EXISTS",
            },
          },
          {
            kind: "TEST",
            test: {
              subject: { kind: "ENTITY", entityId: "entity-d" },
              predicateSchemaId: "predicate-d",
              predicateSchemaVersion: 0,
              operator: "EXISTS",
            },
          },
        ],
      },
    });
  });

  it("returns a structural clone unaffected by later source mutation", () => {
    const source = {
      kind: "ALL" as const,
      items: [
        {
          kind: "NOT" as const,
          item: {
            kind: "TEST" as const,
            test: {
              subject: { kind: "ENTITY" as const, entityId: "  entity-1  " },
              predicateSchemaId: "  predicate-1  ",
              predicateSchemaVersion: 0,
              operator: "EXISTS" as const,
            },
          },
        },
      ],
    };
    const parsed = RuleExprSchema.parse(source);
    source.items.push({
      kind: "NOT",
      item: {
        kind: "TEST",
        test: {
          subject: { kind: "ENTITY", entityId: "entity-2" },
          predicateSchemaId: "predicate-2",
          predicateSchemaVersion: 0,
          operator: "EXISTS",
        },
      },
    });
    source.items[0]!.item.test.predicateSchemaId = "mutated";
    expect(parsed).toEqual({
      kind: "ALL",
      items: [
        {
          kind: "NOT",
          item: {
            kind: "TEST",
            test: {
              subject: { kind: "ENTITY", entityId: "entity-1" },
              predicateSchemaId: "predicate-1",
              predicateSchemaVersion: 0,
              operator: "EXISTS",
            },
          },
        },
      ],
    });
  });

  it("normalizes RuleExpr when parsing a RuleAtom", () => {
    const parsed = RuleAtomSchema.parse({
      ruleId: "rule-1",
      expression: {
        kind: "TEST",
        test: {
          subject: { kind: "ROLE", roleId: "  wielder  " },
          predicateSchemaId: "  ownership  ",
          predicateSchemaVersion: 0,
          operator: "EXISTS",
        },
      },
      sourceSpanId: "span-1",
      editorialRevision: 0,
      enforcement: "CONSTRAINT",
    });
    expect(parsed.expression).toEqual({
      kind: "TEST",
      test: {
        subject: { kind: "ROLE", roleId: "wielder" },
        predicateSchemaId: "ownership",
        predicateSchemaVersion: 0,
        operator: "EXISTS",
      },
    });
  });

  it("rejects cyclic and over-depth RuleExpr inputs without throwing", () => {
    const cyclic: { kind: "NOT"; item?: unknown } = { kind: "NOT" };
    cyclic.item = cyclic;
    expect(() => RuleExprSchema.safeParse(cyclic)).not.toThrow();
    expect(RuleExprSchema.safeParse(cyclic).success).toBe(false);
    expect(validateRuleExprV0(cyclic)).toEqual({
      valid: false,
      issues: [
        {
          code: "UNSUPPORTED_CANON_CONSTRAINT",
          path: [],
          message: `RuleExpr must be strict, acyclic, and within ${RULE_EXPR_MAX_DEPTH} depth/${RULE_EXPR_MAX_NODES} nodes`,
        },
      ],
    });

    let deep: unknown = {
      kind: "TEST",
      test: {
        subject: entitySubject,
        predicateSchemaId: "predicate-1",
        predicateSchemaVersion: 0,
        operator: "EXISTS",
      },
    };
    for (let index = 0; index < 3_000; index += 1) {
      deep = { kind: "NOT", item: deep };
    }
    expect(() => RuleExprSchema.safeParse(deep)).not.toThrow();
    expect(RuleExprSchema.safeParse(deep).success).toBe(false);
  });

  it("accepts the documented RuleExpr bounds and rejects the next depth/node", () => {
    const testNode = {
      kind: "TEST" as const,
      test: {
        subject: entitySubject,
        predicateSchemaId: "predicate-1",
        predicateSchemaVersion: 0,
        operator: "EXISTS" as const,
      },
    };
    let atDepthBound: unknown = testNode;
    for (let index = 1; index < RULE_EXPR_MAX_DEPTH; index += 1) {
      atDepthBound = { kind: "NOT", item: atDepthBound };
    }
    expect(RuleExprSchema.safeParse(atDepthBound).success).toBe(true);
    expect(
      RuleExprSchema.safeParse({ kind: "NOT", item: atDepthBound }).success,
    ).toBe(false);

    const atNodeBound = {
      kind: "ALL",
      items: Array.from({ length: RULE_EXPR_MAX_NODES - 1 }, () => testNode),
    };
    expect(RuleExprSchema.safeParse(atNodeBound).success).toBe(true);
    atNodeBound.items.push(testNode);
    expect(RuleExprSchema.safeParse(atNodeBound).success).toBe(false);
  }, 20_000);

  it("rejects accessor-backed RuleExpr fields without invoking getters", () => {
    let getterCalls = 0;
    const accessorRule: Record<string, unknown> = { kind: "NOT" };
    Object.defineProperty(accessorRule, "item", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return { kind: "ALL", items: [] };
      },
    });
    expect(RuleExprSchema.safeParse(accessorRule).success).toBe(false);
    expect(getterCalls).toBe(0);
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
      requirementKey: 'pov:["character-1","fact-1","beat-1"]',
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
      requirementKey: 'pov:["character-1","fact-1","beat-1"]',
    });
  });

  it("keeps delimiter-collision POV tuples independent", () => {
    const input = coverageInput();
    input.disclosureOperationFactIds = [];
    input.authorAccessRequirements = [];
    input.povRequirements = [
      { focalizerId: "a|b", factId: "c", beatId: "d" },
      { focalizerId: "a", factId: "b|c", beatId: "d" },
    ];
    input.characterKnowledge = [
      {
        focalizerId: "a|b",
        factId: "c",
        beatIds: ["d"],
        state: "KNOWS",
        authorityRevision: revision("knowledge-collision-1"),
      },
      {
        focalizerId: "a",
        factId: "b|c",
        beatIds: ["d"],
        state: "UNKNOWN",
        authorityRevision: revision("knowledge-collision-2"),
      },
    ];
    expect(validateM1AuthorityCoverage(input)).toEqual({ valid: true, errors: [] });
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
