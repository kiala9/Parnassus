import {
  EmergencyContextReceiptSchema,
  RevisionRefSchema,
  Sha256Schema,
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
  /** Compilation-time pin over identity, source revision, payload, and renderer. */
  readonly frozenProjectionHash: Sha256;
}

export type UnpinnedRequiredProjection = Omit<
  FrozenRequiredProjection,
  "frozenProjectionHash"
>;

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
  readonly frozenProjectionHash: Sha256;
}

interface RenderedProjection extends NormalizedProjection {
  readonly rendered: string;
  readonly emittedHash: Sha256;
  readonly framedSegmentId: string;
  readonly frameHeader: string;
  readonly frameFooter: string;
}

interface DiscoveredFrame {
  readonly framedSegmentId: string;
  readonly byteStart: number;
  readonly byteLength: number;
}

const BEGIN = "<<<MUSES_REQUIRED_PROJECTION";
const END = "<<<MUSES_REQUIRED_PROJECTION_END";
const RESERVED_MARKER_BYTES = Buffer.from(BEGIN, "ascii");
const END_MARKER_BYTES = Buffer.from(END, "ascii");
const MARKER_TERMINATOR_BYTES = Buffer.from(">>>", "ascii");
const FRAME_ID_PATTERN = /^phase-1-[0-9a-f]{64}$/;
const HEADER_PATTERN = /^<<<MUSES_REQUIRED_PROJECTION:(phase-1-[0-9a-f]{64}):BEGIN>>>\n$/;
const FOOTER_PATTERN = /^<<<MUSES_REQUIRED_PROJECTION_END:(phase-1-[0-9a-f]{64})>>>$/;

function nonBlank(value: string, label: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) throw new TypeError(`${label} must be non-blank`);
  return normalized;
}

function scanReservedFrames(promptBytes: Buffer): ReadonlyArray<DiscoveredFrame> {
  const frames: DiscoveredFrame[] = [];
  const seen = new Set<string>();
  let open:
    | {
        readonly framedSegmentId: string;
        readonly byteStart: number;
      }
    | undefined;
  let cursor = 0;

  while (cursor < promptBytes.length) {
    const markerStart = promptBytes.indexOf(RESERVED_MARKER_BYTES, cursor);
    if (markerStart === -1) break;

    if (promptBytes.subarray(markerStart, markerStart + END_MARKER_BYTES.length).equals(END_MARKER_BYTES)) {
      const markerEnd = promptBytes.indexOf(MARKER_TERMINATOR_BYTES, markerStart);
      if (markerEnd === -1) throw new TypeError("malformed reserved frame footer");
      const footerEnd = markerEnd + 3;
      const footer = promptBytes.subarray(markerStart, footerEnd).toString("utf8");
      const match = FOOTER_PATTERN.exec(footer);
      if (!match || !FRAME_ID_PATTERN.test(match[1]!)) {
        throw new TypeError("malformed reserved frame footer");
      }
      if (!open) throw new TypeError("reserved frame footer has no opening header");
      if (match[1] !== open.framedSegmentId) {
        throw new TypeError("reserved frame footer identity mismatch");
      }
      if (markerStart === 0 || promptBytes[markerStart - 1] !== 0x0a) {
        throw new TypeError("reserved frame footer is missing its framing newline");
      }
      const contentEnd = markerStart - 1;
      if (contentEnd < open.byteStart) throw new TypeError("reserved frame has invalid byte bounds");
      frames.push({
        framedSegmentId: open.framedSegmentId,
        byteStart: open.byteStart,
        byteLength: contentEnd - open.byteStart,
      });
      open = undefined;
      cursor = footerEnd;
      continue;
    }

    const lineEnd = promptBytes.indexOf(0x0a, markerStart);
    if (lineEnd === -1) throw new TypeError("malformed reserved frame header");
    const header = promptBytes.subarray(markerStart, lineEnd + 1).toString("utf8");
    const match = HEADER_PATTERN.exec(header);
    if (!match || !FRAME_ID_PATTERN.test(match[1]!)) {
      throw new TypeError("malformed reserved frame header");
    }
    if (open) throw new TypeError("nested reserved frame header");
    const framedSegmentId = match[1]!;
    if (seen.has(framedSegmentId)) throw new TypeError("duplicate reserved frame identity");
    seen.add(framedSegmentId);
    open = { framedSegmentId, byteStart: lineEnd + 1 };
    cursor = lineEnd + 1;
  }

  if (open) throw new TypeError("reserved frame is missing its footer");
  return frames;
}

function assertCanonicalFrameOrder(
  discovered: ReadonlyArray<DiscoveredFrame>,
  expectedIds: ReadonlyArray<string>,
): void {
  if (discovered.some((frame, index) => frame.framedSegmentId !== expectedIds[index])) {
    throw new TypeError("actual reserved frame order mismatch");
  }
}

function assertExactFrameIdentitySet(
  discovered: ReadonlyArray<DiscoveredFrame>,
  expectedIds: ReadonlyArray<string>,
): void {
  const actual = discovered.map((frame) => frame.framedSegmentId).sort();
  const expected = [...expectedIds].sort();
  if (
    actual.length !== expected.length ||
    actual.some((framedSegmentId, index) => framedSegmentId !== expected[index])
  ) {
    throw new TypeError("actual reserved frame identity set mismatch");
  }
}

function deepFreeze(value: JsonValue): JsonValue {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Compilation-time identity pin. The value survives serialization and is
 * independently recomputed before finalization/verification, so checkpoint
 * payloads cannot be modified and re-attested under the old source revision.
 */
export function frozenRequiredProjectionHash(
  projection: UnpinnedRequiredProjection,
): Sha256 {
  const refId = nonBlank(projection.refId, "projection.refId");
  const projectionRendererVersion = nonBlank(
    projection.projectionRendererVersion,
    "projection.projectionRendererVersion",
  );
  const sourceRevision = RevisionRefSchema.parse(projection.sourceRevision);
  const projectionPayload = JSON.parse(
    canonicalJsonStringify(projection.projectionPayload),
  ) as JsonValue;
  return sha256CanonicalJson({
    refId,
    sourceRevision,
    projectionPayload,
    projectionRendererVersion,
  });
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
    const frozenProjectionHash = Sha256Schema.parse(projection.frozenProjectionHash);
    const expectedFrozenProjectionHash = frozenRequiredProjectionHash({
      refId,
      sourceRevision,
      projectionPayload,
      projectionRendererVersion,
    });
    if (frozenProjectionHash !== expectedFrozenProjectionHash) {
      throw new TypeError(`frozen required projection integrity mismatch: ${refId}`);
    }
    return {
      refId,
      sourceRevision,
      projectionPayload,
      projectionRendererVersion,
      projectionHash: sha256Utf8(canonicalPayload),
      frozenProjectionHash,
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

export function phase1RequiredRefSetHash(
  projections: ReadonlyArray<Pick<NormalizedProjection, "refId" | "sourceRevision">>,
): Sha256 {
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

  const discovered = scanReservedFrames(Buffer.from(finalPrompt, "utf8"));
  assertExactFrameIdentitySet(
    discovered,
    rendered.map((projection) => projection.framedSegmentId),
  );
  assertCanonicalFrameOrder(
    discovered,
    rendered.map((projection) => projection.framedSegmentId),
  );

  const receipt = EmergencyContextReceiptSchema.parse({
    promptSerializationVersion,
    requiredRefSetHash: phase1RequiredRefSetHash(normalized),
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
  let discovered: ReadonlyArray<DiscoveredFrame>;
  try {
    discovered = scanReservedFrames(promptBytes);
    assertExactFrameIdentitySet(
      discovered,
      rendered.map((projection) => projection.framedSegmentId),
    );
    assertExactFrameIdentitySet(
      discovered,
      receipt.requiredRefs.map((entry) => entry.framedSegmentId),
    );
    assertCanonicalFrameOrder(
      discovered,
      rendered.map((projection) => projection.framedSegmentId),
    );
  } catch (error) {
    return mismatch(
      `reserved frame verification failed: ${error instanceof Error ? error.message : "unknown"}`,
    );
  }
  if (phase1RequiredRefSetHash(normalized) !== receipt.requiredRefSetHash) {
    return mismatch("required ref set hash mismatch");
  }
  if (injectedSetHash(rendered) !== receipt.injectedRequiredProjectionSetHash) {
    return mismatch("injected required projection set hash mismatch");
  }
  if (receipt.requiredRefs.length !== rendered.length) {
    return mismatch("required projection count mismatch");
  }

  const receiptByRef = new Map(receipt.requiredRefs.map((entry) => [entry.refId, entry]));
  const discoveredById = new Map(discovered.map((frame) => [frame.framedSegmentId, frame]));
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
    const discoveredFrame = discoveredById.get(projection.framedSegmentId);
    if (!discoveredFrame) return mismatch(`missing actual frame: ${projection.refId}`);
    if (
      discoveredFrame.byteStart !== entry.byteStart ||
      discoveredFrame.byteLength !== entry.byteLength
    ) {
      return mismatch(`actual frame byte range mismatch: ${projection.refId}`);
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
