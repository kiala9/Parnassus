import { describe, expect, it } from "vitest";
import type { ToolCall } from "@earendil-works/pi-ai";
import type { BookBibleSemanticTarget } from "@muses/writing-contracts";
import {
  parseArchitectCodexEntries,
  parseHookDocument,
  parseVolumeMapDocument,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from "@muses/writing-formats";
import { draftRevision } from "./draft-store.js";
import { createDraftEditScratch } from "./edit-tool.js";
import {
  applySemanticBookBibleTool,
  executeSemanticBookBibleToolCall,
} from "./semantic-edit-tool.js";

function hookText(): string {
  return serializeHookDocument([
    {
      id: "H001",
      description: "父亲名字旁的红点",
      type: "mystery",
      status: "planted",
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: "查清父亲案卷",
      payoffTiming: "mid-arc",
      coreHook: true,
      notes: "",
    },
  ]);
}

function volumeText(): string {
  return serializeVolumeMapDocument({
    volumes: [
      {
        id: "V001",
        title: "潮起",
        theme: "主题正文",
        emotionalArc: "弧",
        objective: "目标",
        keyResults: ["KR甲", "KR乙"],
        bridgePromise: "桥",
        irreversibleEvent: "不可逆",
      },
    ],
    pacingPrinciples: ["节奏甲", "节奏乙"],
  });
}

function call(name: string, args: Record<string, unknown>): ToolCall {
  return { type: "toolCall", id: `c-${name}`, name, arguments: args } as ToolCall;
}

describe("semantic-edit-tool", () => {
  it("writes a Hook field and projects a real replace_range op", () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const hash = stableContentHash(text);
    const applied = applySemanticBookBibleTool(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: hash,
        target: { section: "pending_hooks", recordId: "H001", field: "description" },
        value: "新的伏笔描述",
        issueIds: ["mk-1"],
        summary: "改描述",
      }),
    );
    expect(applied.operation.tool).toBe("replace_range");
    expect(applied.operation.oldText).toContain("父亲名字旁的红点");
    expect(applied.operation.newText).toContain("新的伏笔描述");
    expect(applied.stats.removed).toBeGreaterThan(0);
    expect(parseHookDocument(scratch.text).document[0]?.description).toBe("新的伏笔描述");
    expect(serializeHookDocument(parseHookDocument(scratch.text).document)).toBe(scratch.text);
  });

  it.each([
    { field: "status", value: "unknown" },
    { field: "payoffTiming", value: "someday" },
    { field: "description", value: "   " },
    { field: "type", value: "\t" },
    { field: "expectedPayoff", value: "\n" },
    { field: "startChapter", value: "9007199254740992" },
    { field: "lastAdvancedChapter", value: "9007199254740992" },
  ] as const)(
    "rejects invalid Hook $field without mutating scratch",
    async ({ field, value }) => {
      const text = hookText();
      const scratch = createDraftEditScratch({ attemptId: `invalid-${field}`, text });
      const beforeRevision = scratch.revision;

      const result = await executeSemanticBookBibleToolCall(
        scratch,
        "pendingHooks",
        call("write_field", {
          baselineRevision: beforeRevision,
          contentHash: stableContentHash(text),
          target: { section: "pending_hooks", recordId: "H001", field },
          value,
          issueIds: ["mk-invalid"],
          summary: "invalid Hook value",
        }),
      );

      expect(result.ok).toBe(false);
      expect(result.error).toMatchObject({
        code: "invalid_arguments",
        retryable: true,
      });
      expect(scratch.text).toBe(text);
      expect(scratch.revision).toBe(beforeRevision);
      expect(scratch.applied).toEqual([]);
    },
  );

  it("writes a volume field", () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    applySemanticBookBibleTool(
      scratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: { section: "volume_map", volumeId: "V001", field: "theme" },
        value: "新主题",
        summary: "改主题",
      }),
    );
    expect(parseVolumeMapDocument(scratch.text).document.volumes[0]?.theme).toBe("新主题");
  });

  it("inserts a list item via container locator", () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    applySemanticBookBibleTool(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "KR丙",
        index: 1,
        summary: "插入KR",
      }),
    );
    expect(parseVolumeMapDocument(scratch.text).document.volumes[0]?.keyResults).toEqual([
      "KR甲",
      "KR丙",
      "KR乙",
    ]);
  });

  it("deletes a list item via item target index (fresh session)", () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    applySemanticBookBibleTool(
      scratch,
      "volumeMap",
      call("delete_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        target: { section: "volume_map", volumeId: "V001", list: "keyResults", index: 1 },
        summary: "删KR乙",
      }),
    );
    expect(parseVolumeMapDocument(scratch.text).document.volumes[0]?.keyResults).toEqual([
      "KR甲",
    ]);
  });

  it("fails closed on missing or mismatched contentHash", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const missing = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        target: { section: "pending_hooks", recordId: "H001", field: "notes" },
        value: "x",
        summary: "x",
      }),
    );
    expect(missing.ok).toBe(false);
    expect(missing.error?.code).toBe("invalid_arguments");

    const mismatched = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: "fnv1a64:deadbeefdeadbeef",
        target: { section: "pending_hooks", recordId: "H001", field: "notes" },
        value: "x",
        summary: "x",
      }),
    );
    expect(mismatched.ok).toBe(false);
    expect(mismatched.error?.code).toBe("stale_content");
  });

  it("fails closed when target is deleted", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: { section: "pending_hooks", recordId: "H999", field: "description" },
        value: "gone",
        summary: "missing hook",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("target_deleted");
  });

  it("rejects list tools on Hook section (no whole-hook create/delete path)", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "pacingPrinciples" },
        value: "x",
        summary: "no",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("invalid_tool");
  });

  it("returns next contentHash on successful tool result", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: { section: "pending_hooks", recordId: "H001", field: "notes" },
        value: "备注",
        summary: "notes",
      }),
    );
    expect(result.ok).toBe(true);
    const data = result.data as { contentHash?: string; revision?: string };
    expect(data.contentHash).toBe(stableContentHash(scratch.text));
    expect(data.revision).toBe(scratch.revision);
  });

  it("fails closed on baselineRevision mismatch (CAS)", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: "sha256:not-the-current-revision",
        contentHash: stableContentHash(text),
        target: { section: "pending_hooks", recordId: "H001", field: "notes" },
        value: "x",
        summary: "stale rev",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("stale_content");
  });

  it("authorizes write_field against session issue target only", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const authorized = {
      section: "pending_hooks" as const,
      recordId: "H001",
      field: "description" as const,
    };
    const foreign = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: { section: "pending_hooks", recordId: "H001", field: "notes" },
        value: "sneak",
        issueIds: ["other-issue"],
        summary: "wrong field",
      }),
      { issueId: "mk-1", authorizedTarget: authorized },
    );
    expect(foreign.ok).toBe(false);
    expect(foreign.error?.code).toBe("unauthorized_target");
    expect(foreign.error?.retryable).toBe(true);

    // Key-order-independent equality: authorizedTarget fields in different
    // property order (Zod does not rewrite authz; JSON.stringify would fail).
    const reorderedAuthorized = {
      field: "description" as const,
      recordId: "H001",
      section: "pending_hooks" as const,
    };
    const reordered = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: authorized,
        value: "键序无关",
        issueIds: ["mk-1"],
        summary: "reordered keys",
      }),
      { issueId: "mk-1", authorizedTarget: reorderedAuthorized },
    );
    expect(reordered.ok).toBe(true);
    expect(parseHookDocument(scratch.text).document[0]?.description).toBe("键序无关");

    const okScratch = createDraftEditScratch({ attemptId: "a1b", text });
    const ok = await executeSemanticBookBibleToolCall(
      okScratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: okScratch.revision,
        contentHash: stableContentHash(text),
        target: authorized,
        value: "授权描述",
        issueIds: ["forged-id"],
        summary: "ok",
      }),
      { issueId: "mk-1", authorizedTarget: authorized },
    );
    expect(ok.ok).toBe(true);
    const edit = (ok.data as { edit?: { operation?: { issueIds?: string[] } } }).edit;
    expect(edit?.operation?.issueIds).toEqual(["mk-1"]);
    expect(parseHookDocument(okScratch.text).document[0]?.description).toBe("授权描述");
  });

  it("authorizes insert_list_item container from issue target volume/pacing only", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const krAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      list: "keyResults" as const,
      index: 0,
    };
    const wrongVolume = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V999" },
        value: "sneak",
        summary: "wrong volume",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(wrongVolume.ok).toBe(false);
    expect(wrongVolume.error?.code).toBe("unauthorized_target");

    const pacingOnKr = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "pacingPrinciples" },
        value: "sneak",
        summary: "wrong list",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(pacingOnKr.ok).toBe(false);
    expect(pacingOnKr.error?.code).toBe("unauthorized_target");

    const ok = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "KR授权",
        summary: "ok insert",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(ok.ok).toBe(true);
    expect(parseVolumeMapDocument(scratch.text).document.volumes[0]?.keyResults).toContain("KR授权");
  });

  it("rejects mixed field/list authorization targets without mutating scratch", async () => {
    const text = volumeText();
    const mixed = {
      section: "volume_map",
      volumeId: "V001",
      field: "theme",
      list: "keyResults",
      index: 0,
    } as unknown as BookBibleSemanticTarget;

    const fieldScratch = createDraftEditScratch({ attemptId: "mixed-field", text });
    const fieldResult = await executeSemanticBookBibleToolCall(
      fieldScratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: fieldScratch.revision,
        contentHash: stableContentHash(text),
        target: { section: "volume_map", volumeId: "V001", field: "theme" },
        value: "不得写入",
        summary: "mixed target must not own field",
      }),
      { issueId: "mk-mixed", authorizedTarget: mixed },
    );

    const listScratch = createDraftEditScratch({ attemptId: "mixed-list", text });
    const listResult = await executeSemanticBookBibleToolCall(
      listScratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: listScratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "不得插入",
        summary: "mixed target must not own list",
      }),
      { issueId: "mk-mixed", authorizedTarget: mixed },
    );

    expect(fieldResult).toMatchObject({
      ok: false,
      error: { code: "unauthorized_target" },
    });
    expect(listResult).toMatchObject({
      ok: false,
      error: { code: "unauthorized_target" },
    });
    expect(fieldScratch.text).toBe(text);
    expect(fieldScratch.applied).toEqual([]);
    expect(listScratch.text).toBe(text);
    expect(listScratch.applied).toEqual([]);
  });

  it("rejects list tools when authorized target is a Hook field", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "pacingPrinciples" },
        value: "x",
        summary: "hook no list",
      }),
      {
        issueId: "mk-hook",
        authorizedTarget: {
          section: "pending_hooks",
          recordId: "H001",
          field: "description",
        },
      },
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("unauthorized_target");
  });

  it("does not let volume field targets authorize keyResults insertion", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const fieldAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      field: "theme" as const,
    };
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "sneak KR",
        summary: "field has no list authority",
      }),
      { issueId: "mk-theme", authorizedTarget: fieldAuth },
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("unauthorized_target");
  });

  it("locks further list-structure mutations after one succeeds (index drift fail-closed)", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const krAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      list: "keyResults" as const,
      index: 0,
    };
    const first = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "KR新",
        index: 0,
        summary: "first list mut",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(first.ok).toBe(true);
    expect(scratch.semanticListMutated).toBe(true);

    // Even with fresh two-part CAS, second list mutation is locked.
    const second = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("delete_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        target: krAuth,
        summary: "would delete wrong item after shift",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(second.ok).toBe(false);
    expect(second.error?.code).toBe("list_structure_locked");
  });

  it("locks list-item write_field after a list-structure mutation shifts numeric identity", async () => {
    const text = volumeText();
    const krScratch = createDraftEditScratch({ attemptId: "a1", text });
    const krAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      list: "keyResults" as const,
      index: 1,
    };
    const krInsert = await executeSemanticBookBibleToolCall(
      krScratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: krScratch.revision,
        contentHash: stableContentHash(krScratch.text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "KR新",
        index: 0,
        summary: "shift KR indexes",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(krInsert.ok).toBe(true);

    const krWrite = await executeSemanticBookBibleToolCall(
      krScratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: krScratch.revision,
        contentHash: stableContentHash(krScratch.text),
        target: krAuth,
        value: "must not overwrite KR甲",
        summary: "stale KR index",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );

    const pacingScratch = createDraftEditScratch({ attemptId: "a2", text });
    const pacingAuth = {
      section: "volume_map" as const,
      list: "pacingPrinciples" as const,
      index: 1,
    };
    const pacingInsert = await executeSemanticBookBibleToolCall(
      pacingScratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: pacingScratch.revision,
        contentHash: stableContentHash(pacingScratch.text),
        list: { section: "volume_map", list: "pacingPrinciples" },
        value: "节奏新",
        index: 0,
        summary: "shift pacing indexes",
      }),
      { issueId: "mk-pacing", authorizedTarget: pacingAuth },
    );
    expect(pacingInsert.ok).toBe(true);

    const pacingWrite = await executeSemanticBookBibleToolCall(
      pacingScratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: pacingScratch.revision,
        contentHash: stableContentHash(pacingScratch.text),
        target: pacingAuth,
        value: "must not overwrite 节奏甲",
        summary: "stale pacing index",
      }),
      { issueId: "mk-pacing", authorizedTarget: pacingAuth },
    );

    expect(krWrite.ok).toBe(false);
    expect(krWrite.error?.code).toBe("list_structure_locked");
    expect(parseVolumeMapDocument(krScratch.text).document.volumes[0]?.keyResults).toEqual([
      "KR新",
      "KR甲",
      "KR乙",
    ]);
    expect(pacingWrite.ok).toBe(false);
    expect(pacingWrite.error?.code).toBe("list_structure_locked");
    expect(parseVolumeMapDocument(pacingScratch.text).document.pacingPrinciples).toEqual([
      "节奏新",
      "节奏甲",
      "节奏乙",
    ]);
  });

  it("keeps non-list field writes available after a list-structure mutation", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const insert = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        list: { section: "volume_map", list: "pacingPrinciples" },
        value: "节奏新",
        summary: "change list structure",
      }),
    );
    expect(insert.ok).toBe(true);

    const fieldWrite = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        target: { section: "volume_map", volumeId: "V001", field: "theme" },
        value: "安全的新主题",
        summary: "non-list field stays stable",
      }),
    );
    expect(fieldWrite.ok).toBe(true);
    expect(parseVolumeMapDocument(scratch.text).document.volumes[0]?.theme).toBe("安全的新主题");
  });

  it("allows successive field mutations when both baselineRevision and contentHash are refreshed", async () => {
    const text = hookText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const auth = {
      section: "pending_hooks" as const,
      recordId: "H001",
      field: "description" as const,
    };
    const first = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        target: auth,
        value: "第一次",
        summary: "first",
      }),
      { issueId: "mk-1", authorizedTarget: auth },
    );
    expect(first.ok).toBe(true);
    const firstData = first.data as { revision: string; contentHash: string };

    // stale contentHash alone → conflict
    const staleHash = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: firstData.revision,
        contentHash: stableContentHash(text), // old hash
        target: auth,
        value: "坏",
        summary: "stale hash",
      }),
      { issueId: "mk-1", authorizedTarget: auth },
    );
    expect(staleHash.ok).toBe(false);
    expect(staleHash.error?.code).toBe("stale_content");

    // stale revision alone → conflict
    const staleRev = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: draftRevision(text), // original revision
        contentHash: firstData.contentHash,
        target: auth,
        value: "坏",
        summary: "stale rev",
      }),
      { issueId: "mk-1", authorizedTarget: auth },
    );
    expect(staleRev.ok).toBe(false);
    expect(staleRev.error?.code).toBe("stale_content");

    // both latest → ok
    const second = await executeSemanticBookBibleToolCall(
      scratch,
      "pendingHooks",
      call("write_field", {
        baselineRevision: firstData.revision,
        contentHash: firstData.contentHash,
        target: auth,
        value: "第二次",
        summary: "second",
      }),
      { issueId: "mk-1", authorizedTarget: auth },
    );
    expect(second.ok).toBe(true);
    expect(parseHookDocument(scratch.text).document[0]?.description).toBe("第二次");
  });

  it("rewrites an authorized keyResults item in place without locking list structure", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const krAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      list: "keyResults" as const,
      index: 1,
    };
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: krAuth,
        value: "KR乙改写",
        summary: "inplace KR",
      }),
      { issueId: "mk-b8a813591fcb", authorizedTarget: krAuth },
    );
    expect(result.ok).toBe(true);
    expect(scratch.semanticListMutated).toBeFalsy();
    expect(parseVolumeMapDocument(scratch.text).document.volumes[0]?.keyResults).toEqual([
      "KR甲",
      "KR乙改写",
    ]);

    // Structure mutation still available after in-place write.
    const insert = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("insert_list_item", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(scratch.text),
        list: { section: "volume_map", list: "keyResults", volumeId: "V001" },
        value: "KR新",
        summary: "still can insert",
      }),
      { issueId: "mk-b8a813591fcb", authorizedTarget: krAuth },
    );
    expect(insert.ok).toBe(true);
    expect(scratch.semanticListMutated).toBe(true);
  });

  it("rewrites an authorized pacingPrinciples item in place", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const pacingAuth = {
      section: "volume_map" as const,
      list: "pacingPrinciples" as const,
      index: 0,
    };
    const result = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: pacingAuth,
        value: "节奏甲改写",
        summary: "inplace pacing",
      }),
      { issueId: "mk-pacing", authorizedTarget: pacingAuth },
    );
    expect(result.ok).toBe(true);
    expect(scratch.semanticListMutated).toBeFalsy();
    expect(parseVolumeMapDocument(scratch.text).document.pacingPrinciples).toEqual([
      "节奏甲改写",
      "节奏乙",
    ]);
  });

  it("fail-closes write_field on list-item OOB and unauthorized sibling index", async () => {
    const text = volumeText();
    const scratch = createDraftEditScratch({ attemptId: "a1", text });
    const krAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      list: "keyResults" as const,
      index: 1,
    };
    const wrongIndex = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: { ...krAuth, index: 0 },
        value: "sneak",
        summary: "wrong index",
      }),
      { issueId: "mk-kr", authorizedTarget: krAuth },
    );
    expect(wrongIndex.ok).toBe(false);
    expect(wrongIndex.error?.code).toBe("unauthorized_target");

    const oobAuth = {
      section: "volume_map" as const,
      volumeId: "V001",
      list: "keyResults" as const,
      index: 9,
    };
    const oob = await executeSemanticBookBibleToolCall(
      scratch,
      "volumeMap",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: oobAuth,
        value: "gone",
        summary: "oob",
      }),
      { issueId: "mk-kr-oob", authorizedTarget: oobAuth },
    );
    expect(oob.ok).toBe(false);
    expect(oob.error?.code).toBe("target_deleted");
  });
});

describe("semantic-edit-tool codex_entries character fields", () => {
  function codexText(): string {
    return serializeArchitectCodexEntries([
      {
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        description: "观风者",
        data: {
          role: "protagonist",
          behavioralConstraints: ["不与王长老正面冲突"],
          knownInfo: [],
          unknownInfo: [],
          currentLocation: "山门",
        },
      },
    ]);
  }

  const nameTarget = {
    section: "codex_entries" as const,
    entryId: "codex:character:shen",
    kind: "character" as const,
    field: "name" as const,
  };

  it("writes a character name on the draft codex_entries JSON", () => {
    const text = codexText();
    const scratch = createDraftEditScratch({ attemptId: "cx1", text });
    const applied = applySemanticBookBibleTool(
      scratch,
      "codexEntries",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: nameTarget,
        value: "沈砚·改",
        issueIds: ["mk-cx"],
        summary: "改名",
      }),
    );
    expect(applied.operation.tool).toBe("replace_range");
    const next = parseArchitectCodexEntries(scratch.text).document;
    expect(next[0]).toMatchObject({ id: "codex:character:shen", name: "沈砚·改" });
    expect(serializeArchitectCodexEntries(next)).toBe(scratch.text);
  });

  it("writes data.role and rejects invalid role via schema fail-closed", async () => {
    const text = codexText();
    const scratch = createDraftEditScratch({ attemptId: "cx2", text });
    const roleTarget = {
      section: "codex_entries" as const,
      entryId: "codex:character:shen",
      kind: "character" as const,
      field: "data.role" as const,
    };
    applySemanticBookBibleTool(
      scratch,
      "codexEntries",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: roleTarget,
        value: "ally",
        summary: "改角色位",
      }),
    );
    expect(parseArchitectCodexEntries(scratch.text).document[0]?.data).toMatchObject({
      role: "ally",
    });

    const bad = await executeSemanticBookBibleToolCall(
      createDraftEditScratch({ attemptId: "cx2b", text: scratch.text }),
      "codexEntries",
      call("write_field", {
        baselineRevision: draftRevision(scratch.text),
        contentHash: stableContentHash(scratch.text),
        target: roleTarget,
        value: "not-a-role",
        summary: "坏 role",
      }),
    );
    expect(bad.ok).toBe(false);
    expect(bad.error?.code).toBe("invalid_arguments");
  });

  it("rejects unauthorized character target and missing entryId fail-closed", async () => {
    const text = codexText();
    const scratch = createDraftEditScratch({ attemptId: "cx3", text });
    const other = {
      ...nameTarget,
      entryId: "codex:character:other",
    };
    const unauthorized = await executeSemanticBookBibleToolCall(
      scratch,
      "codexEntries",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: other,
        value: "X",
        summary: "越权",
      }),
      { issueId: "mk-auth", authorizedTarget: nameTarget },
    );
    expect(unauthorized.ok).toBe(false);
    expect(unauthorized.error?.code).toBe("unauthorized_target");

    const missing = await executeSemanticBookBibleToolCall(
      scratch,
      "codexEntries",
      call("write_field", {
        baselineRevision: scratch.revision,
        contentHash: stableContentHash(text),
        target: other,
        value: "X",
        summary: "失踪",
      }),
      { issueId: "mk-miss", authorizedTarget: other },
    );
    expect(missing.ok).toBe(false);
    expect(missing.error?.code).toBe("target_deleted");
  });
});
