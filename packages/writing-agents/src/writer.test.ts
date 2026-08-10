import { describe, expect, it } from "vitest";
import type { AgentContext, AgentRuntimeRequest, VerifiedReadyWriterContextV0 } from "@muses/writing-core";
import {
  ContractViolationError,
  EventBus,
  WriterContextMaterializerV0,
  frozenResolvedRouteTokenV0,
} from "@muses/writing-core";
import type { RouteSpec, WriterCodexContext } from "@muses/writing-contracts";
import type { ComposerOutput } from "./composer.js";
import type { PlannerOutput } from "./planner.js";
import { ScriptedRuntime } from "./test-runtime.js";
import { WriterAgent, type WriterInput } from "./writer.js";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 1,
    stage: "writing",
    route,
  };
  return { ctx, provider };
}

function buildPlannerOutput(): PlannerOutput {
  return {
    frontmatter: {
      chapter: 1,
      goal: "测试目标",
      isGoldenOpening: false,
      threadRefs: [],
      wordBudget: 3000,
    },
    body: "测试 memo",
    rawResponse: "raw planner",
  };
}

function buildComposerOutput(): ComposerOutput {
  return {
    contextPackage: {
      plan: buildPlannerOutput(),
      recentSummaries: [],
      relevantHooks: [],
      relevantCharacters: [],
      relevantRoles: [],
      relevantFacts: [],
    },
    ruleStack: {
      hard: [],
      soft: [],
      diagnostic: [],
      styleSpec: [],
    },
    styleAnchors: [],
    compiled: {
      longTerm: [],
      recent: [],
      query: [],
      ruleStack: {
        hard: [],
        soft: [],
        diagnostic: [],
        styleSpec: [],
        activeOverrides: [],
      },
      trace: {
        budgetTokens: 0,
        usedTokens: 0,
        includedCount: 0,
        dropped: [],
      },
    },
  };
}

function buildInput(overrides: Partial<WriterInput> = {}): WriterInput {
  return {
    context: buildComposerOutput(),
    memo: "按 memo 写正文",
    targetWords: 100,
    softMin: 20,
    ...overrides,
  };
}

function formalReady(): VerifiedReadyWriterContextV0 {
  const result = Object.freeze({
    status: "READY",
    executionContextId: "execution-1",
    agentContextId: "agent-context-1",
    bundleHash: "bundle-1",
    validationPlanHash: "plan-1",
  });
  const invocation = Object.freeze({
    executionContextId: "execution-1",
    agentContextId: "agent-context-1",
    bundleHash: "bundle-1",
    payload: {
      targetAgent: "WRITER",
      payload: {
        frozenToolCatalog: [],
        modelRoute: frozenResolvedRouteTokenV0({
          matched: true,
          provider: "mock",
          model: "mock-model",
          temperature: 0.5,
        }),
        bundlePayload: {
          chapterSpec: { objective: "FORMAL_ONLY_OBJECTIVE" },
          canonicalConstraints: ["FORMAL_ONLY_CONSTRAINT"],
        },
      },
    },
  });
  return Object.freeze({
    result,
    agentContextKey: Object.freeze({}),
    bundleEnvelope: Object.freeze({ bundleHash: "bundle-1" }),
    validationContext: Object.freeze({
      validationSubjectHash: "subject-1",
      payload: Object.freeze({
        lengthContract: Object.freeze({
          target: 100,
          minAcceptable: 85,
          metric: "CJK_CONTENT_CHARS",
          includePunctuation: false,
          countingPolicyVersion: "cjk-content-chars-v1",
        }),
      }),
    }),
    validationPlan: Object.freeze({ validationPlanHash: "plan-1", payload: { validationSubjectHash: "subject-1" } }),
    invocation,
  }) as unknown as VerifiedReadyWriterContextV0;
}

function isolatedVerifierCapability() {
  const store = Object.freeze({
    read: () => Object.freeze({ state: "ABSENT" as const }),
    compareAndSetAbsent: () => Object.freeze({ status: "APPLIED" as const }),
    listKeys: () => Object.freeze([]),
  });
  class IsolatedTestMaterializer extends WriterContextMaterializerV0 {
    override async verifyReadyWriterContext(candidate: VerifiedReadyWriterContextV0) {
      return candidate;
    }

    override async verifyReadyForWriterInvocation(candidate: VerifiedReadyWriterContextV0) {
      return candidate;
    }
  }
  return new IsolatedTestMaterializer({
    formalChainRootStore: store,
    formalChainStageStore: store,
    formalChainAuthorityStore: store,
    formalAuditIssueStore: store,
    formalReviserTaskStore: store,
  } as never).writerVerifierCapability();
}

function cannedResponse(opts: {
  title?: string;
  chapterText: string;
  includeEnd?: boolean;
}): string {
  return [
    "=== CHAPTER_TITLE ===",
    opts.title ?? "测试章",
    "",
    "=== CHAPTER_CONTENT ===",
    opts.chapterText,
    ...(opts.includeEnd ? ["", "=== CHAPTER_END ==="] : []),
  ].join("\n");
}

describe("WriterAgent — output completeness gate", () => {
  it("uses only the verified formal bundle and invokes the provider with no tools", async () => {
    const { ctx, provider } = buildHarness();
    let request: AgentRuntimeRequest | undefined;
    provider.whenAgent("你是一位专业的中文网文作家", (candidate) => {
      request = candidate;
      return cannedResponse({ chapterText: "字".repeat(100), includeEnd: true });
    });

    const agent = new WriterAgent(isolatedVerifierCapability());
    const output = await agent.invoke(buildInput({
      formalWriterContext: formalReady(),
      memo: "LEGACY_MEMO_MUST_NOT_APPEAR",
      context: {
        ...buildComposerOutput(),
        contextPackage: {
          ...buildComposerOutput().contextPackage,
          relevantFacts: [{ name: "LEGACY_FACT_MUST_NOT_APPEAR", content: "legacy" }],
        },
      },
    }), ctx);

    expect(output.emergencyContextReceipt).toBeUndefined();
    expect(request?.tools ?? []).toEqual([]);
    expect(request?.toolChoice ?? "none").toBe("none");
    const prompt = request?.messages.map((message) => message.content).join("\n") ?? "";
    expect(prompt).toContain("FORMAL_ONLY_OBJECTIVE");
    expect(prompt).toContain("FORMAL_ONLY_CONSTRAINT");
    expect(prompt).not.toContain("LEGACY_MEMO_MUST_NOT_APPEAR");
    expect(prompt).not.toContain("LEGACY_FACT_MUST_NOT_APPEAR");
    expect(prompt).not.toContain("READY_TO_WRITE");
  });

  it("rejects raw and shape-forged formal verifier capabilities before any provider call", async () => {
    for (const agent of [
      new WriterAgent(),
      new WriterAgent(Object.freeze({ kind: "runtime-owned-writer-verifier-v0" }) as never),
    ]) {
      const { ctx, provider } = buildHarness();
      let providerCalls = 0;
      provider.whenAgent("你是一位专业的中文网文作家", () => {
        providerCalls += 1;
        return cannedResponse({ chapterText: "字".repeat(100), includeEnd: true });
      });
      await expect(agent.invoke(buildInput({ formalWriterContext: formalReady() }), ctx))
        .rejects.toThrow("CONTEXT_HASH_MISMATCH");
      expect(providerCalls).toBe(0);
    }
  });

  it("uses the reverified formal length floor even when the caller supplies targetWords=1", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      cannedResponse({ chapterText: "字".repeat(84), includeEnd: true }),
    );
    const agent = new WriterAgent(isolatedVerifierCapability());
    await expect(agent.invoke(buildInput({ formalWriterContext: formalReady(), targetWords: 1, softMin: 1 }), ctx))
      .rejects.toBeInstanceOf(ContractViolationError);
  });

  it("rejects CHAPTER_CONTENT that reaches EOF without CHAPTER_END", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      cannedResponse({
        chapterText: "这是一段看起来完整但没有结束哨兵的正文内容，不能把 EOF 当作区块结束。",
      }),
    );

    const agent = new WriterAgent();
    await expect(agent.invoke(buildInput(), ctx)).rejects.toThrow(
      /WriterAgent.*missing CHAPTER_END/i,
    );
  });

  it("rejects an extra section tag between CHAPTER_CONTENT and CHAPTER_END", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      [
        "=== CHAPTER_TITLE ===",
        "测试章",
        "",
        "=== CHAPTER_CONTENT ===",
        "他推门进来，看见桌上的旧信。灯火压得很低，没人说话，只剩纸页边缘轻轻发颤。",
        "",
        "=== SUMMARY ===",
        "这是不该由 Writer 输出的摘要。",
        "",
        "=== CHAPTER_END ===",
      ].join("\n"),
    );

    const agent = new WriterAgent();
    await expect(agent.invoke(buildInput({ softMin: 10 }), ctx)).rejects.toThrow(
      /WriterAgent.*CHAPTER_END/i,
    );
  });

  it("rejects CHAPTER_END when the sentinel line has trailing text", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      [
        "=== CHAPTER_TITLE ===",
        "测试章",
        "",
        "=== CHAPTER_CONTENT ===",
        "他推门进来，看见桌上的旧信。灯火压得很低，没人说话，只剩纸页边缘轻轻发颤。",
        "",
        "=== CHAPTER_END === trailing",
      ].join("\n"),
    );

    const agent = new WriterAgent();
    await expect(agent.invoke(buildInput({ softMin: 10 }), ctx)).rejects.toThrow(
      /WriterAgent.*CHAPTER_END/i,
    );
  });

  it("rejects malformed CHAPTER_END inside content even when a later CHAPTER_END is valid", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      [
        "=== CHAPTER_TITLE ===",
        "测试章",
        "",
        "=== CHAPTER_CONTENT ===",
        "他推门进来，看见桌上的旧信。灯火压得很低，没人说话，只剩纸页边缘轻轻发颤。",
        "=== CHAPTER_END === trailing",
        "",
        "=== CHAPTER_END ===",
      ].join("\n"),
    );

    const agent = new WriterAgent();
    await expect(agent.invoke(buildInput({ softMin: 10 }), ctx)).rejects.toThrow(
      /WriterAgent.*CHAPTER_END/i,
    );
  });

  it("throws ContractViolationError with the parsed short draft below hardMin", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      cannedResponse({
        title: "标题",
        chapterText: "太短。",
        includeEnd: true,
      }),
    );

    const agent = new WriterAgent();
    let caught: unknown;
    try {
      // targetWords 100 → hardMin 50; 2 words is a truncated draft.
      await agent.invoke(buildInput(), ctx);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(ContractViolationError);
    if (!(caught instanceof ContractViolationError)) {
      throw new Error("expected ContractViolationError");
    }
    expect(caught.message).toMatch(/WriterAgent.*below hardMin/i);
    expect(caught.releasable).toBe(true);
    expect(caught.product).toMatchObject({
      chapterTitle: "标题",
      chapterText: "太短。",
    });
  });

  it("accepts a band draft (≥ hardMin but < softMin) without any corrective call", async () => {
    const { ctx, provider } = buildHarness();
    const calls: AgentRuntimeRequest[] = [];
    // targetWords 100 → hardMin 50, softMin 85. 75 words sits in the band:
    // short of softMin (the revise loop owns the gap now) but not truncated.
    const bandText = "夜".repeat(75);
    provider.whenAgent("你是一位专业的中文网文作家", (req) => {
      calls.push(req);
      return cannedResponse({ chapterText: bandText, includeEnd: true });
    });

    const agent = new WriterAgent();
    const out = await agent.invoke(buildInput({ targetWords: 100 }), ctx);

    expect(out.chapterText).toBe(bandText);
    expect(calls).toHaveLength(1); // zero self-repair rewrites
  });

  it("asks corrective replies to expand hardMin failures to the target word count", async () => {
    const { ctx, provider } = buildHarness();
    const calls: AgentRuntimeRequest[] = [];
    const repairedText = "足够长的正文".repeat(20); // 120 words ≥ hardMin 50
    const responses = [
      cannedResponse({
        title: "标题",
        chapterText: "太短。",
        includeEnd: true,
      }),
      cannedResponse({
        title: "标题",
        chapterText: repairedText,
        includeEnd: true,
      }),
    ];
    provider.whenAgent("你是一位专业的中文网文作家", (req) => {
      calls.push(req);
      return responses[Math.min(calls.length - 1, responses.length - 1)] ?? responses[0];
    });

    const agent = new WriterAgent();
    const out = await agent.invoke(
      buildInput({ targetWords: 100 }),
      ctx,
    );

    expect(out.chapterText).toBe(repairedText);
    expect(calls).toHaveLength(2);
    const corrective = calls[1]?.messages.at(-1)?.content;
    expect(corrective).toContain("扩写");
    expect(corrective).toContain("100");
    expect(corrective).toContain("0.50");
    expect(corrective).toContain("=== CHAPTER_TITLE ===");
    expect(corrective).toContain("=== CHAPTER_CONTENT ===");
  });

  it("accepts CHAPTER_CONTENT with CHAPTER_END at or above softMin and strips the sentinel", async () => {
    const { ctx, provider } = buildHarness();
    const chapterText = "他推门进来，看见桌上的旧信。灯火压得很低，没人说话，只剩纸页边缘轻轻发颤。";
    provider.whenAgent(
      "你是一位专业的中文网文作家",
      cannedResponse({
        chapterText,
        includeEnd: true,
      }),
    );

    const agent = new WriterAgent();
    // targetWords 30 → hardMin 21, softMin 25; the 32-word text clears both.
    const out = await agent.invoke(buildInput({ targetWords: 30 }), ctx);
    expect(out.chapterTitle).toBe("测试章");
    expect(out.chapterText).toBe(chapterText);
    expect(out.chapterText).not.toContain("CHAPTER_END");
  });
});

describe("writer renders established facts (PM-3)", () => {
  it("includes a 已确立事实 section with the fact excerpts", () => {
    const writer = new WriterAgent();
    const msg = (writer as unknown as { buildUserMessage(i: unknown): string }).buildUserMessage({
      targetWords: 3000,
      memo: "本章备忘",
      context: {
        contextPackage: {
          plan: { frontmatter: { chapter: 8, threadRefs: [] }, body: "" },
          recentSummaries: [],
          relevantHooks: [],
          relevantCharacters: [],
          relevantFacts: [
            {
              layer: "query",
              sourceKind: "fact",
              sourceId: "f1",
              reason: "live@ch8",
              excerpt: "林烬拥有黑钥匙",
              priority: 500,
              tokensEstimate: 6,
            },
          ],
        },
        ruleStack: { hard: [], soft: [], diagnostic: [], styleSpec: [] },
        styleAnchors: [],
        compiled: {
          longTerm: [],
          recent: [],
          query: [],
          ruleStack: { hard: [], soft: [], diagnostic: [], styleSpec: [], activeOverrides: [] },
          trace: { budgetTokens: 0, usedTokens: 0, includedCount: 0, dropped: [] },
        },
      } as never,
    });
    expect(msg).toContain("已确立事实");
    expect(msg).toContain("林烬拥有黑钥匙");
  });
});

describe("writer renders Bible role profiles", () => {
  it("places full role profile content before selected context even without state characters", () => {
    const writer = new WriterAgent();
    const roleContent = [
      "## 核心标签",
      "沉默、记仇、守诺",
      "## 当前现状",
      "十五岁，砍柴，铜牌第7天，正在旧矿路边缘试探赵伯。",
      "## 声音",
      "句子短，不解释委屈。",
    ].join("\n");
    const msg = (writer as unknown as { buildUserMessage(i: unknown): string }).buildUserMessage({
      targetWords: 3000,
      memo: "本章备忘",
      context: {
        ...buildComposerOutput(),
        contextPackage: {
          ...buildComposerOutput().contextPackage,
          relevantCharacters: [],
          relevantRoles: [{ name: "叶一", content: roleContent }],
        },
      } as never,
    });

    expect(msg).toContain("## 设定圣经·角色（严格遵循其人设、声音、当前处境）");
    expect(msg).toContain("### 叶一");
    expect(msg).toContain(roleContent);
    expect(msg.indexOf("## 设定圣经·角色")).toBeLessThan(msg.indexOf("## 已选上下文"));
    expect(msg).not.toContain("叶一 (protagonist)");
  });
});

describe("writer renders rule-stack hard/soft/diagnostic (P7-2 P0a)", () => {
  it("renders the hard/soft/diagnostic constraints the Composer produced", () => {
    const writer = new WriterAgent();
    const msg = (writer as unknown as { buildUserMessage(i: unknown): string }).buildUserMessage({
      targetWords: 3000,
      memo: "本章备忘",
      context: {
        ...buildComposerOutput(),
        ruleStack: {
          hard: ["禁止揭露黑钥匙来源（保密令）"],
          soft: ["段落 3-5 行手机阅读节奏"],
          diagnostic: ["去 AI 味：转折标记词全章 ≤ 每 3000 字 1 次"],
          styleSpec: [],
        },
      } as never,
    });
    expect(msg).toContain("## 硬约束（不可违反）");
    expect(msg).toContain("禁止揭露黑钥匙来源（保密令）");
    expect(msg).toContain("段落 3-5 行手机阅读节奏");
    expect(msg).toContain("去 AI 味：转折标记词全章 ≤ 每 3000 字 1 次");
    expect(msg.indexOf("## 硬约束（不可违反）")).toBeLessThan(msg.indexOf("## 已选上下文"));
  });

  it("ignores malformed non-array hard/soft/diagnostic rule-stack fields", () => {
    const writer = new WriterAgent();
    expect(() => {
      (writer as unknown as { buildUserMessage(i: unknown): string }).buildUserMessage({
        targetWords: 3000,
        memo: "本章备忘",
        context: {
          ...buildComposerOutput(),
          ruleStack: {
            hard: "禁止揭露黑钥匙来源（保密令）",
            soft: { length: 1 },
            diagnostic: true,
            styleSpec: [],
          },
        } as never,
      });
    }).not.toThrow();
  });
});

describe("writer renders the unique P9 Codex package", () => {
  it("puts every selected character depth field into the actual Writer request", () => {
    const writer = new WriterAgent();
    const writerCodexContext = {
      hardRules: ["CANONICAL_HARD_RULE"],
      selectedCharacters: [
        {
          id: "codex:character:shen",
          name: "CANON_NAME",
          role: "protagonist",
          motivation: {
            surface: "MOTIVATION_SURFACE",
            hidden: "MOTIVATION_HIDDEN",
          },
          voice: {
            catchphrases: ["VOICE_CATCHPHRASE"],
            dialectHints: ["VOICE_DIALECT"],
            forbiddenWords: ["VOICE_FORBIDDEN"],
            sentenceLength: "short",
            formalityLevel: 3,
          },
          weaknesses: ["CHAR_WEAKNESS"],
          blindSpots: ["CHAR_BLIND_SPOT"],
          quirkAllowlist: ["CHAR_QUIRK"],
          signatureTics: ["CHAR_TIC"],
          growthCurrentStage: "GROWTH_CURRENT",
          growthArc: {
            initialFlaw: "GROWTH_FLAW",
            currentStage: "GROWTH_ARC_STAGE",
            milestoneChapters: [3, 9],
          },
          behavioralConstraints: ["BEHAVIOR_CONSTRAINT"],
          excerpt: "SAFE_STATE_EXCERPT",
        },
      ],
      cheats: [
        {
          id: "codex:cheat:eye",
          name: "CHEAT_NAME",
          definition: {
            cheatType: "innate",
            maxLevel: 3,
            currentLevel: 2,
            progress: "CHEAT_PROGRESS",
            abilities: ["CHEAT_ABILITY"],
            usageConstraints: ["CHEAT_USAGE"],
            sideEffects: ["CHEAT_DEFINITION_SIDE_EFFECT"],
          },
          constraints: ["CHEAT_CONSTRAINT"],
          sideEffects: ["CHEAT_SIDE_EFFECT"],
        },
      ],
      glossary: [
        {
          id: "codex:glossary:qi",
          name: "GLOSSARY_NAME",
          fields: { GLOSSARY_TERM: "GLOSSARY_DEFINITION" },
        },
      ],
      trace: {
        budgetTokens: 2000,
        usedTokens: 100,
        included: [],
        dropped: [],
      },
    } satisfies WriterCodexContext;
    const legacy = buildComposerOutput();
    const msg = (
      writer as unknown as { buildUserMessage(input: WriterInput): string }
    ).buildUserMessage({
      targetWords: 3000,
      memo: "本章备忘",
      context: {
        ...legacy,
        writerCodexContext,
        contextPackage: {
          ...legacy.contextPackage,
          relevantRoles: [{ name: "LEGACY_ROLE_SHOULD_BE_HIDDEN", content: "旧档案" }],
          relevantCharacters: [
            {
              id: "legacy-character",
              name: "UNACCEPTED_CHARACTER_SHOULD_BE_HIDDEN",
              role: "ally",
              tags: [],
              aliases: [],
              knownInfo: [],
              unknownInfo: [],
            },
          ],
        },
        ruleStack: {
          ...legacy.ruleStack,
          hard: ["GENERIC_NON_CODEX_RULE", "[设定·旧链] LEGACY_RULE_SHOULD_BE_HIDDEN"],
        },
      },
    });

    for (const marker of [
      "CANONICAL_HARD_RULE",
      "CANON_NAME",
      "MOTIVATION_SURFACE",
      "MOTIVATION_HIDDEN",
      "VOICE_CATCHPHRASE",
      "VOICE_DIALECT",
      "VOICE_FORBIDDEN",
      "short",
      "3",
      "CHAR_WEAKNESS",
      "CHAR_BLIND_SPOT",
      "CHAR_QUIRK",
      "CHAR_TIC",
      "GROWTH_CURRENT",
      "GROWTH_FLAW",
      "BEHAVIOR_CONSTRAINT",
      "SAFE_STATE_EXCERPT",
      "CHEAT_NAME",
      "CHEAT_ABILITY",
      "CHEAT_PROGRESS",
      "等级 2/3",
      "CHEAT_CONSTRAINT",
      "CHEAT_SIDE_EFFECT",
      "GLOSSARY_NAME",
      "GLOSSARY_TERM",
      "GLOSSARY_DEFINITION",
      "GENERIC_NON_CODEX_RULE",
    ]) {
      expect(msg).toContain(marker);
    }
    expect(msg).not.toContain("LEGACY_ROLE_SHOULD_BE_HIDDEN");
    expect(msg).not.toContain("UNACCEPTED_CHARACTER_SHOULD_BE_HIDDEN");
    expect(msg).not.toContain("LEGACY_RULE_SHOULD_BE_HIDDEN");
  });

  it("uses the pre-P9 checkpoint fields once when writerCodexContext is absent", () => {
    const writer = new WriterAgent();
    const legacy = buildComposerOutput();
    const msg = (
      writer as unknown as { buildUserMessage(input: WriterInput): string }
    ).buildUserMessage({
      targetWords: 3000,
      memo: "旧 checkpoint",
      context: {
        ...legacy,
        contextPackage: {
          ...legacy.contextPackage,
          relevantRoles: [{ name: "LEGACY_ROLE_ONCE", content: "LEGACY_PROFILE_ONCE" }],
          relevantCharacters: [
            {
              id: "legacy-character",
              name: "LEGACY_CHARACTER_ONCE",
              role: "ally",
              tags: [],
              aliases: [],
              knownInfo: [],
              unknownInfo: [],
              currentState: "LEGACY_STATE_ONCE",
            },
          ],
        },
        ruleStack: {
          ...legacy.ruleStack,
          hard: ["[设定·旧链] LEGACY_RULE_ONCE"],
        },
      },
    });

    for (const marker of [
      "LEGACY_ROLE_ONCE",
      "LEGACY_PROFILE_ONCE",
      "LEGACY_CHARACTER_ONCE",
      "LEGACY_STATE_ONCE",
      "LEGACY_RULE_ONCE",
    ]) {
      expect(msg.match(new RegExp(marker, "g"))).toHaveLength(1);
    }
  });
});
