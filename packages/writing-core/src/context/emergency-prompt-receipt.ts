import {
  EmergencyContextReceiptSchema,
  RevisionRefSchema,
  type EmergencyContextReceipt,
  type EmergencyContextReceiptRequiredRef,
  type RevisionRef,
  type Sha256,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Bytes,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";

export interface FrozenRequiredProjection {
  readonly refId: string;
  readonly sourceRevision: Readonly<RevisionRef>;
  readonly projectionPayload: JsonValue;
  readonly projectionRendererVersion: string;
}

export type ProjectionRenderer = (payload: JsonValue) => string;
export type ProjectionRendererRegistry = Readonly<Record<string, ProjectionRenderer>>;

export interface FinalizeEmergencyPromptInput {
  readonly promptPrefix: string;
  readonly promptSuffix: string;
  readonly requiredProjections: ReadonlyArray<FrozenRequiredProjection>;
  readonly promptSerializationVersion: string;
  readonly rendererRegistry: ProjectionRendererRegistry;
}

export interface FinalizedEmergencyPrompt {
  readonly finalPrompt: string;
  readonly receipt: EmergencyContextReceipt;
}

export type EmergencyReceiptVerificationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "EMERGENCY_RECEIPT_MISMATCH";
      readonly reason: string;
    };

interface NormalizedProjection {
  readonly refId: string;
  readonly sourceRevision: RevisionRef;
  readonly projectionPayload: JsonValue;
  readonly projectionRendererVersion: string;
  readonly projectionHash: Sha256;
}

interface RenderedProjection extends NormalizedProjection {
  readonly rendered: string;
  readonly emittedHash: Sha256;
  readonly framedSegmentId: string;
  readonly frameHeader: string;
  readonly frameFooter: string;
}

const BEGIN = "<<<MUSES_REQUIRED_PROJECTION";
const END = "<<<MUSES_REQUIRED_PROJECTION_END";

function nonBlank(value: string, label: string): string {
  if (value.trim().length === 0) throw new TypeError(`${label} must be non-blank`);
  return value;
}

function deepFreeze(value: JsonValue): JsonValue {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function normalizeProjections(
  projections: ReadonlyArray<FrozenRequiredProjection>,
): ReadonlyArray<NormalizedProjection> {
  const seen = new Set<string>();
  const normalized = projections.map((projection, index) => {
    const refId = nonBlank(projection.refId, `requiredProjections[${index}].refId`);
    if (seen.has(refId)) throw new TypeError(`duplicate required projection refId: ${refId}`);
    seen.add(refId);
    const projectionRendererVersion = nonBlank(
      projection.projectionRendererVersion,
      `requiredProjections[${index}].projectionRendererVersion`,
    );
    const sourceRevision = RevisionRefSchema.parse(projection.sourceRevision);
    const canonicalPayload = canonicalJsonStringify(projection.projectionPayload);
    const projectionPayload = deepFreeze(JSON.parse(canonicalPayload) as JsonValue);
    return {
      refId,
      sourceRevision,
      projectionPayload,
      projectionRendererVersion,
      projectionHash: sha256Utf8(canonicalPayload),
    };
  });
  return normalized.sort((left, right) =>
    left.refId < right.refId ? -1 : left.refId > right.refId ? 1 : 0,
  );
}

function renderProjection(
  projection: NormalizedProjection,
  promptSerializationVersion: string,
  registry: ProjectionRendererRegistry,
): RenderedProjection {
  const renderer = Object.prototype.hasOwnProperty.call(
    registry,
    projection.projectionRendererVersion,
  )
    ? registry[projection.projectionRendererVersion]
    : undefined;
  if (typeof renderer !== "function") {
    throw new TypeError(
      `missing projection renderer: ${projection.projectionRendererVersion} for ${projection.refId}`,
    );
  }
  const rendered = renderer(projection.projectionPayload);
  if (typeof rendered !== "string") {
    throw new TypeError(`projection renderer returned non-string for ${projection.refId}`);
  }
  if (Buffer.byteLength(rendered, "utf8") === 0) {
    throw new TypeError(`projection renderer returned empty bytes for ${projection.refId}`);
  }
  const emittedHash = sha256Utf8(rendered);
  const frameIdentity = sha256CanonicalJson({
    promptSerializationVersion,
    refId: projection.refId,
    sourceRevision: projection.sourceRevision,
    projectionHash: projection.projectionHash,
    projectionRendererVersion: projection.projectionRendererVersion,
  });
  const framedSegmentId = `phase-1-${frameIdentity.slice("sha256:".length)}`;
  return {
    ...projection,
    rendered,
    emittedHash,
    framedSegmentId,
    frameHeader: `${BEGIN}:${framedSegmentId}:BEGIN>>>\n`,
    frameFooter: `\n${END}:${framedSegmentId}>>>`,
  };
}

function requiredRefSetHash(projections: ReadonlyArray<NormalizedProjection>): Sha256 {
  return sha256CanonicalJson(
    projections.map(({ refId, sourceRevision }) => ({ refId, sourceRevision })),
  );
}

function injectedSetHash(projections: ReadonlyArray<RenderedProjection>): Sha256 {
  return sha256CanonicalJson(
    projections.map((projection) => ({
      refId: projection.refId,
      sourceRevision: projection.sourceRevision,
      projectionHash: projection.projectionHash,
      projectionRendererVersion: projection.projectionRendererVersion,
      canonicalEmittedBytesHash: projection.emittedHash,
      framedSegmentId: projection.framedSegmentId,
    })),
  );
}

export function finalizeEmergencyPrompt(
  input: FinalizeEmergencyPromptInput,
): FinalizedEmergencyPrompt {
  const promptSerializationVersion = nonBlank(
    input.promptSerializationVersion,
    "promptSerializationVersion",
  );
  const normalized = normalizeProjections(input.requiredProjections);
  const rendered = normalized.map((projection) =>
    renderProjection(projection, promptSerializationVersion, input.rendererRegistry),
  );

  let finalPrompt = input.promptPrefix;
  const requiredRefs: EmergencyContextReceiptRequiredRef[] = [];
  for (const projection of rendered) {
    finalPrompt += projection.frameHeader;
    const byteStart = Buffer.byteLength(finalPrompt, "utf8");
    finalPrompt += projection.rendered;
    const byteLength = Buffer.byteLength(projection.rendered, "utf8");
    finalPrompt += projection.frameFooter;
    requiredRefs.push({
      refId: projection.refId,
      sourceRevision: projection.sourceRevision,
      projectionHash: projection.projectionHash,
      projectionRendererVersion: projection.projectionRendererVersion,
      canonicalEmittedBytesHash: projection.emittedHash,
      framedSegmentId: projection.framedSegmentId,
      byteStart,
      byteLength,
      finalPromptSpanHash: projection.emittedHash,
    });
  }
  finalPrompt += input.promptSuffix;

  const receipt = EmergencyContextReceiptSchema.parse({
    promptSerializationVersion,
    requiredRefSetHash: requiredRefSetHash(normalized),
    injectedRequiredProjectionSetHash: injectedSetHash(rendered),
    finalPromptHash: sha256Utf8(finalPrompt),
    requiredRefs,
  });
  return { finalPrompt, receipt };
}

function mismatch(reason: string): EmergencyReceiptVerificationResult {
  return { ok: false, code: "EMERGENCY_RECEIPT_MISMATCH", reason };
}

function sameRevision(left: RevisionRef, right: RevisionRef): boolean {
  return canonicalJsonStringify(left) === canonicalJsonStringify(right);
}

export function verifyEmergencyContextReceipt(
  finalPrompt: string | Uint8Array,
  receiptInput: EmergencyContextReceipt,
  requiredProjections: ReadonlyArray<FrozenRequiredProjection>,
  rendererRegistry: ProjectionRendererRegistry,
): EmergencyReceiptVerificationResult {
  const parsed = EmergencyContextReceiptSchema.safeParse(receiptInput);
  if (!parsed.success) return mismatch("receipt schema invalid");
  const receipt = parsed.data;

  let normalized: ReadonlyArray<NormalizedProjection>;
  let rendered: ReadonlyArray<RenderedProjection>;
  try {
    normalized = normalizeProjections(requiredProjections);
    rendered = normalized.map((projection) =>
      renderProjection(projection, receipt.promptSerializationVersion, rendererRegistry),
    );
  } catch {
    return mismatch("required projection or renderer invalid");
  }

  const promptBytes =
    typeof finalPrompt === "string" ? Buffer.from(finalPrompt, "utf8") : Buffer.from(finalPrompt);
  const promptHash = sha256Bytes(promptBytes);
  if (promptHash !== receipt.finalPromptHash) return mismatch("final prompt hash mismatch");
  if (requiredRefSetHash(normalized) !== receipt.requiredRefSetHash) {
    return mismatch("required ref set hash mismatch");
  }
  if (injectedSetHash(rendered) !== receipt.injectedRequiredProjectionSetHash) {
    return mismatch("injected required projection set hash mismatch");
  }
  if (receipt.requiredRefs.length !== rendered.length) {
    return mismatch("required projection count mismatch");
  }

  const receiptByRef = new Map(receipt.requiredRefs.map((entry) => [entry.refId, entry]));
  for (const projection of rendered) {
    const entry = receiptByRef.get(projection.refId);
    if (!entry) return mismatch(`missing receipt projection: ${projection.refId}`);
    if (!sameRevision(entry.sourceRevision, projection.sourceRevision)) {
      return mismatch(`source revision mismatch: ${projection.refId}`);
    }
    if (entry.projectionHash !== projection.projectionHash) {
      return mismatch(`projection hash mismatch: ${projection.refId}`);
    }
    if (entry.projectionRendererVersion !== projection.projectionRendererVersion) {
      return mismatch(`renderer version mismatch: ${projection.refId}`);
    }
    if (entry.framedSegmentId !== projection.framedSegmentId) {
      return mismatch(`frame identity mismatch: ${projection.refId}`);
    }
    if (entry.canonicalEmittedBytesHash !== projection.emittedHash) {
      return mismatch(`emitted bytes hash mismatch: ${projection.refId}`);
    }
    const end = entry.byteStart + entry.byteLength;
    if (end > promptBytes.length) return mismatch(`byte range out of bounds: ${projection.refId}`);
    const span = promptBytes.subarray(entry.byteStart, end);
    const spanHash = sha256Bytes(span);
    if (spanHash !== entry.finalPromptSpanHash) {
      return mismatch(`final prompt span hash mismatch: ${projection.refId}`);
    }
    if (!span.equals(Buffer.from(projection.rendered, "utf8"))) {
      return mismatch(`rendered bytes mismatch: ${projection.refId}`);
    }

    const header = Buffer.from(projection.frameHeader, "utf8");
    const footer = Buffer.from(projection.frameFooter, "utf8");
    const frameStart = entry.byteStart - header.length;
    const frameEnd = end + footer.length;
    if (frameStart < 0 || frameEnd > promptBytes.length) {
      return mismatch(`declared frame out of bounds: ${projection.refId}`);
    }
    const expectedFrame = Buffer.concat([header, Buffer.from(projection.rendered, "utf8"), footer]);
    if (!promptBytes.subarray(frameStart, frameEnd).equals(expectedFrame)) {
      return mismatch(`declared range does not belong to frame: ${projection.refId}`);
    }
    if (
      promptBytes.indexOf(expectedFrame) !== frameStart ||
      promptBytes.indexOf(expectedFrame, frameStart + 1) !== -1
    ) {
      return mismatch(`frame occurrence is not unique: ${projection.refId}`);
    }
  }

  const ranges = receipt.requiredRefs
    .map((entry) => ({ start: entry.byteStart, end: entry.byteStart + entry.byteLength }))
    .sort((left, right) => left.start - right.start);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index]!.start < ranges[index - 1]!.end) return mismatch("projection byte ranges overlap");
  }
  return { ok: true };
}
