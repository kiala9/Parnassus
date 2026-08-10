/**
 * WriterAgent — produces CHAPTER_TITLE + CHAPTER_CONTENT, then stops.
 *
 * Core promise: Writer does NOT output state cards, hooks, summaries,
 * or any settlement data. Those are the next stage's job (Extractor /
 * Reconciler / Auditor).
 */

import type {
  AgentName,
  EmergencyContextReceipt,
  WriterCodexCharacterSlot,
  WriterCodexContext,
} from "@muses/writing-contracts";
import type {
  AgentContext,
  AgentMessage,
  FinalizedEmergencyPrompt,
  FrozenRequiredProjection,
  Phase1RequiredContext,
  RuntimeOwnedWriterVerifierCapabilityV0,
  Tool,
  VerifiedReadyWriterContextV0,
} from "@muses/writing-core";
import {
  canonicalJsonStringify,
  ContractViolationError,
  countLength,
  createDefaultLengthContract,
  createEmptyPhase1RequiredContext,
  finalizeEmergencyPrompt,
  PHASE1_REQUIRED_PROJECTION_RENDERERS,
  resolvedRouteFromFrozenTokenV0,
  verifyEmergencyContextReceipt,
  verifyPhase1RequiredContext,
  verifyRuntimeOwnedWriterContextV0,
} from "@muses/writing-core";
import {
  BaseAgent,
  extractSection,
  extractSectionUntilRequiredEnd,
} from "./base.js";
import type { ComposerOutput } from "./composer.js";

export interface WriterInput {
  readonly context: ComposerOutput;
  /** Pipeline-injected only after a final materializer READY/blob reread. */
  readonly formalWriterContext?: VerifiedReadyWriterContextV0;
  readonly memo: string;
  readonly targetWords: number;
  readonly softMin?: number;
  readonly softMax?: number;
}

export interface WriterOutput {
  readonly chapterTitle: string;
  readonly chapterText: string;
  readonly rawResponse: string;
  readonly emergencyContextReceipt?: EmergencyContextReceipt;
}

type WriterParsedOutput = Omit<WriterOutput, "emergencyContextReceipt">;

export const PHASE1_WRITER_PROMPT_SERIALIZATION_VERSION =
  "phase-1-writer-prompt-v1" as const;

export class EmergencyReceiptMismatchError extends Error {
  readonly code = "EMERGENCY_RECEIPT_MISMATCH" as const;
  readonly reason: string;

  constructor(reason: string) {
    super(`EMERGENCY_RECEIPT_MISMATCH: ${reason}`);
    this.name = "EmergencyReceiptMismatchError";
    this.reason = reason;
  }
}

export class WriterAgent extends BaseAgent<WriterInput, WriterParsedOutput> {
  override readonly name: AgentName = "writer";
  private readonly formalVerifierCapability: RuntimeOwnedWriterVerifierCapabilityV0 | undefined;

  constructor(options?: RuntimeOwnedWriterVerifierCapabilityV0 | Record<string, never>) {
    super();
    this.formalVerifierCapability = options !== undefined && "kind" in options
      ? options as RuntimeOwnedWriterVerifierCapabilityV0
      : undefined;
  }

  protected override get streamsText(): boolean {
    return true;
  }

  /** 4096-capped / stream-dropping providers can't finish a 3000-char
   *  chapter in one shot — allow up to 3 append-mode continuations
   *  (spec 2026-07-04-writer-length-continuation). */
  protected override get maxLengthContinuations(): number {
    return 3;
  }

  protected override buildTools(
    _input: WriterInput,
    _ctx: AgentContext,
  ): readonly Tool[] {
    return [];
  }

  protected override maxToolRounds(
    _input: WriterInput,
    _ctx: AgentContext,
  ): number {
    return 0;
  }

  override async invoke(input: WriterInput, ctx: AgentContext): Promise<WriterOutput> {
    if (input.formalWriterContext !== undefined) {
      return this.invokeFormal(input, ctx, input.formalWriterContext);
    }
    const finalized = this.buildVerifiedEmergencyPrompt(input);
    const prompt = this.loadOwnPrompt();
    const baseMessages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: finalized.finalPrompt },
    ];
    const continuationFrom = (
      ctx as AgentContext & { readonly continuationFrom?: string }
    ).continuationFrom;
    const messages: AgentMessage[] = continuationFrom === undefined
      ? baseMessages
      : [
          ...baseMessages,
          { role: "assistant", content: continuationFrom },
          { role: "user", content: this.buildContinuationMessage(input) },
        ];
    const parsed = await this.executeAndParseMessages(input, ctx, messages);
    return { ...parsed, emergencyContextReceipt: finalized.receipt };
  }

  private async invokeFormal(
    input: WriterInput,
    ctx: AgentContext,
    candidate: VerifiedReadyWriterContextV0,
  ): Promise<WriterOutput> {
    if (this.formalVerifierCapability === undefined) {
      throw new Error("CONTEXT_HASH_MISMATCH: formal Writer is not bound to a runtime-owned verifier");
    }
    const ready = await verifyRuntimeOwnedWriterContextV0(this.formalVerifierCapability, candidate);
    const invocation = ready.invocation;
    const frozenRoute = resolvedRouteFromFrozenTokenV0(invocation.payload.payload.modelRoute);
    if (
      ready.result.status !== "READY" ||
      invocation.payload.targetAgent !== "WRITER" ||
      invocation.payload.payload.frozenToolCatalog.length !== 0 ||
      invocation.executionContextId !== ready.result.executionContextId ||
      invocation.agentContextId !== ready.result.agentContextId ||
      invocation.bundleHash !== ready.result.bundleHash ||
      ready.bundleEnvelope.bundleHash !== ready.result.bundleHash ||
      ready.validationPlan.validationPlanHash !== ready.result.validationPlanHash ||
      ready.validationPlan.payload.validationSubjectHash !== ready.validationContext.validationSubjectHash ||
      !Object.isFrozen(ready.result) || !Object.isFrozen(invocation) ||
      canonicalJsonStringify(ctx.route as unknown as import("@muses/writing-core").JsonValue) !==
        canonicalJsonStringify(frozenRoute as unknown as import("@muses/writing-core").JsonValue)
    ) {
      throw new Error("CONTEXT_HASH_MISMATCH: formal Writer context is not one exact verified READY issuance");
    }
    const verifiedInput: WriterInput = Object.freeze({
      ...input,
      formalWriterContext: ready,
      targetWords: ready.validationContext.payload.lengthContract.target,
      softMin: ready.validationContext.payload.lengthContract.minAcceptable,
      softMax: ready.validationContext.payload.lengthContract.target,
    });
    const prompt = this.loadOwnPrompt();
    const formalPrompt = [
      "请严格依据下列冻结 WRITER bundle 写作。不得检索、补载或改写上下文权限。",
      canonicalJsonStringify(invocation.payload.payload.bundlePayload as unknown as import("@muses/writing-core").JsonValue),
    ].join("\n\n");
    const baseMessages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: formalPrompt },
    ];
    const continuationFrom = (
      ctx as AgentContext & { readonly continuationFrom?: string }
    ).continuationFrom;
    const messages = continuationFrom === undefined
      ? baseMessages
      : [
          ...baseMessages,
          { role: "assistant" as const, content: continuationFrom },
          { role: "user" as const, content: this.buildContinuationMessage(verifiedInput) },
        ];
    return this.executeAndParseMessages(verifiedInput, ctx, messages);
  }

  protected buildEmergencyPrompt(
    input: WriterInput,
    phase1RequiredContext: Phase1RequiredContext =
      input.context.phase1RequiredContext ?? createEmptyPhase1RequiredContext(),
  ): FinalizedEmergencyPrompt {
    const requiredProjections = phase1RequiredContext.requiredProjections;
    const parts = this.buildPromptParts(input, requiredProjections);
    return finalizeEmergencyPrompt({
      promptPrefix: parts.promptPrefix,
      promptSuffix: parts.promptSuffix,
      requiredProjections,
      promptSerializationVersion: PHASE1_WRITER_PROMPT_SERIALIZATION_VERSION,
      rendererRegistry: PHASE1_REQUIRED_PROJECTION_RENDERERS,
    });
  }

  private buildVerifiedEmergencyPrompt(input: WriterInput): FinalizedEmergencyPrompt {
    const hasPhase1Context = Object.prototype.hasOwnProperty.call(
      input.context,
      "phase1RequiredContext",
    );
    const phase1RequiredContext = hasPhase1Context
      ? input.context.phase1RequiredContext as Phase1RequiredContext
      : createEmptyPhase1RequiredContext();
    const contextVerification = verifyPhase1RequiredContext(phase1RequiredContext);
    if (!contextVerification.ok) {
      throw new EmergencyReceiptMismatchError(contextVerification.reason);
    }
    const requiredProjections = phase1RequiredContext.requiredProjections;
    let finalized: FinalizedEmergencyPrompt;
    try {
      finalized = this.buildEmergencyPrompt(input, phase1RequiredContext);
    } catch (error) {
      throw new EmergencyReceiptMismatchError(
        error instanceof Error ? error.message : "required projection finalization failed",
      );
    }
    const verification = verifyEmergencyContextReceipt(
      finalized.finalPrompt,
      finalized.receipt,
      requiredProjections,
      PHASE1_REQUIRED_PROJECTION_RENDERERS,
    );
    if (!verification.ok) throw new EmergencyReceiptMismatchError(verification.reason);
    return finalized;
  }

  protected override buildUserMessage(input: WriterInput): string {
    if (input.formalWriterContext !== undefined) {
      return [
        "请严格依据下列冻结 WRITER bundle 写作。不得检索、补载或改写上下文权限。",
        canonicalJsonStringify(
          input.formalWriterContext.invocation.payload.payload.bundlePayload as unknown as import("@muses/writing-core").JsonValue,
        ),
      ].join("\n\n");
    }
    return this.buildVerifiedEmergencyPrompt(input).finalPrompt;
  }

  private buildPromptParts(
    input: WriterInput,
    requiredProjections: ReadonlyArray<FrozenRequiredProjection>,
  ): { readonly promptPrefix: string; readonly promptSuffix: string } {
    const lengthContract = createDefaultLengthContract(input.targetWords);
    const softMin = input.softMin ?? lengthContract.minAcceptable;
    const softMax = input.softMax ?? Math.ceil(input.targetWords * 1.15);
    const lines = [
      `请写一章正文。`,
      ``,
      `## 字数治理`,
      `- 目标字数：${input.targetWords}字`,
      `- 允许区间：${softMin}-${softMax}字`,
      ``,
      `## 章节备忘（按此扩写）`,
      input.memo,
      ``,
    ];

    // P7-2 P0a: render the rule stack the Composer already produces.
    // hard/soft/diagnostic were silently dropped — only styleSpec was
    // rendered — so secret-protection / hook-payoff / no-state-mutation
    // constraints never reached the Writer prompt. hard first (most
    // prominent), before styleSpec + the loose context. The `xs &&` guard
    // mirrors the styleSpec line below: base-stream.test.ts passes
    // `ruleStack: {}` via `as never`, so fields can be undefined at runtime.
    const codexContext = input.context.writerCodexContext;
    const { hard, soft, diagnostic } = input.context.ruleStack;
    const legacySafeHard = Array.isArray(hard)
      ? hard.filter((rule) => codexContext === undefined || !isLegacyCodexRule(rule))
      : [];
    const hardRules = [
      ...legacySafeHard,
      ...(codexContext?.hardRules ?? []),
    ];
    if (hardRules.length > 0) {
      lines.push(`## 硬约束（不可违反）`, ...hardRules.map((rule) => `- ${rule}`), ``);
    }
    if (Array.isArray(soft) && soft.length > 0) {
      lines.push(`## 软性约束（尽量遵循）`, ...soft.map((rule) => `- ${rule}`), ``);
    }
    if (Array.isArray(diagnostic) && diagnostic.length > 0) {
      lines.push(`## 自检要点`, ...diagnostic.map((rule) => `- ${rule}`), ``);
    }

    // Subproject G-2: style-spec rules rendered by the Composer from
    // the frozen baseline. Placed BEFORE the loose context so the model
    // anchors voice before reading character/hook material.
    const styleSpec = input.context.ruleStack.styleSpec;
    if (styleSpec && styleSpec.length > 0) {
      lines.push(
        `## 风格约束（与本书已有章节保持一致）`,
        ...styleSpec.map((rule) => `- ${rule}`),
        ``,
      );
    }

    // Subproject G-3: few-shot anchors from the most recent committed
    // chapters. Cap to first 500 chars each (Composer / Pipeline already
    // trims; we defensively cap again to keep Writer prompts bounded).
    const styleAnchors = input.context.styleAnchors;
    if (styleAnchors && styleAnchors.length > 0) {
      lines.push(`## 前文锚定（最近章节节选 — 仅作语感参照，不复用情节）`);
      for (const anchor of styleAnchors) {
        const trimmed = anchor.excerpt.slice(0, 500);
        lines.push(`### 第 ${anchor.chapter} 章节选`, trimmed, ``);
      }
    }

    const relevantRoles = input.context.contextPackage.relevantRoles ?? [];
    if (codexContext === undefined && relevantRoles.length > 0) {
      lines.push(`## 设定圣经·角色（严格遵循其人设、声音、当前处境）`);
      for (const role of relevantRoles) {
        lines.push(`### ${role.name}`, role.content.slice(0, 700), ``);
      }
    }

    if (codexContext !== undefined) {
      renderWriterCodexContext(lines, codexContext);
    }

    lines.push(`## 已选上下文`);

    const summaries = input.context.contextPackage.recentSummaries;
    if (summaries.length > 0) {
      lines.push(`### 近期章节摘要`);
      for (const s of summaries) {
        lines.push(`- 第 ${s.chapter} 章「${s.title}」：${s.events}`);
      }
    }

    const hooks = input.context.contextPackage.relevantHooks;
    if (hooks.length > 0) {
      lines.push(``, `### 相关伏笔`);
      for (const h of hooks) {
        lines.push(
          `- ${h.id} (${h.status}, 距上次推进 ${input.context.contextPackage.plan.frontmatter.chapter - h.lastAdvancedChapter} 章)：${h.description}`,
        );
      }
    }

    const characters = input.context.contextPackage.relevantCharacters;
    if (codexContext === undefined && characters.length > 0) {
      lines.push(``, `### 相关角色`);
      for (const c of characters) {
        lines.push(`- ${c.name} (${c.role}): ${c.currentState ?? "—"}`);
      }
    }

    const facts = input.context.contextPackage.relevantFacts;
    if (facts && facts.length > 0) {
      lines.push(`## 已确立事实（不可与之矛盾）`);
      for (const f of facts) {
        lines.push(`- ${f.excerpt}（${f.reason}）`);
      }
      lines.push(``);
    }

    const emptyMarker = requiredProjections.length === 0
      ? "（本章无显式必需 Codex 引用）\n\n"
      : "\n\n";
    return {
      promptPrefix: `${lines.join("\n")}\n\n## Phase -1 必需 Codex 上下文（逐项完整遵循）\n`,
      promptSuffix:
        `${emptyMarker}按提示格式输出 === CHAPTER_TITLE ===、=== CHAPTER_CONTENT === 两个区块，并在正文完整输出后单独一行写出 === CHAPTER_END === 哨兵。**只输出这两个区块和最终哨兵，其他任何后置内容（状态卡、伏笔、摘要等）一概不要写**。`,
    };
  }

  protected override buildCorrectiveMessage(
    error: unknown,
    _raw: string,
    input: WriterInput,
  ): string {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("hardMin")) {
      return (
        `你上一稿字数严重不足（${msg}）。请在保留已有情节、人物与连贯性的前提下，`
        + `将本章扩写到约 ${input.targetWords} 字（不少于 0.50×目标字数），`
        + `重新输出完整章节（保留 === CHAPTER_TITLE === / === CHAPTER_CONTENT === / 结束标记）。`
      );
    }
    return super.buildCorrectiveMessage(error, _raw, input);
  }

  protected override parseResponse(
    raw: string,
    input: WriterInput,
    _ctx: AgentContext,
  ): WriterParsedOutput {
    const chapterTitle = extractSection(raw, "CHAPTER_TITLE");
    const chapterText = extractSectionUntilRequiredEnd(
      raw,
      "CHAPTER_CONTENT",
      "CHAPTER_END",
      "WriterAgent",
    );
    if (!chapterTitle) {
      throw new Error("WriterAgent: missing CHAPTER_TITLE block");
    }
    if (!chapterText) {
      throw new Error("WriterAgent: missing CHAPTER_CONTENT block");
    }
    // Two-tier word gate (chapter-end/self-repair overhaul): only a
    // truncated draft (< 50% of target) is worth a blocking full-chapter
    // self-repair rewrite. A merely-short draft (≥ hardMin, < softMin)
    // is accepted here — the pipeline injects a first-priority word-count
    // issue and the revise loop expands it incrementally. 50%, not 70%:
    // the writer model pool stably lands 1600-2200 on a 3000 target
    // (live-run 2026-07-04, run 082754ed), so a 70% floor re-enabled the
    // blocking rewrite for every draft; true truncation is already caught
    // by the missing-CHAPTER_END structural check before word counting.
    const formalLength = input.formalWriterContext?.validationContext.payload.lengthContract;
    const hardMin = formalLength?.minAcceptable ?? Math.floor(input.targetWords * 0.50);
    const wordCount = countLength(
      chapterText,
      formalLength ?? createDefaultLengthContract(input.targetWords),
    );
    if (wordCount < hardMin) {
      throw new ContractViolationError(
        `WriterAgent: chapterText below hardMin (${wordCount} < ${hardMin})`,
        { releasable: true, product: { chapterTitle, chapterText } },
      );
    }
    return { chapterTitle, chapterText, rawResponse: raw };
  }
}

function isLegacyCodexRule(rule: string): boolean {
  return rule.startsWith("[设定·") || rule.startsWith("[本格·");
}

function renderWriterCodexContext(
  lines: string[],
  context: WriterCodexContext,
): void {
  if (context.selectedCharacters.length > 0) {
    lines.push("## Codex·本章角色（唯一设定源）");
    for (const character of context.selectedCharacters) {
      lines.push(`### ${character.name}${character.role ? `（${character.role}）` : ""}`);
      lines.push(...renderCharacterDepth(character), "");
    }
  }

  if (context.cheats.length > 0) {
    lines.push("## Codex·金手指");
    for (const cheat of context.cheats) {
      const definition = cheat.definition;
      lines.push(
        `### ${cheat.name}`,
        `- 类型：${definition.cheatType}；等级上限：${definition.maxLevel}`,
        ...(definition.currentLevel !== undefined || definition.progress
          ? [
              `- 当前进度：${definition.currentLevel !== undefined
                ? `等级 ${definition.currentLevel}/${definition.maxLevel}`
                : "等级未记录"}${definition.progress ? `；${definition.progress}` : ""}`,
            ]
          : []),
        `- 能力：${definition.abilities.join("、") || "—"}`,
        `- 使用约束：${cheat.constraints.join("；") || "—"}`,
        `- 代价/副作用：${cheat.sideEffects.join("；") || "—"}`,
        "",
      );
    }
  }

  if (context.glossary.length > 0) {
    lines.push("## Codex·术语");
    for (const glossary of context.glossary) {
      lines.push(`### ${glossary.name}`);
      for (const [term, definition] of Object.entries(glossary.fields)) {
        lines.push(`- ${term}：${definition}`);
      }
      lines.push("");
    }
  }
}

function renderCharacterDepth(character: WriterCodexCharacterSlot): string[] {
  const lines: string[] = [];
  if (character.motivation) {
    lines.push(
      `- 动机：表层「${character.motivation.surface}」；深层「${character.motivation.hidden}」`,
    );
  }
  if (character.voice) {
    const voice = character.voice;
    lines.push(
      `- 声音：口头禅 ${voice.catchphrases?.join("、") || "—"}；方言提示 ${voice.dialectHints?.join("、") || "—"}；禁用词 ${voice.forbiddenWords?.join("、") || "—"}；句长 ${voice.sentenceLength ?? "—"}；正式度 ${voice.formalityLevel ?? "—"}`,
    );
  }
  if (character.weaknesses.length > 0) {
    lines.push(`- 弱点：${character.weaknesses.join("、")}`);
  }
  if (character.blindSpots.length > 0) {
    lines.push(`- 盲点：${character.blindSpots.join("、")}`);
  }
  if (character.quirkAllowlist.length > 0) {
    lines.push(`- 允许习癖：${character.quirkAllowlist.join("、")}`);
  }
  if (character.signatureTics.length > 0) {
    lines.push(`- 标志性动作：${character.signatureTics.join("、")}`);
  }
  if (character.growthArc) {
    lines.push(
      `- 成长弧：初始缺陷「${character.growthArc.initialFlaw}」；当前阶段「${character.growthCurrentStage ?? character.growthArc.currentStage}」；里程碑章 ${character.growthArc.milestoneChapters.join("、") || "—"}`,
    );
  } else if (character.growthCurrentStage) {
    lines.push(`- 成长当前阶段：${character.growthCurrentStage}`);
  }
  if (character.behavioralConstraints.length > 0) {
    lines.push(`- 行为硬约束：${character.behavioralConstraints.join("；")}`);
  }
  if (character.legacyRoleContent) {
    lines.push(`- V1 角色档案（完整遵循）：${character.legacyRoleContent}`);
  }
  if (character.excerpt) {
    lines.push(`- 摘要：${character.excerpt}`);
  }
  return lines;
}
