import { describe, expect, it } from "vitest";
import {
  EmergencyContextReceiptSchema,
  LengthContractSchema,
  type EmergencyContextReceipt,
} from "./writer-context-contract.js";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;
const HASH_C = `sha256:${"c".repeat(64)}`;

function validReceipt(): EmergencyContextReceipt {
  return {
    promptSerializationVersion: "prompt-v1",
    requiredRefSetHash: HASH_A,
    injectedRequiredProjectionSetHash: HASH_B,
    finalPromptHash: HASH_C,
    requiredRefs: [
      {
        refId: "ref-1",
        sourceRevision: {
          authority: "codex",
          artifactId: "entry-1",
          revision: "opaque-revision-1",
          contentHash: HASH_A,
        },
        projectionHash: HASH_B,
        projectionRendererVersion: "renderer-v1",
        canonicalEmittedBytesHash: HASH_C,
        framedSegmentId: "segment-1",
        byteStart: 10,
        byteLength: 20,
        finalPromptSpanHash: HASH_A,
      },
      {
        refId: "ref-2",
        sourceRevision: {
          authority: "outline",
          artifactId: "chapter-1",
          revision: "opaque-revision-2",
          contentHash: HASH_B,
        },
        projectionHash: HASH_C,
        projectionRendererVersion: "renderer-v1",
        canonicalEmittedBytesHash: HASH_A,
        framedSegmentId: "segment-2",
        byteStart: 30,
        byteLength: 5,
        finalPromptSpanHash: HASH_B,
      },
    ],
  };
}

describe("EmergencyContextReceiptSchema", () => {
  it("accepts a valid Phase -1 receipt", () => {
    expect(EmergencyContextReceiptSchema.parse(validReceipt())).toEqual(validReceipt());
  });

  it("rejects a malformed or non-lowercase SHA-256 hash", () => {
    const receipt = validReceipt();
    receipt.finalPromptHash = `sha256:${"A".repeat(64)}`;
    expect(EmergencyContextReceiptSchema.safeParse(receipt).success).toBe(false);
  });

  it.each([
    ["blank receipt version", (receipt: EmergencyContextReceipt) => {
      receipt.promptSerializationVersion = "   ";
    }],
    ["blank ref ID", (receipt: EmergencyContextReceipt) => {
      receipt.requiredRefs[0]!.refId = "   ";
    }],
    ["blank authority", (receipt: EmergencyContextReceipt) => {
      receipt.requiredRefs[0]!.sourceRevision.authority = "   ";
    }],
    ["blank artifact ID", (receipt: EmergencyContextReceipt) => {
      receipt.requiredRefs[0]!.sourceRevision.artifactId = "   ";
    }],
    ["blank opaque revision", (receipt: EmergencyContextReceipt) => {
      receipt.requiredRefs[0]!.sourceRevision.revision = "   ";
    }],
    ["blank renderer version", (receipt: EmergencyContextReceipt) => {
      receipt.requiredRefs[0]!.projectionRendererVersion = "   ";
    }],
    ["blank frame ID", (receipt: EmergencyContextReceipt) => {
      receipt.requiredRefs[0]!.framedSegmentId = "   ";
    }],
  ])("rejects %s", (_label, mutate) => {
    const receipt = validReceipt();
    mutate(receipt);
    expect(EmergencyContextReceiptSchema.safeParse(receipt).success).toBe(false);
  });

  it("rejects duplicate ref IDs", () => {
    const receipt = validReceipt();
    receipt.requiredRefs[1]!.refId = receipt.requiredRefs[0]!.refId;
    expect(EmergencyContextReceiptSchema.safeParse(receipt).success).toBe(false);
  });

  it("rejects duplicate framed segment IDs", () => {
    const receipt = validReceipt();
    receipt.requiredRefs[1]!.framedSegmentId = receipt.requiredRefs[0]!.framedSegmentId;
    expect(EmergencyContextReceiptSchema.safeParse(receipt).success).toBe(false);
  });

  it("rejects overlapping byte ranges", () => {
    const receipt = validReceipt();
    receipt.requiredRefs[1]!.byteStart = 29;
    expect(EmergencyContextReceiptSchema.safeParse(receipt).success).toBe(false);
  });

  it("rejects zero byte length", () => {
    const receipt = validReceipt();
    receipt.requiredRefs[0]!.byteLength = 0;
    expect(EmergencyContextReceiptSchema.safeParse(receipt).success).toBe(false);
  });
});

describe("LengthContractSchema", () => {
  it("rejects minAcceptable greater than target", () => {
    expect(
      LengthContractSchema.safeParse({
        target: 2_500,
        minAcceptable: 2_501,
        metric: "CJK_CONTENT_CHARS",
        includePunctuation: false,
        countingPolicyVersion: "cjk-v1",
      }).success,
    ).toBe(false);
  });
});
