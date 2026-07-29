import { describe, expect, it } from "vitest";
import { encodeStoryFrameDocumentV2 } from "@muses/writing-formats";
import { describeToolCalls } from "@muses/writing-core";
import { ArchitectAgent, isArchitectOutputV2 } from "./architect.js";
import type {
  EditableField,
  SectionCheckpoint,
  StoryFrameFieldCheckpoint,
} from "./section-boundary-detector.js";
import {
  ARCHITECT_INPUT_V2,
  codexParams,
  hooksParams,
  hooksText,
  makeContext,
  openingContractParams,
  scriptedRuntime,
  storyFrameDocV2,
  storyFrameSubmission,
  toolCall,
  volume,
  volumeMapParams,
  volumeMapText,
  type ScriptedRound,
} from "./architect.tool-fixtures.js";

function recorder() {
  const sections: SectionCheckpoint[] = [];
  const semantic: StoryFrameFieldCheckpoint[] = [];
  const partials: Array<{ field: EditableField; buffer: string }> = [];
  return {
    sections,
    semantic,
    partials,
    callbacks: {
      onSectionComplete: (c: SectionCheckpoint) => sections.push(c),
      onPartialUpdate: (field: EditableField, buffer: string) =>
        partials.push({ field, buffer }),
      onSemanticCheckpoint: (c: StoryFrameFieldCheckpoint) => semantic.push(c),
    },
  };
}

const storyFrameText = () => encodeStoryFrameDocumentV2(storyFrameDocV2);
const codexText = () => JSON.stringify(codexParams.entries, null, 2);

async function resumeWith(
  completedSections: Partial<Record<EditableField, string>>,
  rounds: ScriptedRound[],
) {
  const rec = recorder();
  const runtime = scriptedRuntime(rounds);
  const output = await new ArchitectAgent().invokeStreaming(
    ARCHITECT_INPUT_V2,
    makeContext(runtime),
    rec.callbacks,
    {
      completedSections,
    },
  );
  return { output, rec, runtime };
}

/** The three documents plus opening metadata still owed after story_frame. */
function remainingFourRounds(): ScriptedRound[] {
  return [
    { toolCalls: [toolCall("submit_volume_map", { ...volumeMapParams })] },
    { toolCalls: [toolCall("submit_codex_entries", { ...codexParams })] },
    { toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })] },
    { toolCalls: [toolCall("submit_opening_contract", { ...openingContractParams })] },
    { text: "剩余内容补齐了。" },
  ];
}

describe("architect V2 tool-path resume", () => {
  it("replays accepted sections as tool calls plus tool results", async () => {
    const { runtime } = await resumeWith(
      { storyFrame: storyFrameText() },
      remainingFourRounds(),
    );

    const messages = runtime.requests[0]!.messages;
    const assistant = messages.find(
      (m) => m.role === "assistant" && m.content.includes("submit_story_frame"),
    );
    expect(assistant).toBeDefined();
    // Format must be byte-identical to what runToolLoop itself writes, or the
    // model sees two different conventions in one conversation.
    expect(assistant!.content).toBe(
      describeToolCalls([
        {
          type: "toolCall",
          id: assistant!.content.match(/\(([^)]+)\)/)![1]!,
          name: "submit_story_frame",
          arguments: storyFrameSubmission as unknown as Record<string, unknown>,
        },
      ]),
    );
    const result = messages.find((m) =>
      m.content.startsWith("[tool submit_story_frame result]"),
    );
    expect(result).toBeDefined();
    expect(result!.content).toContain('"ok": true');
    // Only the unfinished sections and opening metadata were asked for.
    expect(runtime.roundsRun()).toBe(5);
  });

  it("does not re-announce sections that were already complete", async () => {
    const { rec } = await resumeWith(
      { storyFrame: storyFrameText() },
      remainingFourRounds(),
    );

    expect(rec.sections.map((s) => s.field)).toEqual([
      "volumeMap",
      "codexEntries",
      "pendingHooks",
    ]);
    expect(rec.semantic).toHaveLength(0);
  });

  it("carries completed sections into the final output unchanged", async () => {
    const { output } = await resumeWith(
      { storyFrame: storyFrameText(), volumeMap: volumeMapText() },
      [
        { toolCalls: [toolCall("submit_codex_entries", { ...codexParams })] },
        { toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })] },
        { toolCalls: [toolCall("submit_opening_contract", { ...openingContractParams })] },
        { text: "补齐。" },
      ],
    );

    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.storyFrame).toBe(storyFrameText());
    expect(output.volumeMap).toBe(volumeMapText());
    expect(output.storyFrameDocument).toEqual(storyFrameDocV2);
    expect(output.draft.story_frame).toBe(storyFrameText());
    expect(output.synopsis).toBeUndefined();
  });

  it("regenerates an interrupted section whole instead of stitching text", async () => {
    // volumeMap was mid-stream when the app died: it is NOT in completedSections,
    // so the model re-submits the entire section and that submission wins.
    const revised = {
      ...volumeMapParams,
      volumes: volumeMapParams.volumes.map((v, i) =>
        i === 0 ? volume("V001", "重写的卷名") : v,
      ),
    };
    const { output, rec } = await resumeWith({ storyFrame: storyFrameText() }, [
      { toolCalls: [toolCall("submit_volume_map", revised)] },
      { toolCalls: [toolCall("submit_codex_entries", { ...codexParams })] },
      { toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })] },
      { toolCalls: [toolCall("submit_opening_contract", { ...openingContractParams })] },
      { text: "补齐。" },
    ]);

    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.volumeMap).toContain("重写的卷名");
    expect(rec.sections.filter((s) => s.field === "volumeMap")).toHaveLength(1);
  });

  it("resumes from three completed sections with hooks and opening contract left", async () => {
    const { output, runtime } = await resumeWith(
      {
        storyFrame: storyFrameText(),
        volumeMap: volumeMapText(),
        codexEntries: codexText(),
      },
      [
        { toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })] },
        { toolCalls: [toolCall("submit_opening_contract", { ...openingContractParams })] },
        { text: "只差伏笔，已补。" },
      ],
    );

    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.pendingHooks).toBe(hooksText());
    expect(output.codexEntries).toEqual(codexParams.entries);
    expect(runtime.roundsRun()).toBe(3);
  });

  it("drops a completed section whose stored text no longer parses", async () => {
    // An old / corrupted draft must not brick resume: the section is simply
    // regenerated rather than crashing the run.
    const { output, rec, runtime } = await resumeWith(
      { storyFrame: storyFrameText(), volumeMap: "这不是任何 canonical 格式" },
      [
        { toolCalls: [toolCall("submit_volume_map", { ...volumeMapParams })] },
        { toolCalls: [toolCall("submit_codex_entries", { ...codexParams })] },
        { toolCalls: [toolCall("submit_pending_hooks", { ...hooksParams })] },
        { toolCalls: [toolCall("submit_opening_contract", { ...openingContractParams })] },
        { text: "补齐。" },
      ],
    );

    // The unparseable section must not be replayed as accepted — otherwise the
    // model is told it is done and the garbage rides into the final draft.
    // (Asserting only on the final output cannot see this: the model happens to
    // re-submit the section anyway, which repairs it either way.)
    const replayed = runtime.requests[0]!.messages.filter((m) =>
      m.content.startsWith("[tool "),
    );
    expect(replayed.map((m) => m.content.split("\n")[0])).toEqual([
      "[tool call submit_story_frame (resume_story_frame)]",
      "[tool submit_story_frame result]",
    ]);
    expect(runtime.requests[0]!.messages.some((m) => m.content.includes("canonical 格式")))
      .toBe(false);

    if (!isArchitectOutputV2(output)) throw new Error("expected a V2 output");
    expect(output.volumeMap).toBe(volumeMapText());
    expect(rec.sections.map((s) => s.field)).toEqual([
      "volumeMap",
      "codexEntries",
      "pendingHooks",
    ]);
  });
});
