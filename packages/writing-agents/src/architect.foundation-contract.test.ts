import { describe, expect, it } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import {
  ArchitectAgent,
  type ArchitectInput,
  type FoundationContractV1,
} from "./architect.js";

class PromptProbe extends ArchitectAgent {
  prompt(input: ArchitectInput): string {
    return this.buildUserMessage(input, {} as AgentContext);
  }
}

function contractWithLegacySnapshot(): FoundationContractV1 {
  const supplementalId = "MODEL_SUPPLEMENT_ID_SENTINEL";
  const optionId = "MODEL_OPTION_ID_SENTINEL";
  const slotId = "MODEL_SLOT_ID_SENTINEL";
  const fusionOptionId = "MODEL_FUSION_OPTION_ID_SENTINEL";
  const fusionSlotId = "MODEL_FUSION_SLOT_ID_SENTINEL";
  return {
    version: 1,
    canonicalDecisions: [{
      ref: { kind: "anchor", key: "premise_hook" },
      label: "前提钩子",
      status: "custom",
      customText: "神籍可以被注销。",
    }, {
      // Simulate a legacy V3 contract written before skipped supplementals
      // were removed from the canonical transport shape.
      ref: { kind: "supplemental", id: "legacy-skipped" },
      label: "SKIPPED_QUESTION_SENTINEL：既然神父保管注销册，该如何处置？",
      status: "skipped",
      customText: "SKIPPED_DECISION_SENTINEL：旧来源前提不能成为 canon。",
    }, {
      ref: { kind: "anchor", key: "long_term_opponent" },
      label: "长期对手",
      status: "na",
      option: {
        id: "na-stale-option",
        label: "NA_STALE_OPTION_SENTINEL",
        description: "NA_STALE_DESCRIPTION_SENTINEL",
      },
      customText: "NA_STALE_CUSTOM_SENTINEL",
      fusion: {
        generation: 1,
        sourceOptions: [{
          id: "na-stale-source",
          label: "NA_STALE_FUSION_SENTINEL",
          description: "旧 Fusion 不能透传。",
        }],
        strategy: "causal",
      },
    }, {
      // Simulate a pre-isolation persisted contract: the model-authored
      // supplemental/card IDs must not become prompt-visible identifiers.
      ref: { kind: "supplemental", id: supplementalId },
      label: "MODEL_QUESTION_LABEL_SENTINEL：既然注销仪式公开进行，主角如何承受旧神权的反扑？",
      status: "answered",
      option: {
        id: optionId,
        slotId,
        label: "公开注销神籍",
        description: "主角当众注销一名旧神的神籍。",
      },
      fusion: {
        generation: 2,
        sourceOptions: [{
          id: fusionOptionId,
          slotId: fusionSlotId,
          label: "公开仪式",
          description: "让城民见证注销结果。",
        }],
        strategy: "causal",
      },
    }],
    groundedSupplements: [{
      decisionRef: { kind: "anchor", key: "premise_hook" },
      text: "旧神父持续追捕主角。",
      status: "grounded",
      evidenceRefs: [{
        artifactId: "artifact-source-1",
        revision: 1,
        contentHash: "a".repeat(64),
        excerptHash: "b".repeat(64),
        // Simulate a legacy persisted object. The current type excludes this,
        // but the final prompt boundary must reject it at runtime too.
        excerptSnapshot: "RAW_SOURCE_ONLY_SENTINEL: 神父藏有被抹去的神籍册。",
      }],
    }, {
      decisionRef: { kind: "supplemental", id: "legacy-skipped" },
      text: "SKIPPED_SUPPLEMENT_SENTINEL：神父保管注销册。",
      status: "self_contained",
      evidenceRefs: [],
    }, {
      decisionRef: { kind: "anchor", key: "long_term_opponent" },
      text: "NA_SUPPLEMENT_SENTINEL：旧对手设定。",
      status: "self_contained",
      evidenceRefs: [],
    }, {
      decisionRef: { kind: "supplemental", id: supplementalId },
      text: "每次公开注销都会迫使新的旧神权势力现身。",
      status: "self_contained",
      evidenceRefs: [],
    }],
    derivedSynthesis: {
      projectDefinition: {
        text: "以注销神籍挑战神权秩序。",
        decisionRefs: [{ kind: "anchor", key: "premise_hook" }],
      },
      coherenceClaims: [{
        text: "SKIPPED_DERIVED_SENTINEL：以注销册推进调查。",
        decisionRefs: [{ kind: "supplemental", id: "legacy-skipped" }],
      }, {
        text: "公开注销能把每次胜利转成下一轮反扑。",
        decisionRefs: [{ kind: "supplemental", id: supplementalId }],
      }],
      serializationLogic: {
        repeatableLoop: {
          text: "每次注销都会引发新的反扑。",
          decisionRefs: [{ kind: "anchor", key: "premise_hook" }],
        },
        escalationPath: {
          text: "注销对象逐步升级。",
          decisionRefs: [{ kind: "anchor", key: "premise_hook" }],
        },
      },
      terminalPromise: {
        text: "主角最终决定是否保留神权。",
        decisionRefs: [{ kind: "anchor", key: "premise_hook" }],
      },
    },
    acceptedRisks: [{
      id: "skipped-risk",
      kind: "unsupported_bridge",
      statement: "SKIPPED_RISK_SENTINEL：注销册来源未经确认。",
      decisionRefs: [{ kind: "supplemental", id: "legacy-skipped" }],
      severity: "watch",
      disposition: {
        kind: "accept_risk",
        disposedAt: "2026-08-02T00:00:00.000Z",
      },
    }, {
      id: "supplemental-risk",
      kind: "serialization_gap",
      statement: "公开注销的反扑层级仍需观察。",
      decisionRefs: [{ kind: "supplemental", id: supplementalId }],
      severity: "watch",
      disposition: {
        kind: "accept_risk",
        disposedAt: "2026-08-02T00:00:00.000Z",
      },
    }],
    negativePreferences: [],
    unresolved: [
      "legacy-skipped",
      "supplemental:legacy-skipped",
      supplementalId,
      `supplemental:${supplementalId}`,
    ],
    provenance: {
      briefId: "brief-1",
      revision: 2,
      contentHash: "c".repeat(64),
      basisFingerprint: "basis-1",
      createdAt: "2026-08-02T00:00:00.000Z",
    },
  } as unknown as FoundationContractV1;
}

describe("Architect Foundation Contract boundary", () => {
  it("keeps audit IDs and hashes while removing a legacy raw evidence snapshot from the prompt", () => {
    const prompt = new PromptProbe().prompt({
      bookTitle: "神籍注销簿",
      genre: "玄幻",
      platform: "起点",
      targetChapters: 200,
      chapterWordCount: 3000,
      foundationVersion: 2,
      foundationContract: contractWithLegacySnapshot(),
    });

    expect(prompt).toContain("artifact-source-1");
    expect(prompt).toContain("a".repeat(64));
    expect(prompt).toContain("b".repeat(64));
    expect(prompt).toContain("c".repeat(64));
    expect(prompt).not.toContain("RAW_SOURCE_ONLY_SENTINEL");
    expect(prompt).not.toContain("被抹去的神籍册");
    expect(prompt).not.toContain("excerptSnapshot");
    expect(prompt).not.toContain("SKIPPED_QUESTION_SENTINEL");
    expect(prompt).not.toContain("SKIPPED_DECISION_SENTINEL");
    expect(prompt).not.toContain("SKIPPED_SUPPLEMENT_SENTINEL");
    expect(prompt).not.toContain("SKIPPED_DERIVED_SENTINEL");
    expect(prompt).not.toContain("SKIPPED_RISK_SENTINEL");
    expect(prompt).not.toContain("NA_STALE_OPTION_SENTINEL");
    expect(prompt).not.toContain("NA_STALE_DESCRIPTION_SENTINEL");
    expect(prompt).not.toContain("NA_STALE_CUSTOM_SENTINEL");
    expect(prompt).not.toContain("NA_STALE_FUSION_SENTINEL");
    expect(prompt).not.toContain("NA_SUPPLEMENT_SENTINEL");
    expect(prompt).not.toContain("MODEL_SUPPLEMENT_ID_SENTINEL");
    expect(prompt).not.toContain("MODEL_QUESTION_LABEL_SENTINEL");
    expect(prompt).not.toContain("MODEL_OPTION_ID_SENTINEL");
    expect(prompt).not.toContain("MODEL_SLOT_ID_SENTINEL");
    expect(prompt).not.toContain("MODEL_FUSION_OPTION_ID_SENTINEL");
    expect(prompt).not.toContain("MODEL_FUSION_SLOT_ID_SENTINEL");
    expect(prompt).not.toContain("legacy-skipped");
    expect(prompt).not.toContain('"slotId"');

    const payloadMatch = prompt.match(/<foundation_contract>([\s\S]*)<\/foundation_contract>/);
    if (!payloadMatch?.[1]) throw new Error("test fixture expects a Foundation Contract payload");
    const payload = JSON.parse(payloadMatch[1]) as {
      canonicalDecisions: Array<{
        ref: { kind: string; id?: string };
        option?: Record<string, unknown>;
        fusion?: { sourceOptions: Array<Record<string, unknown>> };
      }>;
      groundedSupplements: Array<{ decisionRef: { kind: string; id?: string } }>;
      derivedSynthesis: {
        coherenceClaims: Array<{ decisionRefs: Array<{ kind: string; id?: string }> }>;
      };
      acceptedRisks: Array<{ decisionRefs: Array<{ kind: string; id?: string }> }>;
      unresolved: string[];
    };
    const supplementalDecision = payload.canonicalDecisions.find(
      (decision) => decision.ref.kind === "supplemental",
    );
    expect(supplementalDecision).toMatchObject({
      ref: { kind: "supplemental", id: "supplemental-01" },
      option: {
        label: "公开注销神籍",
        description: "主角当众注销一名旧神的神籍。",
      },
      fusion: {
        sourceOptions: [{
          label: "公开仪式",
          description: "让城民见证注销结果。",
        }],
      },
    });
    expect(supplementalDecision?.option).not.toHaveProperty("id");
    expect(supplementalDecision?.option).not.toHaveProperty("slotId");
    expect(supplementalDecision?.fusion?.sourceOptions[0]).not.toHaveProperty("id");
    expect(supplementalDecision?.fusion?.sourceOptions[0]).not.toHaveProperty("slotId");
    expect(payload.groundedSupplements).toEqual(expect.arrayContaining([
      expect.objectContaining({
        decisionRef: { kind: "supplemental", id: "supplemental-01" },
      }),
    ]));
    expect(payload.derivedSynthesis.coherenceClaims).toEqual([
      expect.objectContaining({
        decisionRefs: [{ kind: "supplemental", id: "supplemental-01" }],
      }),
    ]);
    expect(payload.acceptedRisks).toEqual([
      expect.objectContaining({
        decisionRefs: [{ kind: "supplemental", id: "supplemental-01" }],
      }),
    ]);
    expect(payload.unresolved).toEqual([
      "supplemental-unresolved-01",
      "supplemental-unresolved-01",
      "supplemental-01",
      "supplemental:supplemental-01",
    ]);
  });

  it("passes deferredCreativeDecisions through with aliased refs and states the delegation boundary", () => {
    const base = contractWithLegacySnapshot();
    const withDeferred: FoundationContractV1 = {
      ...base,
      deferredCreativeDecisions: [{
        id: "gap-deferred",
        kind: "serialization_gap",
        statement: "九道神籍的升级顺序尚未闭合。",
        decisionRefs: [{ kind: "supplemental", id: "MODEL_SUPPLEMENT_ID_SENTINEL" }],
        missingInformation: "各卷对应的注销目标。",
        disposition: {
          kind: "mark_non_blocking",
          note: "交给 Architect 排布九卷节奏。",
          disposedAt: "2026-08-02T00:00:03.000Z",
        },
      }, {
        id: "gap-stale-ref",
        kind: "terminal_gap",
        statement: "DEFERRED_STALE_REF_SENTINEL：挂在已失效补充追问上的委托。",
        decisionRefs: [{ kind: "supplemental", id: "legacy-skipped" }],
        disposition: {
          kind: "mark_non_blocking",
          disposedAt: "2026-08-02T00:00:04.000Z",
        },
      }],
    };
    const probe = new PromptProbe();
    const input: ArchitectInput = {
      bookTitle: "神籍注销簿",
      genre: "玄幻",
      platform: "起点",
      targetChapters: 200,
      chapterWordCount: 3000,
      foundationVersion: 2,
      foundationContract: withDeferred,
    };
    const prompt = probe.prompt(input);

    expect(prompt).toContain("deferredCreativeDecisions 是作者明确委托你自由处理的缺口");
    expect(prompt).not.toContain("DEFERRED_STALE_REF_SENTINEL");
    expect(prompt).not.toContain("MODEL_SUPPLEMENT_ID_SENTINEL");

    const payloadMatch = prompt.match(/<foundation_contract>([\s\S]*)<\/foundation_contract>/);
    if (!payloadMatch?.[1]) throw new Error("test fixture expects a Foundation Contract payload");
    const payload = JSON.parse(payloadMatch[1]) as {
      deferredCreativeDecisions?: Array<{
        id: string;
        decisionRefs: Array<{ kind: string; id?: string }>;
        disposition: { kind: string; note?: string };
      }>;
    };
    expect(payload.deferredCreativeDecisions).toEqual([
      expect.objectContaining({
        id: "gap-deferred",
        decisionRefs: [{ kind: "supplemental", id: "supplemental-01" }],
        disposition: expect.objectContaining({
          kind: "mark_non_blocking",
          note: "交给 Architect 排布九卷节奏。",
        }),
      }),
    ]);

    // Contracts persisted before this field existed keep the region out of
    // the prompt entirely: no payload key, no delegation instructions.
    const legacyPrompt = probe.prompt({ ...input, foundationContract: base });
    expect(legacyPrompt).not.toContain("deferredCreativeDecisions");
    expect(legacyPrompt).not.toContain("作者明确委托");
  });
});
