/**
 * P9·CONTRACT REOPEN-2 — StoryFrame sentinel-v2 codec with exact source offsets.
 */
import {
  STORY_FRAME_CARD_FIELDS,
  STORY_FRAME_CARD_ORDER,
  StoryFrameDocumentV2Schema,
  StoryFramePartialDocumentSchema,
  type BookBibleFormatSourceMap,
  type SectionRepairResult,
  type StoryFrameCard,
  type StoryFrameCardId,
  type StoryFrameDocumentV2,
  type StoryFrameFieldName,
  type StoryFramePartialDocument,
  type StoryFrameSemanticTarget,
} from "@muses/writing-contracts";
import {
  FormatParseError,
  diagnostic,
  preprocessRepresentation,
  resultFromError,
  sourceRange,
  stableContentHash,
  successfulRepairResult,
} from "./common.js";

const CARD_OPEN = "---CARD---";
const CARD_END = "---END_CARD---";
const DOC_END = "---END_STORY_FRAME---";
const FIELD_END = "---END_FIELD---";

/** Normalize representation while retaining every normalized boundary's raw offset. */
function preprocessStoryFrameSource(source: string): {
  text: string;
  rawOffsets: number[];
} {
  let text = source;
  let rawOffsets = Array.from({ length: source.length + 1 }, (_, index) => index);

  if (text.startsWith("\uFEFF")) {
    text = text.slice(1);
    rawOffsets = rawOffsets.slice(1);
  }

  if (/\r/.test(text)) {
    let normalized = "";
    const normalizedOffsets = [rawOffsets[0] ?? 0];
    for (let index = 0; index < text.length;) {
      if (text[index] === "\r") {
        const width = text[index + 1] === "\n" ? 2 : 1;
        normalized += "\n";
        normalizedOffsets.push(rawOffsets[index + width] ?? source.length);
        index += width;
      } else {
        normalized += text[index]!;
        normalizedOffsets.push(rawOffsets[index + 1] ?? source.length);
        index += 1;
      }
    }
    text = normalized;
    rawOffsets = normalizedOffsets;
  }

  const lines = text.split("\n");
  const first = lines[0]?.trim() ?? "";
  const last = lines.at(-1)?.trim() ?? "";
  if (/^```[^`]*$/.test(first) && last === "```" && lines.length >= 2) {
    const contentStart = text.indexOf("\n") + 1;
    const contentEnd = text.lastIndexOf("\n");
    text = text.slice(contentStart, contentEnd);
    rawOffsets = rawOffsets.slice(contentStart, contentEnd + 1);
  }

  return { text, rawOffsets };
}

export interface ParsedStoryFrame {
  readonly document: StoryFrameDocumentV2 | StoryFramePartialDocument;
  readonly sourceMap: BookBibleFormatSourceMap;
  readonly canonical: string;
}

export function escapeStoryFrameNarrative(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/---/g, "\\-\\-\\-");
}

export function unescapeStoryFrameNarrative(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("\\-\\-\\-", i)) {
      out += "---";
      i += 5;
      continue;
    }
    if (text[i] === "\\" && i + 1 < text.length && text[i + 1] === "\\") {
      out += "\\";
      i += 1;
      continue;
    }
    out += text[i]!;
  }
  return out;
}

function fieldLines(card: StoryFrameCard): string[] {
  const id = card.id;
  const fields = STORY_FRAME_CARD_FIELDS[id];
  const lines: string[] = [CARD_OPEN, `id: ${id}`];
  for (const field of fields) {
    const raw = (card as Record<string, unknown>)[field];
    const body = Array.isArray(raw) ? raw.map(String).join("\n") : String(raw ?? "");
    lines.push(`---FIELD ${field}---`, escapeStoryFrameNarrative(body), FIELD_END);
  }
  lines.push(CARD_END, "");
  return lines;
}

export function encodeStoryFrameDocumentV2(doc: StoryFrameDocumentV2): string {
  const blocks = STORY_FRAME_CARD_ORDER.map((id) => {
    const card = doc.cards.find((c) => c.id === id);
    if (!card) throw new Error(`encodeStoryFrameDocumentV2 missing card ${id}`);
    return fieldLines(card).join("\n");
  });
  return `${blocks.join("\n")}${DOC_END}\n`;
}

/** Build a full card (empty string for missing fields — used only when all required fields present). */
function buildCard(
  cardId: StoryFrameCardId,
  fieldValues: Record<string, string>,
): StoryFrameCard {
  if (cardId === "theme_tone") {
    return {
      id: "theme_tone",
      theme: fieldValues.theme ?? "",
      tone: fieldValues.tone ?? "",
      emotionalPromise: fieldValues.emotionalPromise ?? "",
      protagonistDirection: fieldValues.protagonistDirection ?? "",
    };
  }
  if (cardId === "conflict_stakes") {
    const opponents = (fieldValues.opponentEntryIds ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      id: "conflict_stakes",
      coreConflict: fieldValues.coreConflict ?? "",
      stakes: fieldValues.stakes ?? "",
      protagonistEntryId: fieldValues.protagonistEntryId ?? "",
      opponentEntryIds: opponents,
    };
  }
  if (cardId === "stage_layers") {
    return {
      id: "stage_layers",
      frontstage: fieldValues.frontstage ?? "",
      backstage: fieldValues.backstage ?? "",
    };
  }
  return {
    id: "ending_objective",
    finalImage: fieldValues.finalImage ?? "",
    objective: fieldValues.objective ?? "",
  };
}

/** Partial card: only observed fields (no blank synthesis). */
function buildPartialCard(
  cardId: StoryFrameCardId,
  fieldValues: Record<string, string>,
): Partial<StoryFrameCard> & { id: StoryFrameCardId } {
  const base: Record<string, unknown> = { id: cardId };
  for (const [k, v] of Object.entries(fieldValues)) {
    if (cardId === "conflict_stakes" && k === "opponentEntryIds") {
      base[k] = v
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      base[k] = v;
    }
  }
  return base as Partial<StoryFrameCard> & { id: StoryFrameCardId };
}

function isBlankRequired(card: StoryFrameCard): string | null {
  if (card.id === "theme_tone") {
    for (const f of ["theme", "tone", "emotionalPromise", "protagonistDirection"] as const) {
      if (!card[f].trim()) return f;
    }
  } else if (card.id === "conflict_stakes") {
    if (!card.coreConflict.trim()) return "coreConflict";
    if (!card.stakes.trim()) return "stakes";
    if (!card.protagonistEntryId.trim()) return "protagonistEntryId";
    if (card.opponentEntryIds.length < 2) return "opponentEntryIds";
  } else if (card.id === "stage_layers") {
    if (!card.frontstage.trim()) return "frontstage";
    if (!card.backstage.trim()) return "backstage";
  } else {
    if (!card.finalImage.trim()) return "finalImage";
    if (!card.objective.trim()) return "objective";
  }
  return null;
}

/**
 * Parse with absolute offsets into the exact `text` string.
 * Every sourceMap entry satisfies text.slice(from,to) === encoded field body.
 */
export function parseStoryFrameDocumentV2(raw: string): ParsedStoryFrame {
  const pre = preprocessStoryFrameSource(raw);
  const text = pre.text;

  if (text.trimStart() !== text || (text.length > 0 && text[0] !== "-")) {
    // allow only exact start with CARD or whitespace-only empty
  }
  const firstCard = text.indexOf(CARD_OPEN);
  if (firstCard < 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("story_frame.missing_card", "story_frame missing ---CARD---"),
    ]);
  }
  if (text.slice(0, firstCard).trim() !== "") {
    throw new FormatParseError("invalid", [
      diagnostic("story_frame.preamble", "story_frame rejects preamble before ---CARD---"),
    ]);
  }
  const docEnd = text.lastIndexOf(DOC_END);
  const missingDocEnd = docEnd < 0;
  // Truncation at doc boundary: parse available content as partial (do not throw away cards).
  const endBound = missingDocEnd ? text.length : docEnd;
  if (!missingDocEnd && text.slice(docEnd + DOC_END.length).trim() !== "") {
    throw new FormatParseError("invalid", [
      diagnostic("story_frame.trailing", "story_frame rejects trailing text after doc end"),
    ]);
  }

  const cards: StoryFrameCard[] = [];
  const entries: BookBibleFormatSourceMap["entries"][number][] = [];
  /** Mid-card/field truncation only — not set for missing DOC_END alone. */
  let incompleteReason: string | undefined;
  let pos = firstCard;

  while (pos < endBound) {
    // skip whitespace between cards
    while (pos < endBound && (text[pos] === "\n" || text[pos] === " " || text[pos] === "\t")) {
      pos += 1;
    }
    if (pos >= endBound) break;
    if (!text.startsWith(CARD_OPEN, pos)) {
      const truncatedTail = text.slice(pos, endBound);
      if (CARD_OPEN.startsWith(truncatedTail) || DOC_END.startsWith(truncatedTail)) {
        incompleteReason = truncatedTail.length > 0
          ? "truncated at document/card sentinel"
          : "truncated between cards";
        break;
      }
      throw new FormatParseError("invalid", [
        diagnostic("story_frame.unexpected", "expected ---CARD--- or end"),
      ]);
    }
    pos += CARD_OPEN.length;
    if (text[pos] === "\n") pos += 1;

    // id line — truncation here keeps already-completed cards as typed partial.
    const idLineEnd = text.indexOf("\n", pos);
    if (idLineEnd < 0 || idLineEnd > endBound) {
      incompleteReason = "truncated at card id line";
      break;
    }
    const idLine = text.slice(pos, idLineEnd);
    if (!idLine.startsWith("id:")) {
      throw new FormatParseError("invalid", [
        diagnostic("story_frame.missing_id", "story_frame card missing id line"),
      ]);
    }
    const cardId = idLine.slice(3).trim() as StoryFrameCardId;
    if (!(STORY_FRAME_CARD_ORDER as readonly string[]).includes(cardId)) {
      throw new FormatParseError("invalid", [
        diagnostic("story_frame.bad_id", `invalid card id: ${cardId}`),
      ]);
    }
    const expectedIdx = cards.length;
    if (STORY_FRAME_CARD_ORDER[expectedIdx] !== cardId) {
      throw new FormatParseError("invalid", [
        diagnostic("story_frame.card_order", `card ${cardId} out of order at index ${expectedIdx}`),
      ]);
    }
    if (cards.some((c) => c.id === cardId)) {
      throw new FormatParseError("invalid", [
        diagnostic("story_frame.dup_card", `duplicate card ${cardId}`),
      ]);
    }
    pos = idLineEnd + 1;

    const expectedFields = STORY_FRAME_CARD_FIELDS[cardId];
    const fieldValues: Record<string, string> = {};
    let fieldIdx = 0;
    let cardComplete = false;

    while (pos < endBound) {
      if (text.startsWith(CARD_END, pos)) {
        pos += CARD_END.length;
        if (text[pos] === "\n") pos += 1;
        cardComplete = fieldIdx >= expectedFields.length;
        break;
      }
      // field open
      const fieldOpenMatch = text.slice(pos).match(/^---FIELD\s+(\S+)---\n/);
      if (!fieldOpenMatch) {
        // truncated mid-card
        incompleteReason = `truncated in card ${cardId}`;
        break;
      }
      const fieldName = fieldOpenMatch[1]!;
      const expectField = expectedFields[fieldIdx];
      if (!expectField || fieldName !== expectField) {
        if ((expectedFields as readonly string[]).includes(fieldName) && fieldIdx > 0) {
          throw new FormatParseError("invalid", [
            diagnostic(
              "story_frame.field_order",
              `field ${fieldName} out of order; expected ${expectField}`,
            ),
          ]);
        }
        if (!(expectedFields as readonly string[]).includes(fieldName)) {
          throw new FormatParseError("invalid", [
            diagnostic("story_frame.bad_field", `field ${fieldName} not allowed on ${cardId}`),
          ]);
        }
        throw new FormatParseError("invalid", [
          diagnostic("story_frame.field_order", `field ${fieldName} out of order`),
        ]);
      }
      if (fieldName in fieldValues) {
        throw new FormatParseError("invalid", [
          diagnostic("story_frame.dup_field", `duplicate field ${fieldName}`),
        ]);
      }
      pos += fieldOpenMatch[0].length;
      const bodyStart = pos;
      const endFieldPos = text.indexOf(`\n${FIELD_END}`, pos - 1);
      // FIELD_END may be immediately after body; search carefully
      let bodyEnd = text.indexOf(FIELD_END, pos);
      if (bodyEnd < 0 || bodyEnd > endBound) {
        incompleteReason = `missing END_FIELD for ${fieldName}`;
        // capture partial body
        fieldValues[fieldName] = unescapeStoryFrameNarrative(text.slice(bodyStart, endBound));
        break;
      }
      // body is [bodyStart, bodyEnd) possibly ending with newline before END_FIELD
      let rawBody = text.slice(bodyStart, bodyEnd);
      if (rawBody.endsWith("\n")) {
        // keep body range as encoded slice without trailing newline before END_FIELD marker line
        // Standard encode puts body then \n then END_FIELD
        bodyEnd = bodyStart + rawBody.length - 1;
        rawBody = text.slice(bodyStart, bodyEnd);
      }
      // Prefer exact: body is between field open newline and the line with END_FIELD
      // Recompute: from bodyStart to the character before \n---END_FIELD--- or ---END_FIELD---
      const endTokenAt = text.indexOf(FIELD_END, pos);
      let exactBodyEnd = endTokenAt;
      if (endTokenAt > bodyStart && text[endTokenAt - 1] === "\n") {
        exactBodyEnd = endTokenAt - 1;
      }
      const encodedBody = text.slice(bodyStart, exactBodyEnd);
      fieldValues[fieldName] = unescapeStoryFrameNarrative(encodedBody);
      entries.push({
        target: {
          section: "story_frame",
          cardId,
          field: fieldName,
        } as StoryFrameSemanticTarget,
        range: sourceRange(
          raw,
          pre.rawOffsets[bodyStart] ?? raw.length,
          pre.rawOffsets[exactBodyEnd] ?? raw.length,
        ),
      });
      // verify invariant
      if (text.slice(bodyStart, exactBodyEnd) !== encodedBody) {
        throw new Error("internal offset bug");
      }
      pos = endTokenAt + FIELD_END.length;
      if (text[pos] === "\n") pos += 1;
      fieldIdx += 1;
    }

    if (incompleteReason) {
      // partial current card with only observed fields
      cards.push(buildPartialCard(cardId, fieldValues) as StoryFrameCard);
      break;
    }
    if (!cardComplete) {
      incompleteReason = fieldIdx < expectedFields.length
        ? `incomplete fields on ${cardId}`
        : `missing END_CARD for ${cardId}`;
      cards.push(buildPartialCard(cardId, fieldValues) as StoryFrameCard);
      break;
    }
    const card = buildCard(cardId, fieldValues);
    const blank = isBlankRequired(card);
    if (blank) {
      throw new FormatParseError("invalid", [
        diagnostic("story_frame.blank_field", `blank required field ${blank} on ${cardId}`),
      ]);
    }
    // re-validate opponent min 2 via schema later
    cards.push(card);
  }

  if (cards.some((c, i) => c.id !== STORY_FRAME_CARD_ORDER[i])) {
    throw new FormatParseError("invalid", [
      diagnostic("story_frame.card_order", "cards out of global order"),
    ]);
  }

  const sourceMap: BookBibleFormatSourceMap = {
    contentHash: stableContentHash(raw),
    entries,
  };

  if (cards.length === 4 && !incompleteReason && !missingDocEnd) {
    const document = StoryFrameDocumentV2Schema.parse({
      schemaVersion: 2,
      cards: cards as StoryFrameDocumentV2["cards"],
    });
    return {
      document,
      sourceMap,
      canonical: encodeStoryFrameDocumentV2(document),
    };
  }

  // Partial: cards already use buildPartialCard for incomplete; strip empty strings
  // from full cards if missingDocEnd after complete parse of all four.
  const observed = cards.map((card) => {
    const out: Record<string, unknown> = { id: card.id };
    for (const [k, v] of Object.entries(card)) {
      if (k === "id") continue;
      if (typeof v === "string" && v === "") continue;
      if (Array.isArray(v) && v.length === 0) continue;
      out[k] = v;
    }
    return out;
  });

  const partial: StoryFramePartialDocument = StoryFramePartialDocumentSchema.parse({
    schemaVersion: 2,
    incomplete: true,
    cards: observed,
  });
  void incompleteReason;
  void missingDocEnd;
  return { document: partial, sourceMap, canonical: "" };
}

export function repairStoryFrameSection(
  raw: string,
): SectionRepairResult<StoryFrameDocumentV2 | StoryFramePartialDocument> {
  const pre = preprocessRepresentation(raw);
  try {
    const parsed = parseStoryFrameDocumentV2(raw);
    if ("incomplete" in parsed.document && parsed.document.incomplete) {
      // Preserve parsed sourceMap (card-field checkpoints) for partial repair.
      return resultFromError(
        raw,
        new FormatParseError("needs_input", [
          diagnostic("story_frame.incomplete", "story_frame document incomplete"),
        ]),
        pre.operations,
        parsed.document,
        parsed.sourceMap,
      );
    }
    return successfulRepairResult({
      source: raw,
      canonical: parsed.canonical,
      document: parsed.document,
      sourceMap: parsed.sourceMap,
      operations: [...pre.operations],
    });
  } catch (e) {
    if (e instanceof FormatParseError) {
      return resultFromError(raw, e, pre.operations);
    }
    return resultFromError(
      raw,
      new FormatParseError("invalid", [
        diagnostic("story_frame.parse", e instanceof Error ? e.message : String(e)),
      ]),
      pre.operations,
    );
  }
}
