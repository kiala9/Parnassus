import {
  SynopsisWorksetSchema,
  normalizeSynopsisComparisonText,
  type ArchitectCodexEntries,
  type ArchitectOpeningContract,
  type SynopsisCoverageBasis,
  type SynopsisWorkset,
  type SynopsisWorksetItem,
  type StoryFrameDocumentV2,
  type VolumeMapVolumeV1,
} from "@muses/writing-contracts";
import { hashString } from "@muses/writing-core";

export const SYNOPSIS_WORKSET_COMPILER_VERSION = "synopsis-workset@3.0.0";

export interface SynopsisWorksetRevisionRefs {
  readonly book: string;
  readonly draft: string;
  readonly synopsis?: string;
  readonly instruction?: string;
}

export interface SynopsisWorksetSourceInput {
  readonly bookTitle: string;
  readonly titleRationale?: string;
  readonly currentSynopsis?: string;
  readonly instruction?: string;
  readonly storyFrameDocument: StoryFrameDocumentV2;
  readonly openingContract?: ArchitectOpeningContract;
  readonly openingVolume: VolumeMapVolumeV1;
  readonly codexEntries: ArchitectCodexEntries;
  readonly revisionRefs: SynopsisWorksetRevisionRefs;
}

export class SynopsisWorksetPreflightError extends Error {
  readonly code = "SYNOPSIS_WORKSET_MISSING_BASES";
  readonly missingBases: readonly SynopsisCoverageBasis[];

  constructor(missingBases: readonly SynopsisCoverageBasis[]) {
    super(
      `Synopsis Workset is missing legal support for: ${missingBases.join(", ")}`,
    );
    this.name = "SynopsisWorksetPreflightError";
    this.missingBases = Object.freeze([...missingBases]);
    Object.setPrototypeOf(this, SynopsisWorksetPreflightError.prototype);
  }
}

type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue };

function canonicalSerialize(value: CanonicalValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalSerialize(entry)).join(",")}]`;
  }
  const objectValue = value as { readonly [key: string]: CanonicalValue };
  return `{${Object.keys(objectValue)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalSerialize(objectValue[key]!)}`)
    .join(",")}}`;
}

function normalizedText(value: CanonicalValue): string {
  const raw = typeof value === "string" ? value : canonicalSerialize(value);
  return normalizeSynopsisComparisonText(raw);
}

const OPENING_PROMISE_ORDER: Readonly<Record<string, number>> = {
  "title-explanation": 0,
  crisis: 1,
  "cheat-mechanism": 2,
  "serial-hook": 3,
  "fanfic-anchor": 4,
};

function promiseBasis(
  kind: ArchitectOpeningContract["promises"][number]["kind"],
): readonly SynopsisCoverageBasis[] {
  switch (kind) {
    case "title-explanation":
      return ["titleExplanation"];
    case "crisis":
      return ["crisis"];
    case "cheat-mechanism":
      return ["cheatMechanism"];
    case "serial-hook":
      return ["hook"];
    case "fanfic-anchor":
      return [];
  }
}

function sourceRevisionRef(
  source: SynopsisWorksetItem["source"],
  refs: SynopsisWorksetRevisionRefs,
): string {
  if (source === "book-metadata") return refs.book;
  if (source === "synopsis") return refs.synopsis ?? refs.draft;
  if (source === "instruction") return refs.instruction ?? refs.book;
  return refs.draft;
}

function compareStableText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function makeItem(
  input: {
    readonly kind: SynopsisWorksetItem["kind"];
    readonly source: SynopsisWorksetItem["source"];
    readonly label: string;
    readonly path: string;
    readonly text: CanonicalValue;
    readonly coverageBases?: readonly SynopsisCoverageBasis[];
  },
  refs: SynopsisWorksetRevisionRefs,
): SynopsisWorksetItem | undefined {
  const text = normalizedText(input.text);
  if (text.length === 0) return undefined;
  const revisionRef = normalizeSynopsisComparisonText(
    sourceRevisionRef(input.source, refs),
  );
  const refDigest = hashString([
    SYNOPSIS_WORKSET_COMPILER_VERSION,
    revisionRef,
    input.path,
  ].join("\n"));
  return {
    ref: `synopsis:${input.kind}:${refDigest}`,
    kind: input.kind,
    source: input.source,
    label: normalizeSynopsisComparisonText(input.label),
    text,
    visibility: "public",
    coverageBases: [...(input.coverageBases ?? [])],
    provenance: {
      sourceRevisionRef: revisionRef,
      path: input.path,
    },
  };
}

type PublicCodexEntry = Readonly<Record<string, CanonicalValue>>;

function compactPublicCodexEntry(
  entry: ArchitectCodexEntries[number],
): PublicCodexEntry | undefined {
  const base: Record<string, CanonicalValue> = {
    kind: entry.kind,
    name: entry.name,
  };
  const description = normalizeSynopsisComparisonText(entry.description ?? "");
  if (description.length > 0) base.description = description;
  switch (entry.kind) {
    case "character": {
      const compact: Record<string, CanonicalValue> = {
        ...base,
        role: entry.data.role,
      };
      const surfaceMotivation = normalizeSynopsisComparisonText(
        entry.data.motivation?.surface ?? "",
      );
      if (surfaceMotivation.length > 0) {
        compact.surfaceMotivation = surfaceMotivation;
      }
      if (entry.data.weaknesses && entry.data.weaknesses.length > 0) {
        compact.weaknesses = entry.data.weaknesses;
      }
      return compact;
    }
    case "world_rule": {
      const compact: Record<string, CanonicalValue> = {
        ...base,
        ruleType: entry.data.ruleType,
        scope: entry.data.scope,
        constraints: entry.data.constraints,
      };
      const raw = normalizeSynopsisComparisonText(entry.data.raw ?? "");
      if (raw.length > 0) compact.raw = raw;
      return compact;
    }
    case "cheat": {
      const compact: Record<string, CanonicalValue> = {
        ...base,
        cheatType: entry.data.cheatType,
        abilities: entry.data.abilities,
        usageConstraints: entry.data.usageConstraints,
      };
      if (entry.data.sideEffects && entry.data.sideEffects.length > 0) {
        compact.sideEffects = entry.data.sideEffects;
      }
      return compact;
    }
    case "glossary":
      return { ...base, fields: entry.data.fields };
    case "secret":
      return undefined;
  }
}

function publicCodexItems(
  input: SynopsisWorksetSourceInput,
): readonly SynopsisWorksetItem[] {
  const referencesCodexEntry = (
    reference: string,
    entryId: string,
    entryIndex: number,
  ): boolean => reference === entryId
    || reference === `codex_entries.${entryId}`
    || reference === `codex_entries[${entryIndex}]`
    || reference === `codex_entries[${JSON.stringify(entryId)}]`;
  const referencedIds = new Set(
    input.codexEntries
      .filter((entry, entryIndex) =>
        input.openingContract?.promises.some((promise) =>
          promise.architectureRefs.some((reference) =>
            referencesCodexEntry(reference, entry.id, entryIndex),
          ),
        ) ?? false,
      )
      .map((entry) => entry.id),
  );
  const horizon = input.openingContract?.endChapter ?? 1;
  return [...input.codexEntries]
    .sort((left, right) => compareStableText(left.id, right.id))
    .flatMap((entry): SynopsisWorksetItem[] => {
      const currentlyEffective = (entry.status ?? "active") !== "archived"
        && (entry.revealChapter === undefined || entry.revealChapter <= horizon)
        && (
          entry.visibilityRange === undefined
          || (entry.visibilityRange[0] <= horizon && entry.visibilityRange[1] >= 1)
        );
      const selected = referencedIds.has(entry.id)
        || entry.kind === "cheat"
        || (entry.kind === "character" && entry.data.role === "protagonist");
      if (!currentlyEffective || !selected || entry.kind === "secret") return [];
      const compact = compactPublicCodexEntry(entry);
      if (!compact) return [];
      const item = makeItem({
        kind: "codex",
        source: "codex",
        label: `Codex: ${entry.name}`,
        path: `codex_entries[id=${JSON.stringify(entry.id)}]`,
        text: compact,
        coverageBases: entry.kind === "cheat" ? ["cheatMechanism"] : [],
      }, input.revisionRefs);
      return item ? [item] : [];
    });
}

function freezeWorkset(workset: SynopsisWorkset): SynopsisWorkset {
  for (const item of workset.items) {
    Object.freeze(item.coverageBases);
    Object.freeze(item.provenance);
    Object.freeze(item);
  }
  Object.freeze(workset.sourceRevisionRefs);
  Object.freeze(workset.items);
  return Object.freeze(workset);
}

export function compileSynopsisWorkset(
  input: SynopsisWorksetSourceInput,
): SynopsisWorkset {
  const revisionRefs = Object.values(input.revisionRefs)
    .map((ref) => normalizeSynopsisComparisonText(ref))
    .filter((ref) => ref.length > 0)
    .sort();
  const items: SynopsisWorksetItem[] = [];
  const push = (item: SynopsisWorksetItem | undefined): void => {
    if (item) items.push(item);
  };

  push(makeItem({
    kind: "book-title",
    source: "book-metadata",
    label: "书名",
    path: "book.title",
    text: input.bookTitle,
  }, input.revisionRefs));
  if (input.titleRationale !== undefined) {
    push(makeItem({
      kind: "title-rationale",
      source: "book-metadata",
      label: "书名理由",
      path: "book.titleRationale",
      text: input.titleRationale,
      coverageBases: ["titleExplanation"],
    }, input.revisionRefs));
  }

  for (const promise of [...(input.openingContract?.promises ?? [])].sort(
    (left, right) =>
      (OPENING_PROMISE_ORDER[left.kind] ?? Number.MAX_SAFE_INTEGER)
        - (OPENING_PROMISE_ORDER[right.kind] ?? Number.MAX_SAFE_INTEGER)
      || compareStableText(left.id, right.id),
  )) {
    const publicClaim = normalizeSynopsisComparisonText(promise.claim);
    if (publicClaim.length === 0) continue;
    push(makeItem({
      kind: "opening-promise",
      source: "opening-contract",
      label: `开篇承诺: ${promise.kind}`,
      path: `opening_contract.promises[id=${JSON.stringify(promise.id)}]`,
      text: {
        claim: publicClaim,
        kind: promise.kind,
      },
      coverageBases: promiseBasis(promise.kind),
    }, input.revisionRefs));
  }

  input.storyFrameDocument.cards.slice(0, 3).forEach((card, index) => {
    push(makeItem({
      kind: "story-frame",
      source: "story-frame",
      label: `Story Frame: ${card.id}`,
      path: `story_frame.cards[${index}]`,
      text: card,
      coverageBases: card.id === "conflict_stakes"
        ? ["crisis"]
        : card.id === "stage_layers"
          ? ["hook"]
          : [],
    }, input.revisionRefs));
  });

  push(makeItem({
    kind: "opening-volume",
    source: "opening-volume",
    label: `开篇卷: ${input.openingVolume.title}`,
    path: `volume_map.volumes[id=${JSON.stringify(input.openingVolume.id)}]`,
    text: {
      emotionalArc: input.openingVolume.emotionalArc,
      id: input.openingVolume.id,
      keyResults: input.openingVolume.keyResults,
      objective: input.openingVolume.objective,
      theme: input.openingVolume.theme,
      title: input.openingVolume.title,
    },
    coverageBases: ["crisis", "hook"],
  }, input.revisionRefs));

  items.push(...publicCodexItems(input));

  if (input.currentSynopsis !== undefined) {
    push(makeItem({
      kind: "current-synopsis",
      source: "synopsis",
      label: "当前简介",
      path: "synopsis.active",
      text: input.currentSynopsis,
    }, input.revisionRefs));
  }
  if (input.instruction !== undefined) {
    push(makeItem({
      kind: "author-instruction",
      source: "instruction",
      label: "作者本次 Must/Avoid",
      path: "instruction.current",
      text: input.instruction,
    }, input.revisionRefs));
  }

  const digestPayload: CanonicalValue = {
    compilerVersion: SYNOPSIS_WORKSET_COMPILER_VERSION,
    items: items as readonly CanonicalValue[],
    sourceRevisionRefs: revisionRefs,
  };
  const parsed = SynopsisWorksetSchema.parse({
    compilerVersion: SYNOPSIS_WORKSET_COMPILER_VERSION,
    sourceRevisionRefs: revisionRefs,
    worksetDigest: `sha256:${hashString(canonicalSerialize(digestPayload))}`,
    items,
  });
  return freezeWorkset(parsed);
}

const REQUIRED_BASES = [
  "titleExplanation",
  "crisis",
  "cheatMechanism",
  "hook",
] as const satisfies readonly SynopsisCoverageBasis[];

export function preflightSynopsisWorkset(workset: SynopsisWorkset): void {
  const parsed = SynopsisWorksetSchema.parse(workset);
  const supported = new Set(
    parsed.items
      .filter((item) => item.visibility === "public")
      .flatMap((item) => item.coverageBases),
  );
  const missing = REQUIRED_BASES.filter((basis) => !supported.has(basis));
  if (missing.length > 0) throw new SynopsisWorksetPreflightError(missing);
}
