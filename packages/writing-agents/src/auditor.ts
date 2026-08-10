/**
 * AuditorAgent — orchestrator that fans out to 5 specialist sub-modules
 * (Subproject F).
 *
 * The legacy implementation made a single LLM call covering 37
 * audit dimensions. That violated the same "one agent, one objective"
 * principle that motivated splitting Extractor/Reconciler. The orchestrator
 * now selects 1-5 modules based on the requested `profile`, dispatches
 * them in parallel, and merges their reports into one final AuditReport.
 *
 * Modules (by data dependency):
 *   - prose-surface     → text only
 *   - memo-compliance   → text + memo
 *   - continuity        → text + memo + truth
 *   - structural        → text + chapter position + style baseline
 *
 * The orchestrator itself does NO LLM call. The Auditor still registers
 * under `name: "auditor"` so existing AgentRegistry wiring + tests keep
 * working; the 5 module names exist as AgentNameSchema variants for
 * loadPrompt purposes only.
 *
 * Auditor never patches or applies — it only reports.
 */

import {
  AUDIT_MODULE_TO_CATEGORY,
  AuditIssueSchema,
  OpeningContractAssessmentSchema,
  FormalAuditProviderDecisionV0Schema,
  openingPromiseStatusAtLeast,
  type AgentName,
  type AuditIssue,
  type AuditModule,
  type AuditReport,
  type ChapterTag,
  type Hook,
  type OpeningContractAssessment,
  type OpeningContractTask,
  type RuntimeState,
  type FormalAuditProviderDecisionV0,
} from "@muses/writing-contracts";
import {
  computeAnchor,
  effectiveSecrets,
  effectiveTasteRules,
  genId,
  nowIso,
  renderSecretsForAuditor,
  renderTasteForAuditor,
  canonicalJsonStringify,
  resolvedRouteFromFrozenTokenV0,
  verifyRuntimeOwnedAuditorContextV0,
  type FormalAuditorInvocationHandleV0,
  type RuntimeOwnedAuditorVerifierCapabilityV0,
} from "@muses/writing-core";
import {
  isCodexRevealed,
  renderCodexBookRules,
  renderCodexConstraintsForPlanner,
  renderCodexVoiceForAuditor,
  type AgentContext,
  type AgentHandler,
  resolveChars,
  resolveHooks,
  type NarrativeReadModel,
} from "@muses/writing-core";
import { extractJsonObject } from "./base.js";
import { loadPrompt, type LoadedPrompt } from "@muses/writing-prompts";
import type { CodexEntry } from "@muses/writing-contracts";

// ---------------------------------------------------------------------------
// Public input / profile types
// ---------------------------------------------------------------------------

export interface AuditorInput {
  /** Runtime-issued formal handle; when present every legacy field is ignored. */
  readonly formalAuditorContext?: FormalAuditorInvocationHandleV0;
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly chapterText: string;
  readonly memo: string;
  readonly currentTruth: RuntimeState;
  /**
   * Optional. Controls which sub-modules run. Defaults to "full".
   */
  readonly profile?: AuditProfile;
  /**
   * Legacy display/debug context only. It never changes module selection,
   * validation, pass/fail, candidate state, or acceptance.
   */
  readonly chapterTag?: ChapterTag;
  /**
   * Optional. When supplied, the structural module receives a baseline
   * descriptor it can compare against. Shape is intentionally narrow —
   * full StyleBaselineStore is wired only in production.
   */
  readonly styleBaseline?: StyleBaselineSnapshot;
  /**
   * Audit Token Economy v1: explicit module subset (re-audit scoping).
   * When present and non-empty it wins over `profile`; a scoped re-audit
   * re-runs only what the revision touched. First audits never pass this field.
   */
  readonly modules?: ReadonlyArray<AuditModule>;
  readonly codex?: readonly CodexEntry[];
  readonly readModel?: NarrativeReadModel;
  /** Architect-owned opening promises that this chapter may advance or owes. */
  readonly openingContractTasks?: readonly OpeningContractTask[];
}

export interface FormalAuditorAgentOutputV0 {
  readonly formalIssueDecision: FormalAuditProviderDecisionV0;
  readonly rawResponse: string;
}

/** Narrow descriptor handed to the structural module. */
export interface StyleBaselineSnapshot {
  readonly frozen: boolean;
  readonly paragraphLengthAvg?: number;
  readonly dialogueRatio?: number;
  readonly conjunctionDensityPer1000?: number;
}

export type AuditProfile =
  | "prose-only"
  | "memo-compliance"
  | "continuity"
  | "structural"
  | "full"
  | "quick";

/**
 * P6-3a: stamp a line anchor onto every issue by locating its `evidence`
 * quote in the chapter prose. Pure; called once after merge so live + replay
 * + 3b all share one anchor.
 */
export function stampAnchors(
  issues: readonly AuditIssue[],
  chapterText: string,
): AuditIssue[] {
  return issues.map((issue) => ({
    ...issue,
    anchor: computeAnchor(issue.evidence, chapterText),
  }));
}

function openingContractIssueId(promiseId: string): string {
  const slug = promiseId.replace(/[^a-zA-Z0-9_-]+/g, "-");
  return `opening-contract-${slug || "promise"}`;
}

// ---------------------------------------------------------------------------
// Module runner table
// ---------------------------------------------------------------------------

interface AuditModuleRunner {
  readonly module: AuditModule;
  readonly agentName: AgentName;
  readonly promptFileName: string;
  readonly promptVersion: string;
  /**
   * Audit Token Economy v1: the shared bundle carries the union of all
   * modules' shared needs (memo + truth + chapter text, byte-identical
   * across the 5 calls), so per-module needsMemo/needsTruth flags are
   * gone. Only the structural module still gets a module-specific data
   * block in its tail.
   */
  readonly needsStyleBaseline: boolean;
}

export const AUDIT_MODULE_RUNNERS: ReadonlyArray<AuditModuleRunner> = [
  {
    module: "prose-surface",
    agentName: "auditor-prose-surface",
    promptFileName: "audit-prose-surface",
    promptVersion: "0.2.1",
    needsStyleBaseline: false,
  },
  {
    module: "memo-compliance",
    agentName: "auditor-memo-compliance",
    promptFileName: "audit-memo-compliance",
    promptVersion: "0.2.0",
    needsStyleBaseline: false,
  },
  {
    module: "continuity",
    agentName: "auditor-continuity",
    promptFileName: "audit-continuity",
    promptVersion: "0.2.1",
    needsStyleBaseline: false,
  },
  {
    module: "structural",
    agentName: "auditor-structural",
    promptFileName: "audit-structural",
    promptVersion: "0.2.0",
    needsStyleBaseline: true,
  },
  {
    module: "fair-play",
    agentName: "auditor-fair-play",
    promptFileName: "audit-fair-play",
    promptVersion: "0.2.0",
    needsStyleBaseline: false,
  },
];

/** Unified framework system prompt (Audit Token Economy v1, spec §4.1). */
const FRAMEWORK_PROMPT_FILE = "audit-framework";
const FRAMEWORK_PROMPT_VERSION = "0.1.1";

const RUNNER_BY_MODULE: ReadonlyMap<AuditModule, AuditModuleRunner> = new Map(
  AUDIT_MODULE_RUNNERS.map((r) => [r.module, r] as const),
);

// ---------------------------------------------------------------------------
// Profile → module list
// ---------------------------------------------------------------------------

/**
 * Map a user-requested profile to the concrete module list. The explicit
 * profile is the sole selector; legacy chapter tags are display-only.
 *
 * Returns:
 *   - `modules`     — the modules to run
 *   - `effectiveProfile` — the selected explicit profile
 *   - `autoUpgradedFrom` — retained for report compatibility; always undefined
 */
export function profileToModules(
  profile: AuditProfile,
): {
  readonly modules: ReadonlyArray<AuditModule>;
  readonly effectiveProfile: AuditProfile;
  readonly autoUpgradedFrom: AuditProfile | undefined;
} {
  const fullModules: ReadonlyArray<AuditModule> = [
    "prose-surface",
    "memo-compliance",
    "continuity",
    "structural",
    "fair-play",
  ];
  let modules: ReadonlyArray<AuditModule>;
  switch (profile) {
    case "prose-only":
      modules = ["prose-surface"];
      break;
    case "memo-compliance":
      modules = ["prose-surface", "memo-compliance"];
      break;
    case "continuity":
      modules = ["prose-surface", "memo-compliance", "continuity"];
      break;
    case "structural":
      modules = ["structural"];
      break;
    case "quick":
      modules = ["prose-surface", "structural"];
      break;
    case "full":
      modules = fullModules;
      break;
  }
  return { modules, effectiveProfile: profile, autoUpgradedFrom: undefined };
}

// ---------------------------------------------------------------------------
// Orchestrator agent
// ---------------------------------------------------------------------------

export class AuditorAgent implements AgentHandler<AuditorInput, AuditReport | FormalAuditorAgentOutputV0> {
  readonly name: AgentName = "auditor";
  private readonly formalVerifierCapability: RuntimeOwnedAuditorVerifierCapabilityV0 | undefined;

  constructor(options?: RuntimeOwnedAuditorVerifierCapabilityV0 | Record<string, never>) {
    this.formalVerifierCapability = options !== undefined && "kind" in options
      ? options as RuntimeOwnedAuditorVerifierCapabilityV0
      : undefined;
  }

  /**
   * Cache of loaded module prompts. Loaded lazily on first invoke. Keyed
   * by module name; safe to share across invocations.
   */
  private readonly promptCache: Map<AuditModule, LoadedPrompt> = new Map();

  /** Unified framework system prompt, loaded lazily and shared by all modules. */
  private frameworkPrompt: LoadedPrompt | undefined = undefined;

  async invoke(input: AuditorInput, ctx: AgentContext): Promise<AuditReport | FormalAuditorAgentOutputV0> {
    if (input.formalAuditorContext !== undefined) {
      return this.invokeFormal(input.formalAuditorContext, ctx);
    }
    const profile = input.profile ?? "full";
    const basePlan = input.modules !== undefined && input.modules.length > 0
      ? {
          modules: input.modules,
          effectiveProfile: profile,
          autoUpgradedFrom: undefined,
        }
      : profileToModules(profile);
    // A scoped re-audit cannot accidentally drop the contract verifier.
    // Contract progress is authoritative only when memo-compliance has looked
    // at the revised prose, never from deterministic span disappearance.
    const planned = input.openingContractTasks?.length
      && !basePlan.modules.includes("memo-compliance")
      ? {
          ...basePlan,
          modules: [...basePlan.modules, "memo-compliance" as const],
        }
      : basePlan;

    // Audit Token Economy v1 (spec §4.1): the shared bundle is built ONCE
    // and passed to every module verbatim — constructing it per-module
    // risks accidental byte divergence, which would defeat prefix caching.
    const sharedBundle = buildSharedBundle(input);

    // Spec §4.2 staggered dispatch ("1 then 4"): the first module runs alone
    // (cache write), then the rest fire in parallel (cache reads). Costs
    // one module-call of wall time; skipped for ≤2-module subsets (nothing
    // to amortize) and when pricing is unknown (mock/local providers).
    // Anthropic-only: the 2026-06-12 regression run proved auto-cache
    // providers (DeepSeek) build entries asynchronously — modules 2-5 missed
    // the bundle module 1 had just written (cacheRead = cross-chapter header
    // only) — so staggering there pays latency for nothing. Anthropic's
    // explicit breakpoints (cacheBoundaryMessageIndex) are hittable as soon
    // as the first call completes.
    const pricing = ctx.runtime.cachePricing?.(ctx.route);
    const stagger =
      planned.modules.length >= 3
      && pricing !== undefined
      && pricing.api === 'anthropic-messages'
      && pricing.cacheRead > 0
      && pricing.cacheRead < pricing.input;

    // Modules don't share state. Each call goes through the same runtime so
    // token accounting + verbose logging fire as usual.
    let partials: ModulePartial[];
    if (stagger) {
      const [first, ...rest] = planned.modules;
      const firstPartial = await this.runModule(first!, input, ctx, sharedBundle);
      const restPartials = await Promise.all(
        rest.map((m) => this.runModule(m, input, ctx, sharedBundle)),
      );
      partials = [firstPartial, ...restPartials];
    } else {
      partials = await Promise.all(
        planned.modules.map((m) => this.runModule(m, input, ctx, sharedBundle)),
      );
    }

    return this.mergeReports(partials, {
      chapterNumber: input.chapterNumber,
      chapterText: input.chapterText,
      effectiveProfile: planned.effectiveProfile,
      autoUpgradedFrom: planned.autoUpgradedFrom,
      modulesRun: planned.modules,
      openingContractTasks: input.openingContractTasks ?? [],
      ctx,
    });
  }

  private async invokeFormal(
    candidate: FormalAuditorInvocationHandleV0,
    ctx: AgentContext,
  ): Promise<FormalAuditorAgentOutputV0> {
    if (ctx.toolHost !== undefined) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal Auditor cannot receive a tool host");
    }
    if (this.formalVerifierCapability === undefined) {
      throw new Error("CONTEXT_HASH_MISMATCH: formal Auditor is not bound to a runtime-owned verifier");
    }
    const verified = await verifyRuntimeOwnedAuditorContextV0(this.formalVerifierCapability, candidate);
    const invocation = verified.invocation;
    const frozenRoute = resolvedRouteFromFrozenTokenV0(invocation.payload.payload.modelRoute);
    if (
      invocation.payload.targetAgent !== "AUDITOR" ||
      invocation.payload.payload.frozenToolCatalog.length !== 0 ||
      invocation.bundleHash !== verified.bundleEnvelope.bundleHash ||
      invocation.agentContextId !== verified.bundleEnvelope.agentContextId ||
      invocation.executionContextId !== candidate.root.executionContextId ||
      canonicalJsonStringify(ctx.route as unknown as import("@muses/writing-core").JsonValue) !==
        canonicalJsonStringify(frozenRoute as unknown as import("@muses/writing-core").JsonValue)
    ) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal Auditor invocation route/authority mismatch");
    }
    const result = await ctx.runtime.execute({
      agent: "auditor",
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        {
          role: "system",
          content: "你是冻结上下文审计器。只输出一个严格 JSON 对象，形状必须完全匹配 formal-audit-provider-decision-v0；只能给出已注册问题 ID/种类和正文 UTF-8 字节范围，不得输出审计说明、原始秘密、哈希、authority、修订任务、模板或提示词，不得检索、调用工具或输出额外文本。",
        },
        {
          role: "user",
          content: canonicalJsonStringify(invocation.payload.payload.bundlePayload as unknown as import("@muses/writing-core").JsonValue),
        },
      ],
      route: frozenRoute,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    let raw: unknown;
    try {
      raw = JSON.parse(result.content) as unknown;
    } catch {
      throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Auditor response is not one strict JSON object");
    }
    if (typeof raw === "object" && raw !== null && Array.isArray((raw as { readonly issues?: unknown }).issues)) {
      for (const issue of (raw as { readonly issues: readonly unknown[] }).issues) {
        if (typeof issue !== "object" || issue === null) continue;
        const unknownIssueFields = Object.keys(issue).filter(
          (key) => key !== "id" && key !== "kind" && key !== "evidence",
        );
        if (unknownIssueFields.length > 0) {
          throw Object.assign(
            new Error("PROJECTION_PERIMETER_VIOLATION: formal Auditor issue contains raw or authority-bearing fields"),
            { code: "PROJECTION_PERIMETER_VIOLATION" as const },
          );
        }
      }
    }
    const parsed = FormalAuditProviderDecisionV0Schema.safeParse(raw);
    if (
      !parsed.success ||
      canonicalJsonStringify(parsed.data as unknown as import("@muses/writing-core").JsonValue) !==
        canonicalJsonStringify(raw as import("@muses/writing-core").JsonValue)
    ) {
      throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Auditor response requires exact no-repair parsing");
    }
    return Object.freeze({ formalIssueDecision: parsed.data, rawResponse: result.content });
  }

  /**
   * Run one sub-module against the supplied input. Loads its prompt, builds
   * a user message tailored to the module's data needs, calls the LLM,
   * parses out the partial AuditReport, and pre-stamps `module` on every
   * issue produced.
   */
  private async runModule(
    module: AuditModule,
    input: AuditorInput,
    ctx: AgentContext,
    sharedBundle: string,
  ): Promise<ModulePartial> {
    const runner = RUNNER_BY_MODULE.get(module);
    if (!runner) {
      throw new Error(
        `AuditorAgent.runModule: no runner registered for module "${module}"`,
      );
    }

    const framework = this.loadFrameworkPrompt();
    const modulePrompt = this.loadModulePrompt(runner);
    // Subproject J: each module is its own runtime session, so each
    // call to ctx.runtime.execute() gets a fresh sessionId. The 4
    // concurrent modules thus produce 4 distinct childSessionId values
    // in the llm.call events — the cost UI can group them by module.
    //
    // Audit Token Economy v1 (spec §4.1): message shape is
    //   [identical system] + [identical shared bundle] + [module tail]
    // so the cross-call shared prefix covers system + bundle; only the
    // tail differs per module.
    const result = await ctx.runtime.execute({
      agent: runner.agentName,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        { role: 'system', content: framework.systemPrompt },
        { role: 'user', content: sharedBundle },
        { role: 'user', content: buildModuleTail(runner, input, modulePrompt) },
      ],
      route: ctx.route,
      // Spec §4.2: explicit Anthropic breakpoint after the shared bundle
      // (= non-system message 0); other providers ignore the field.
      cacheBoundaryMessageIndex: 0,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    return parseModuleResponse(module, result.content);
  }

  private loadFrameworkPrompt(): LoadedPrompt {
    if (this.frameworkPrompt) return this.frameworkPrompt;
    this.frameworkPrompt = loadPrompt(
      {
        agent: "auditor",
        version: FRAMEWORK_PROMPT_VERSION,
        language: "zh",
        domain: "webnovel",
      },
      { fileName: FRAMEWORK_PROMPT_FILE },
    );
    return this.frameworkPrompt;
  }

  private loadModulePrompt(runner: AuditModuleRunner): LoadedPrompt {
    const cached = this.promptCache.get(runner.module);
    if (cached) return cached;
    const loaded = loadPrompt(
      {
        agent: runner.agentName,
        version: runner.promptVersion,
        language: "zh",
        domain: "webnovel",
      },
      { fileName: runner.promptFileName },
    );
    this.promptCache.set(runner.module, loaded);
    return loaded;
  }

  /**
   * Concatenate every module's issues into a single AuditReport, aggregate
   * scores, and stash module-level diagnostics in `summary`. Severity rules:
   *   - passed === true iff NO module reported a block-severity issue
   *   - overallScore = mean of per-module scores (rounded). If a module
   *     returned no score, it doesn't drag the mean down (skipped from
   *     denominator).
   */
  private mergeReports(
    partials: ReadonlyArray<ModulePartial>,
    meta: {
      readonly chapterNumber: number;
      readonly chapterText: string;
      readonly effectiveProfile: AuditProfile;
      readonly autoUpgradedFrom: AuditProfile | undefined;
      readonly modulesRun: ReadonlyArray<AuditModule>;
      readonly openingContractTasks: readonly OpeningContractTask[];
      readonly ctx: AgentContext;
    },
  ): AuditReport {
    const allIssues: AuditIssue[] = [];
    for (const p of partials) {
      for (const i of p.issues) allIssues.push(i);
    }
    const rawAssessments = partials.flatMap(
      (partial) => partial.openingContractAssessments,
    );
    const assessmentByPromise = new Map(
      rawAssessments.map((assessment) => [assessment.promiseId, assessment] as const),
    );
    const openingContractAssessments: OpeningContractAssessment[] =
      meta.openingContractTasks.map((task) => {
        const assessment = assessmentByPromise.get(task.promiseId);
        const status =
          assessment
          && openingPromiseStatusAtLeast(assessment.status, task.currentStatus)
            ? assessment.status
            : task.currentStatus;
        return {
          promiseId: task.promiseId,
          status,
          ...(assessment?.evidence ? { evidence: assessment.evidence } : {}),
          ...(assessment?.rationale ? { rationale: assessment.rationale } : {}),
        };
      });
    const effectiveAssessmentByPromise = new Map(
      openingContractAssessments.map(
        (assessment) => [assessment.promiseId, assessment] as const,
      ),
    );
    for (const task of meta.openingContractTasks) {
      if (!task.due && !task.overdue) continue;
      const assessment = effectiveAssessmentByPromise.get(task.promiseId);
      const status = assessment?.status ?? task.currentStatus;
      if (openingPromiseStatusAtLeast(status, task.targetStatus)) continue;
      allIssues.push({
        id: openingContractIssueId(task.promiseId),
        severity: "block",
        dimension: "简介契约",
        description:
          `Architect 开篇契约 ${task.promiseId} ${
            task.overdue ? `已逾期（原定第 ${task.dueByChapter} 章）` : "本章到期"
          }：当前仅达到 ${status}，要求 ${task.targetStatus}。${task.claim}`,
        suggestion:
          `回修本章正文并提供可定位事件证据：${task.proofCriteria.join("；")}。`
          + `不得在章节阶段改期或删除契约；若契约本身有误，返回 Architect revision 修改。`,
        ...(assessment?.evidence ? { evidence: assessment.evidence } : {}),
        module: "memo-compliance",
        majorCategory: "memo_compliance",
        // Contract misses are structural promises. Reviser still performs the
        // repair, while full_audit prevents a zero-LLM targeted “核销”.
        repairLevel: "replan_required",
      });
    }
    const issues = stampAnchors(allIssues, meta.chapterText);
    const blocking = issues.some((i) => i.severity === "block");
    const passed = !blocking;

    const scored = partials.filter((p) => p.overallScore !== undefined);
    const overallScore = scored.length > 0
      ? Math.round(
          scored.reduce((sum, p) => sum + (p.overallScore ?? 0), 0)
            / scored.length,
        )
      : undefined;

    const moduleSummaries = partials
      .map((p) =>
        `[${p.module}] ${p.issues.length} issue(s)${
          p.overallScore !== undefined ? `, score=${p.overallScore}` : ""
        }${p.summary ? ` — ${p.summary}` : ""}`,
      )
      .join("\n");

    const upgradeLine = meta.autoUpgradedFrom
      ? `\n(profile auto-upgraded "${meta.autoUpgradedFrom}" → "full")`
      : "";
    const summary = `modules run: ${meta.modulesRun.join(", ")} (profile: ${meta.effectiveProfile})${upgradeLine}\n${moduleSummaries}`;

    return {
      reportId: genId("rep"),
      generatedAt: nowIso(),
      chapter: meta.chapterNumber,
      passed,
      issues,
      summary,
      generatedBy: {
        agent: { name: this.name, version: "0.1.0" },
        // The umbrella PromptRef points at the orchestrator's notional
        // version. Each module's individual prompt provenance is logged
        // via the per-call llm.call events (one per module).
        promptRef: {
          agent: this.name,
          version: "0.1.0",
          language: "zh",
          domain: "webnovel",
        },
        model: meta.ctx.route.model,
        provider: meta.ctx.route.provider,
      },
      ...(overallScore !== undefined ? { overallScore } : {}),
      ...(openingContractAssessments.length > 0
        ? { openingContractAssessments }
        : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// Module response parsing
// ---------------------------------------------------------------------------

interface ModulePartial {
  readonly module: AuditModule;
  readonly issues: ReadonlyArray<AuditIssue>;
  readonly overallScore: number | undefined;
  readonly summary: string;
  readonly openingContractAssessments: readonly OpeningContractAssessment[];
}

function parseModuleResponse(
  module: AuditModule,
  raw: string,
): ModulePartial {
  const parsed = extractJsonObject(raw) as {
    passed?: unknown;
    overall_score?: unknown;
    issues?: unknown;
    summary?: unknown;
    opening_contract_assessments?: unknown;
  };
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(
      `AuditorAgent: module "${module}" response is not a JSON object`,
    );
  }
  const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];
  const issues: AuditIssue[] = [];
  for (const item of rawIssues) {
    const result = AuditIssueSchema.safeParse(item);
    if (!result.success) continue; // skip malformed issues (loose-parse contract)
    // Stamp module AND majorCategory regardless of what the LLM wrote —
    // module identity is decided by dispatch, not by the model, and the
    // category is the verification-level signal (Re-audit Strictness Fix).
    issues.push({
      ...result.data,
      module,
      majorCategory: AUDIT_MODULE_TO_CATEGORY[module],
    });
  }

  const scoreRaw = parsed.overall_score;
  const overallScore = typeof scoreRaw === "number" && Number.isFinite(scoreRaw)
    ? Math.round(Math.max(0, Math.min(100, scoreRaw)))
    : undefined;

  const summary = typeof parsed.summary === "string" ? parsed.summary : "";
  const openingContractAssessments: OpeningContractAssessment[] = [];
  const rawAssessments = Array.isArray(parsed.opening_contract_assessments)
    ? parsed.opening_contract_assessments
    : [];
  for (const item of rawAssessments) {
    const result = OpeningContractAssessmentSchema.safeParse(item);
    if (result.success) openingContractAssessments.push(result.data);
  }

  return {
    module,
    issues,
    overallScore,
    summary,
    openingContractAssessments,
  };
}

// ---------------------------------------------------------------------------
// Shared bundle + per-module tail builders (Audit Token Economy v1, spec §4.1)
// ---------------------------------------------------------------------------

/**
 * The shared 审材 bundle — byte-identical across all five module calls so
 * provider prefix caches cover `system + bundle`. Stable-first ordering:
 * memo + truth change rarely within a chapter cycle; the chapter text is
 * the one block a revision always rewrites — putting it last preserves
 * the only possible cross-round prefix hit (spec §4.3: not budgeted,
 * picked up when it lands).
 *
 * The bundle carries the union of all modules' shared needs; each module's
 * tail instruction states which parts are its 判据 and which to ignore.
 */
export function buildSharedBundle(input: AuditorInput): string {
  const lines: string[] = [];
  lines.push(`请审查第 ${input.chapterNumber} 章「${input.chapterTitle}」。`);
  lines.push("");
  lines.push(`## 章节备忘（memo）`);
  lines.push(input.memo || "(无 memo —— 当前为 sparse 模式，无承诺即无偏离)");
  lines.push("");
  lines.push(`## 当前 truth 概览`);
  // Book rules come from the Codex world_rule entry, not state.bookBible. This
  // block is NOT redundant with the structural module's Codex rules block: the
  // continuity module's dimensions 2 and 3 (性格锁 / 世界设定) are defined
  // against book_rules, and its prompt states no other module covers them.
  lines.push(
    renderTruthSnapshot(
      input.currentTruth,
      input.readModel,
      renderCodexBookRules(
        (input.codex ?? []).filter(
          (e) => e.status !== "archived" && isCodexRevealed(e, input.chapterNumber),
        ),
      ),
    ),
  );
  lines.push("");
  lines.push(`## 待审章节正文`);
  lines.push(input.chapterText);
  return lines.join("\n");
}

/**
 * The per-module tail: module identity + the module's instruction body
 * (loaded from its prompt file) + module-specific data blocks. This is the
 * only part that differs between the five sibling calls.
 */
export function buildModuleTail(
  runner: AuditModuleRunner,
  input: AuditorInput,
  modulePrompt: LoadedPrompt,
): string {
  const lines: string[] = [];
  lines.push(`# 本次审查模块指令（module: ${runner.module}）`);
  lines.push("");
  lines.push(
    `**所有 issue 的 module 字段必须等于 "${runner.module}"**（契约要求）。`,
  );
  lines.push("");
  lines.push(modulePrompt.systemPrompt);
  lines.push("");

  if (runner.needsStyleBaseline) {
    lines.push(`## 章节结构上下文`);
    lines.push(`- chapterNumber: ${input.chapterNumber}`);
    const baseline = input.styleBaseline;
    if (baseline?.frozen) {
      const parts: string[] = ["- styleBaseline: frozen"];
      if (baseline.paragraphLengthAvg !== undefined) {
        parts.push(`paragraphLengthAvg=${baseline.paragraphLengthAvg}`);
      }
      if (baseline.dialogueRatio !== undefined) {
        parts.push(`dialogueRatio=${baseline.dialogueRatio}`);
      }
      if (baseline.conjunctionDensityPer1000 !== undefined) {
        parts.push(
          `conjunctionDensityPer1000=${baseline.conjunctionDensityPer1000}`,
        );
      }
      lines.push(parts.join(", "));
    } else {
      lines.push(`- styleBaseline: not yet frozen — skip 维度 5 (与 baseline 对齐)`);
    }
    lines.push("");
  }

  if (runner.module === "prose-surface") {
    const taste = renderTasteForAuditor(effectiveTasteRules(input.currentTruth));
    if (taste) {
      lines.push(`## 用户口味规则（去AI味，违反请按 AI 味维度 flag）`);
      lines.push(taste);
      lines.push("");
    }
    const revealedCodex = (input.codex ?? []).filter(
      (e) => e.status !== "archived" && isCodexRevealed(e, input.chapterNumber),
    );
    const voice = renderCodexVoiceForAuditor(revealedCodex);
    if (voice) {
      lines.push(`## Codex 语音指纹（OOC：用禁用词出现即按 AI 味/OOC 维度 flag）`);
      lines.push(voice);
      lines.push("");
    }
  }

  if (
    runner.module === "memo-compliance"
    && input.openingContractTasks
    && input.openingContractTasks.length > 0
  ) {
    lines.push(`## Architect 开篇契约专项核验`);
    lines.push(
      `只依据“待审章节正文”中的实际事件与信息判断，不得把 memo 中写了、角色想到但未发生、或含糊暗示当作已兑现。`,
      `状态必须在 pending → introduced → demonstrated → established 的单向阶梯上判断：`,
      `- introduced：读者已明确接触该事实/危机/机制；`,
      `- demonstrated：正文用行动、后果或可验证场景展示其作用；`,
      `- established：已形成读者可以依赖的稳定开篇认知。`,
      `在常规 JSON 输出顶层追加 opening_contract_assessments；每个输入 promise 恰好返回一项：`,
      `[{"promiseId":"...","status":"pending|introduced|demonstrated|established","evidence":"正文原句（有则必填）","rationale":"简短判定"}]`,
      `status 不得低于输入 currentStatus；只有本章正文提供新证据时才能提高。`,
      JSON.stringify(input.openingContractTasks, null, 2),
      ``,
    );
  }

  if (runner.module === "structural") {
    const revealedCodex = (input.codex ?? []).filter(
      (e) => e.status !== "archived" && isCodexRevealed(e, input.chapterNumber),
    );
    const rules = renderCodexConstraintsForPlanner(revealedCodex);
    if (rules) {
      lines.push(`## Codex 世界规则（越界即 flag）`);
      lines.push(rules);
      lines.push("");
    }
  }

  if (runner.module === "fair-play") {
    const ledger = renderSecretsForAuditor(
      effectiveSecrets(input.currentTruth, input.readModel),
      input.currentTruth.worldClock.currentChapter,
    );
    if (ledger) {
      lines.push(`## 本格保密/伏笔账本（按 fair-play 维度审：防早泄 + 验公平埋伏）`);
      lines.push(ledger);
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd();
}

function renderTruthSnapshot(
  state: RuntimeState,
  readModel: NarrativeReadModel | undefined,
  bookRules: string,
): string {
  const lines: string[] = [];
  const characters = resolveChars(readModel, state);
  const hooks = resolveHooks(readModel, state);
  if (characters.length === 0) {
    lines.push(`- 角色：(无)`);
  } else {
    lines.push(`- 角色：${characters.map(renderCharacter).join("、")}`);
  }
  const activeHooks = hooks.filter(
    (h: Hook) => h.status !== "resolved" && h.status !== "deferred",
  );
  if (activeHooks.length === 0) {
    lines.push(`- 活跃伏笔 ID：(无)`);
  } else {
    lines.push(
      `- 活跃伏笔：${activeHooks
        .map((h) => `${h.id}=${h.status}`)
        .join(", ")}`,
    );
  }
  if (bookRules) {
    lines.push(`- book_rules（节选）：`);
    lines.push(bookRules.slice(0, 400));
  }
  return lines.join("\n");
}

function renderCharacter(c: RuntimeState["characters"][number]): string {
  if (c.tags && c.tags.length > 0) {
    return `${c.name}[${c.tags.join("/")}]`;
  }
  return c.name;
}
