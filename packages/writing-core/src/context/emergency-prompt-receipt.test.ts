import { describe, expect, it } from "vitest";
import type { EmergencyContextReceipt, RevisionRef } from "@muses/writing-contracts";
import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import {
  finalizeEmergencyPrompt,
  frozenRequiredProjectionHash,
  verifyEmergencyContextReceipt,
  type FrozenRequiredProjection,
  type ProjectionRendererRegistry,
} from "./emergency-prompt-receipt.js";

const rendererRegistry: ProjectionRendererRegistry = {
  "projection-v1": (payload) => (payload as { text: string }).text,
  "json-v1": (payload) => JSON.stringify(payload),
};

function revision(artifactId: string): RevisionRef {
  return {
    authority: "codex",
    artifactId,
    revision: `revision-${artifactId}`,
    contentHash: sha256Utf8(`content-${artifactId}`),
  };
}

function projection(
  refId: string,
  text: string,
  projectionRendererVersion = "projection-v1",
): FrozenRequiredProjection {
  const unpinned = {
    refId,
    sourceRevision: revision(refId),
    projectionPayload: { text },
    projectionRendererVersion,
  };
  return {
    ...unpinned,
    frozenProjectionHash: frozenRequiredProjectionHash(unpinned),
  };
}

function cloneReceipt(receipt: EmergencyContextReceipt): EmergencyContextReceipt {
  return structuredClone(receipt);
}

function expectMismatch(result: ReturnType<typeof verifyEmergencyContextReceipt>): void {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe("EMERGENCY_RECEIPT_MISMATCH");
}

describe("emergency prompt receipt", () => {
  it.each([
    ["ASCII", "visible context"],
    ["Chinese", "她推开门，雨声灌进屋里。"],
  ])("builds and verifies valid %s byte spans", (_label, text) => {
    const required = [projection("ref-a", text)];
    const result = finalizeEmergencyPrompt({
      promptPrefix: "PREFIX\n",
      promptSuffix: "\nSUFFIX",
      requiredProjections: required,
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    const entry = result.receipt.requiredRefs[0]!;
    expect(Buffer.from(result.finalPrompt).subarray(entry.byteStart, entry.byteStart + entry.byteLength).toString()).toBe(text);
    expect(verifyEmergencyContextReceipt(result.finalPrompt, result.receipt, required, rendererRegistry)).toEqual({ ok: true });
  });

  it("uses unique frames when distinct refs render identical text", () => {
    const required = [projection("ref-a", "same"), projection("ref-b", "same")];
    const result = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: required,
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    expect(result.receipt.requiredRefs[0]!.framedSegmentId).not.toBe(result.receipt.requiredRefs[1]!.framedSegmentId);
    expect(verifyEmergencyContextReceipt(result.finalPrompt, result.receipt, required, rendererRegistry)).toEqual({ ok: true });
  });

  it("canonical-sorts projections so reordered input is byte-identical", () => {
    const a = projection("a", "A");
    const b = projection("b", "B");
    const input = {
      promptPrefix: "prefix",
      promptSuffix: "suffix",
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    } as const;
    const forward = finalizeEmergencyPrompt({ ...input, requiredProjections: [a, b] });
    const reverse = finalizeEmergencyPrompt({ ...input, requiredProjections: [b, a] });
    expect(reverse).toEqual(forward);
  });

  it("normalizes padded identities once and round-trips them", () => {
    const required = [projection("  ref-a  ", "A", "  projection-v1  ")];
    const built = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: required,
      promptSerializationVersion: "  prompt-v1  ",
      rendererRegistry,
    });
    expect(built.receipt.promptSerializationVersion).toBe("prompt-v1");
    expect(built.receipt.requiredRefs[0]!.refId).toBe("ref-a");
    expect(built.receipt.requiredRefs[0]!.projectionRendererVersion).toBe("projection-v1");
    expect(verifyEmergencyContextReceipt(built.finalPrompt, built.receipt, required, rendererRegistry)).toEqual({ ok: true });
  });

  it("fails closed for missing renderers and duplicate or blank identities", () => {
    expect(() => finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: [projection("a", "A", "missing")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    })).toThrow(/missing projection renderer/);
    expect(() => finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: [projection("a", "A"), projection("a", "B")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    })).toThrow(/duplicate/);
    expect(() => finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: [projection(" ", "A")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    })).toThrow(/non-blank/);
  });

  it("rejects post-compile projection mutations, including persisted JSON shapes", () => {
    const payload = structuredClone(projection("a", "A"));
    (payload.projectionPayload as { text: string }).text = "tampered";
    const source = structuredClone(projection("a", "A"));
    (source.sourceRevision as { revision: string }).revision = "tampered";
    const renderer = structuredClone(projection("a", "A"));
    (renderer as { projectionRendererVersion: string }).projectionRendererVersion = "json-v1";
    const persisted = JSON.parse(JSON.stringify(projection("a", "A"))) as FrozenRequiredProjection;
    (persisted.projectionPayload as { text: string }).text = "persisted-tamper";

    for (const requiredProjection of [payload, source, renderer, persisted]) {
      expect(() => finalizeEmergencyPrompt({
        promptPrefix: "",
        promptSuffix: "",
        requiredProjections: [requiredProjection],
        promptSerializationVersion: "prompt-v1",
        rendererRegistry,
      })).toThrow(/frozen required projection integrity mismatch/);
    }
  });

  it("rejects tampered source revision, payload, renderer version, and emitted hash", () => {
    const required = [projection("a", "A")];
    const built = finalizeEmergencyPrompt({
      promptPrefix: "prefix",
      promptSuffix: "suffix",
      requiredProjections: required,
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });

    const source = cloneReceipt(built.receipt);
    source.requiredRefs[0]!.sourceRevision.revision = "tampered";
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, source, required, rendererRegistry));

    const changedPayload = [{ ...required[0]!, projectionPayload: { text: "changed" } }];
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, built.receipt, changedPayload, rendererRegistry));

    const renderer = cloneReceipt(built.receipt);
    renderer.requiredRefs[0]!.projectionRendererVersion = "json-v1";
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, renderer, required, rendererRegistry));

    const emitted = cloneReceipt(built.receipt);
    emitted.requiredRefs[0]!.canonicalEmittedBytesHash = sha256Utf8("tampered");
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, emitted, required, rendererRegistry));
  });

  it("rejects tampered frames, byte ranges, prompt bytes, and final serialization", () => {
    const required = [projection("a", "A")];
    const built = finalizeEmergencyPrompt({
      promptPrefix: "prefix",
      promptSuffix: "suffix",
      requiredProjections: required,
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });

    const brokenFramePrompt = built.finalPrompt.replace(":BEGIN>>>", ":BROKEN>>>");
    const brokenFrameReceipt = cloneReceipt(built.receipt);
    brokenFrameReceipt.finalPromptHash = sha256Utf8(brokenFramePrompt);
    expectMismatch(verifyEmergencyContextReceipt(brokenFramePrompt, brokenFrameReceipt, required, rendererRegistry));

    const range = cloneReceipt(built.receipt);
    range.requiredRefs[0]!.byteStart += 1;
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, range, required, rendererRegistry));

    const outOfBounds = cloneReceipt(built.receipt);
    outOfBounds.requiredRefs[0]!.byteStart = Buffer.byteLength(built.finalPrompt) + 1;
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, outOfBounds, required, rendererRegistry));

    expectMismatch(verifyEmergencyContextReceipt(`${built.finalPrompt}!`, built.receipt, required, rendererRegistry));
    const serialization = cloneReceipt(built.receipt);
    serialization.promptSerializationVersion = "prompt-v2";
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, serialization, required, rendererRegistry));
  });

  it("rejects missing and extra required refs", () => {
    const required = [projection("a", "A"), projection("b", "B")];
    const built = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: required,
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, built.receipt, required.slice(0, 1), rendererRegistry));
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, built.receipt, [...required, projection("c", "C")], rendererRegistry));
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, built.receipt, [required[0]!, required[0]!], rendererRegistry));
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, built.receipt, required, {}));
  });

  it("rejects a stale extra reserved frame injected through the prefix", () => {
    const stale = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: [projection("b", "stale B")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    expect(() => finalizeEmergencyPrompt({
      promptPrefix: stale.finalPrompt,
      promptSuffix: "",
      requiredProjections: [projection("a", "current A")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    })).toThrow(/actual reserved frame identity set mismatch/);

    const current = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: [projection("a", "current A")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    const combinedPrompt = stale.finalPrompt + current.finalPrompt;
    const vulnerableReceipt = cloneReceipt(current.receipt);
    vulnerableReceipt.finalPromptHash = sha256Utf8(combinedPrompt);
    vulnerableReceipt.requiredRefs[0]!.byteStart += Buffer.byteLength(stale.finalPrompt, "utf8");
    expectMismatch(verifyEmergencyContextReceipt(
      combinedPrompt,
      vulnerableReceipt,
      [projection("a", "current A")],
      rendererRegistry,
    ));
  });

  it.each([
    ["malformed header", "<<<MUSES_REQUIRED_PROJECTION:not-a-frame:BEGIN>>>\ntext"],
    ["orphan footer", "<<<MUSES_REQUIRED_PROJECTION_END:phase-1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa>>>"],
    ["missing footer", "<<<MUSES_REQUIRED_PROJECTION:phase-1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:BEGIN>>>\ntext"],
    ["nested frame", "<<<MUSES_REQUIRED_PROJECTION:phase-1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:BEGIN>>>\n<<<MUSES_REQUIRED_PROJECTION:phase-1-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:BEGIN>>>\ntext"],
  ])("rejects reserved-frame parser case: %s", (_label, reservedPrefix) => {
    expect(() => finalizeEmergencyPrompt({
      promptPrefix: reservedPrefix,
      promptSuffix: "",
      requiredProjections: [projection("a", "A")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    })).toThrow(/reserved frame/);
  });

  it("rejects duplicate reserved frame identities", () => {
    const built = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: [projection("a", "A")],
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    const duplicatePrompt = built.finalPrompt + built.finalPrompt;
    const receipt = cloneReceipt(built.receipt);
    receipt.finalPromptHash = sha256Utf8(duplicatePrompt);
    expectMismatch(verifyEmergencyContextReceipt(
      duplicatePrompt,
      receipt,
      [projection("a", "A")],
      rendererRegistry,
    ));
  });

  it("rejects receipt schema corruption and projection hash tampering", () => {
    const required = [projection("a", "A")];
    const built = finalizeEmergencyPrompt({
      promptPrefix: "",
      promptSuffix: "",
      requiredProjections: required,
      promptSerializationVersion: "prompt-v1",
      rendererRegistry,
    });
    const malformed = cloneReceipt(built.receipt);
    malformed.requiredRefs[0]!.byteLength = 0;
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, malformed, required, rendererRegistry));

    const hash = cloneReceipt(built.receipt);
    hash.requiredRefs[0]!.projectionHash = sha256CanonicalJson({ text: "not A" } as JsonValue);
    expectMismatch(verifyEmergencyContextReceipt(built.finalPrompt, hash, required, rendererRegistry));
  });
});
