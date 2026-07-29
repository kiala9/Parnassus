import { describe, expect, it } from "vitest";
import { encodeStoryFrameDocumentV2 } from "@muses/writing-formats";
import { loadPrompt } from "@muses/writing-prompts";
import type {
  EditableField,
  SectionCheckpoint,
  StoryFrameFieldCheckpoint,
} from "./section-boundary-detector.js";
import {
  ARCHITECT_TOOL_LOOP_WALL_CLOCK_MS,
  ArchitectAgent,
  isArchitectOutputV2,
  type ArchitectOutputV2,
} from "./architect.js";
import { ArchitectToolsUnsupportedError } from "./architect-tool-capability.js";
import {
  ARCHITECT_INPUT_V2,
  codexParams,
  completeV2Text,
  hooksParams,
  hook,
  hooksText,
  makeContext,
  openingContractParams,
  scriptedRuntime,
  storyFrameDeltaSnapshots,
  storyFrameDocV2,
  storyFrameSubmission,
  STORY_FRAME_FIELD_COUNT,
  toolCall,
  volume,
  volumeMapParams,
  volumeMapText,
  type ScriptedRound,
} from "./architect.tool-fixtures.js";

/** Exposes protected parseResponse so the tool path can be diffed against the
 *  old text path (same trick as architect.streaming.test.ts). */
class ParseProbe extends ArchitectAgent {
  parse(raw: string): ArchitectOutputV2 {
    return this.parseResponse(raw, ARCHITECT_INPUT_V2, makeContext(
      scriptedRuntime([]),
    )) as ArchitectOutputV2;
  }
}

interface Recorded {
  readonly sections: SectionCheckpoint[];
  readonly semantic: StoryFrameFieldCheckpoint[];
  readonly partials: Array<{ field: EditableField; buffer: string }>;
}

function recorder(): Recorded & {
  callbacks: {
    onSectionComplete: (c: SectionCheckpoint) => void;
    onPartialUpdate: (f: EditableField, b: string) => void;
    onSemanticCheckpoint: (c: StoryFrameFieldCheckpoint) => void;
  };
} {
  const sections: SectionCheckpoint[] = [];
  const semantic: StoryFrameFieldCheckpoint[] = [];
  const partials: Array<{ field: EditableField; buffer: string }> = [];
  return {
    sections,
    semantic,
    partials,
    callbacks: {
      onSectionComplete: (c) => sections.push(c),
      onPartialUpdate: (field, buffer) => partials.push({ field, buffer }),
      onSemanticCheckpoint: (c) => semantic.push(c),
    },
  };
}

/** The four documents plus Architect metadata, in contract order. */
function happyRounds(): ScriptedRound[] {
  return [
    {
      deltas: [
        { toolName: "submit_story_frame", rawDelta: "" },
        ...storyFrameDeltaSnapshots().map((partialArgs) => ({
          toolName: "submit_story_frame",
          partialArgs,
          rawDelta: "{",
        })),
      ],
      toolCalls: [toolCall("submit_story_frame", { ...storyFrameSubmission })],
    },
    { toolCalls: [toolCall("submit_volume_map", { ...volumeMapParams })] },
    { toolCalls: [toolCall("submit_codex_entries", { ...codexParams })] },
    { toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })] },
    { toolCalls: [toolCall("submit_opening_contract", { ...openingContractParams })] },
    { text: "四段与开篇契约已提交完毕。" },
  ];
}

async function runTools(
  rounds: ScriptedRound[],
  options: { readonly api?: string; readonly repeatLast?: boolean } = {},
) {
  const rec = recorder();
  const runtime = scriptedRuntime(rounds, options);
  const agent = new ArchitectAgent();
  const output = await agent.invokeStreaming(
    ARCHITECT_INPUT_V2,
    makeContext(runtime),
    rec.callbacks,
  );
  return { output, rec, runtime };
}

describe("architect V2 tool path", () => {
  it("delivers all four sections plus opening contract and matches the text path", async () => {
    const { output, rec, runtime } = await runTools(happyRounds());

    // Inherited from the retired text-path case: the V2 system prompt is what
    // gets sent (not V1's), and the four tools are actually offered.
    expect(runtime.requests[0]!.messages[0]!.content).toBe(
      loadPrompt({
        agent: "architect",
        version: "latest",
        language: "zh",
        domain: "webnovel",
      }).systemPrompt,
    );
    expect(runtime.requests[0]!.tools?.map((t) => t.name)).toEqual([
      "submit_story_frame",
      "submit_volume_map",
      "submit_codex_entries",
      "submit_pending_hooks",
      "submit_opening_contract",
    ]);

    expect(rec.sections.map((s) => s.field)).toEqual([
      "storyFrame",
      "volumeMap",
      "codexEntries",
      "pendingHooks",
    ]);
    expect(rec.sections[0]!.content).toBe(encodeStoryFrameDocumentV2(storyFrameDocV2));
    expect(rec.sections[0]!.synopsisSubmission).toBeUndefined();
    expect(rec.sections[1]!.content).toBe(volumeMapText());
    expect(rec.sections[3]!.content).toBe(hooksText());
    // codex rides a string field on disk — the array must be stringified, not dropped in raw.
    expect(JSON.parse(rec.sections[2]!.content)).toEqual(codexParams.entries);

    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    // The whole point of the switch: same result as the old text path.
    const viaText = new ParseProbe().parse(completeV2Text());
    expect(output.storyFrame).toBe(viaText.storyFrame);
    expect(output.volumeMap).toBe(viaText.volumeMap);
    expect(output.pendingHooks).toBe(viaText.pendingHooks);
    expect(output.codexEntries).toEqual(viaText.codexEntries);
    expect(output.storyFrameDocument).toEqual(viaText.storyFrameDocument);
    expect(output.openingContract).toEqual(viaText.openingContract);
    expect(output.synopsis).toBeUndefined();
    expect(output.synopsisCoverage).toBeUndefined();
    expect(output.draft).toEqual(viaText.draft);
  });

  it("emits one semantic checkpoint per story frame field, in order", async () => {
    const { rec } = await runTools(happyRounds());

    expect(rec.semantic).toHaveLength(STORY_FRAME_FIELD_COUNT);
    expect(rec.semantic.map((c) => `${c.target.cardId}.${c.target.field}`)).toEqual([
      "theme_tone.theme",
      "theme_tone.tone",
      "theme_tone.emotionalPromise",
      "theme_tone.protagonistDirection",
      "conflict_stakes.coreConflict",
      "conflict_stakes.stakes",
      "conflict_stakes.protagonistEntryId",
      "conflict_stakes.opponentEntryIds",
      "stage_layers.frontstage",
      "stage_layers.backstage",
      "ending_objective.finalImage",
      "ending_objective.objective",
    ]);
    expect(rec.semantic[0]!.value).toBe(storyFrameDocV2.cards[0].theme);

    // 🔴 第三轮 review 新 1：sectionBuffer 恒空 = Draft Viewer 全程空白。
    // 只数条数抓不到，这两条才是闸。
    expect(rec.semantic[1]!.sectionBuffer.length).toBeGreaterThan(0);
    const lengths = rec.semantic.map((c) => c.sectionBuffer.length);
    for (let i = 1; i < lengths.length; i++) {
      expect(lengths[i]!, `checkpoint ${i} buffer must grow`).toBeGreaterThan(
        lengths[i - 1]!,
      );
    }
    // onPartialUpdate rides the same accumulating text.
    expect(rec.partials.length).toBeGreaterThan(0);
    expect(rec.partials.at(-1)!.buffer.length).toBeGreaterThan(0);
  });

  it("re-asks for a rejected section and only completes it once", async () => {
    const badHooks = {
      hooks: [hook("H001"), hook("H002", false), { ...hook("H003", false), startChapter: 3 }],
    };
    const rounds = happyRounds();
    rounds.splice(3, 1, { toolCalls: [toolCall("submit_pending_hooks", badHooks)] }, {
      toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })],
    });

    const { output, rec, runtime } = await runTools(rounds);

    const hooksResults = runtime.requests
      .flatMap((req) => req.messages)
      .filter((m) => m.content.includes("[tool submit_pending_hooks result]"));
    expect(hooksResults.some((m) => m.content.includes("hooks[2].startChapter"))).toBe(
      true,
    );
    expect(rec.sections.filter((s) => s.field === "pendingHooks")).toHaveLength(1);
    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.pendingHooks).toBe(hooksText());
  });

  it("rejects an out-of-order submission without completing it", async () => {
    const rounds: ScriptedRound[] = [
      { toolCalls: [toolCall("submit_codex_entries", { ...codexParams })] },
      ...happyRounds(),
    ];
    const { rec, runtime } = await runTools(rounds);

    const rejection = runtime.requests
      .flatMap((req) => req.messages)
      .find((m) => m.content.includes("[tool submit_codex_entries result]"))!;
    expect(rejection.content).toContain('"ok": false');
    expect(rejection.content).toContain("submit_story_frame");
    // The rejected call must not have produced a checkpoint.
    expect(rec.sections.filter((s) => s.field === "codexEntries")).toHaveLength(1);
    expect(rec.sections[0]!.field).toBe("storyFrame");
  });

  it("throws once tool errors exceed maxToolErrors", async () => {
    // maxToolErrors: 12 → the 13th consecutive failure is the one that throws.
    const badVolumeMap = { ...volumeMapParams, volumes: volumeMapParams.volumes.slice(0, 4) };
    const rounds: ScriptedRound[] = [
      happyRounds()[0]!,
      { toolCalls: [toolCall("submit_volume_map", badVolumeMap)] },
    ];

    const runtime = scriptedRuntime(rounds, { repeatLast: true });
    const rec = recorder();
    const error = await new ArchitectAgent()
      .invokeStreaming(ARCHITECT_INPUT_V2, makeContext(runtime), rec.callbacks)
      .catch((e: unknown) => e);

    // Pin the budget, not just "it threw": with the default 4 this would also
    // throw — three rounds earlier and with the retry capability gutted.
    expect((error as Error).message).toContain("exceeded (12)");
    expect(runtime.roundsRun()).toBe(14); // 1 accepted story frame + 13 failures
    // The user must see WHY the last attempt was rejected, not just a counter.
    expect((error as Error).message).toContain("volumes");
  });

  it("gives up on a model that only ever answers with text", async () => {
    const rounds: ScriptedRound[] = [{ text: "好的，我这就开始写设定。" }];
    const runtime = scriptedRuntime(rounds, { repeatLast: true });
    const rec = recorder();

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(runtime),
        rec.callbacks,
      ),
    ).rejects.toBeInstanceOf(ArchitectToolsUnsupportedError);
    // Fast death: three rounds, not the full nudge budget of full-prompt calls.
    // Two is not enough any more — the prompt invites drafting text before the
    // first submission, and that must not read as "cannot call tools".
    expect(runtime.roundsRun()).toBe(3);
  });

  it("lets the model think out loud before it starts submitting", async () => {
    // 7d: the prompt now invites short drafting text between tool calls. Those
    // rounds hit validateFinal with nothing accepted yet, and must not be
    // mistaken for a model that cannot call tools at all.
    const rounds: ScriptedRound[] = [
      { text: "先理一下五卷的推进逻辑……" },
      { text: "再想想主角的隐藏动机。" },
      ...happyRounds(),
    ];

    const { output, rec } = await runTools(rounds);

    expect(rec.sections).toHaveLength(4);
    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.volumeMap).toBe(volumeMapText());
  });

  it("refuses to call a model whose api cannot do tool calls", async () => {
    const runtime = scriptedRuntime([], { api: "some-custom-text-api" });
    const rec = recorder();

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(runtime),
        rec.callbacks,
      ),
    ).rejects.toBeInstanceOf(ArchitectToolsUnsupportedError);
    expect(runtime.roundsRun()).toBe(0);
  });

  it("reports the real api on the typed error", async () => {
    const runtime = scriptedRuntime([], { api: "some-custom-text-api" });
    const rec = recorder();
    const error = await new ArchitectAgent()
      .invokeStreaming(ARCHITECT_INPUT_V2, makeContext(runtime), rec.callbacks)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ArchitectToolsUnsupportedError);
    expect((error as ArchitectToolsUnsupportedError).api).toBe("some-custom-text-api");
  });

  it("lets the model overwrite a section it already submitted", async () => {
    const revised = {
      ...volumeMapParams,
      volumes: volumeMapParams.volumes.map((v, i) =>
        i === 0 ? volume("V001", "改过的卷名") : v,
      ),
    };
    const rounds = happyRounds();
    rounds.splice(2, 0, { toolCalls: [toolCall("submit_volume_map", revised)] });

    const { output, rec } = await runTools(rounds);

    expect(rec.sections.filter((s) => s.field === "volumeMap")).toHaveLength(2);
    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.volumeMap).toContain("改过的卷名");
    expect(output.volumeMap).not.toBe(volumeMapText());
  });

  it("streams agent deltas while tool arguments arrive", async () => {
    // Regression (smoke 2026-07-26): the tool path emitted no agent deltas at
    // all, so desktop's stream sink never fired -> activeRun.lastOutputAt froze
    // at run start and the renderer's 90s quiet ring drained to zero without
    // ever resetting, while the run log stayed empty for the whole stage.
    const deltas: Array<{ kind: string; delta: string }> = [];
    const runtime = scriptedRuntime(happyRounds());
    const ctx = makeContext(runtime) as unknown as Record<string, unknown>;
    ctx["onAgentDelta"] = (d: { kind: string; delta: string }) => deltas.push(d);
    const rec = recorder();

    await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT_V2,
      ctx as never,
      rec.callbacks,
    );

    const textDeltas = deltas.filter((d) => d.kind === "text");
    expect(textDeltas.length).toBeGreaterThan(0);
    // They must arrive as the arguments stream, not in one burst at the end.
    expect(textDeltas.length).toBeGreaterThanOrEqual(
      storyFrameDeltaSnapshots().length,
    );
    expect(textDeltas.every((d) => d.delta.length > 0)).toBe(true);
  });

  it("keeps streaming checkpoints when a section is submitted twice", async () => {
    // Locks "new tracker per toolcall_start": reusing one tracker would let the
    // emitted-path set swallow every field of the second submission.
    const secondPass: ScriptedRound = {
      deltas: [
        { toolName: "submit_story_frame", rawDelta: "" },
        ...storyFrameDeltaSnapshots().map((partialArgs) => ({
          toolName: "submit_story_frame",
          partialArgs,
          rawDelta: "{",
        })),
      ],
      toolCalls: [toolCall("submit_story_frame", { ...storyFrameSubmission })],
    };
    const rounds = happyRounds();
    rounds.splice(1, 0, secondPass);

    const { rec } = await runTools(rounds);

    expect(rec.semantic).toHaveLength(STORY_FRAME_FIELD_COUNT * 2);
    expect(rec.sections.filter((s) => s.field === "storyFrame")).toHaveLength(2);
  });

  /**
   * Regression (draft-14, 2026-07-27): the tool loop inherited runToolLoop's
   * 10-minute default wall clock (sized for foundation-reviewer). At xhigh
   * reasoning, story_frame + volume_map alone spend ~5 minutes and the codex
   * round dies mid-thought with `wallClockMs exceeded` — every high-reasoning
   * run failed, every low-reasoning run passed. The ceiling must stay generous:
   * per-round hang protection is pi-runner's watch, not this value.
   */
  it("gives the foundation loop a wall clock sized for high-reasoning rounds", () => {
    expect(ARCHITECT_TOOL_LOOP_WALL_CLOCK_MS).toBeGreaterThanOrEqual(45 * 60_000);
  });
});
