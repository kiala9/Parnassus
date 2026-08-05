import {
  SynopsisWorksetSchema,
  normalizeSynopsisComparisonText,
  type ArchitectCodexEntries,
  type ArchitectOpeningContract,
  type HookDocumentV1,
  type SynopsisCoverageBasis,
  type SynopsisWorkset,
  type SynopsisWorksetItem,
  type StoryFrameDocumentV2,
  type VolumeMapVolumeV1,
} from "@muses/writing-contracts";
import { hashString } from "@muses/writing-core";

export const SYNOPSIS_WORKSET_COMPILER_VERSION = "synopsis-workset@3.1.0";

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
  readonly pendingHooks?: readonly HookDocumentV1[];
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

interface ArchitectureSource {
  readonly item: SynopsisWorksetItem;
  readonly matches: (reference: string) => boolean;
  readonly disclosable: boolean;
}

function normalizedArchitectureRef(reference: string): string {
  return normalizeSynopsisComparisonText(reference).replace(/\s+/g, "");
}

function storyFrameReferenceMatches(
  reference: string,
  card: StoryFrameDocumentV2["cards"][number],
  index: number,
): boolean {
  const ref = normalizedArchitectureRef(reference);
  if (!ref.startsWith("story_frame")) return false;
  const cardPrefixes = [
    `story_frame.cards[${index}]`,
    `story_frame.cards.${card.id}`,
    `story_frame.${card.id}`,
  ];
  const prefix = cardPrefixes.find((candidate) =>
    ref === candidate || ref.startsWith(`${candidate}.`)
  );
  if (!prefix) return false;
  if (ref === prefix) return true;
  const field = ref.slice(prefix.length + 1).split(".")[0];
  return Object.keys(card).includes(field ?? "");
}

function openingVolumeReferenceMatches(
  reference: string,
  volume: VolumeMapVolumeV1,
): boolean {
  const ref = normalizedArchitectureRef(reference);
  if (!ref.startsWith("volume_map")) return false;
  return ref === "volume_map"
    || ref.includes("volumes[0]")
    || ref.includes(`volumes.${volume.id}`)
    || ref.includes(`volumes[id=${JSON.stringify(volume.id)}]`)
    || Object.keys(volume).some((field) => field !== "id" && ref.endsWith(`.${field}`));
}

function codexReferenceMatches(
  reference: string,
  entry: ArchitectCodexEntries[number],
  entryIndex: number,
): boolean {
  const ref = normalizedArchitectureRef(reference);
  return ref === entry.id
    || ref === `codex_entries.${entry.id}`
    || ref === `codex_entries[${entryIndex}]`
    || ref === `codex_entries[${JSON.stringify(entry.id)}]`
    || (ref === "codex_entries.cheat" && entry.kind === "cheat");
}

function pendingHookReferenceMatches(reference: string, hook: HookDocumentV1): boolean {
  const ref = normalizedArchitectureRef(reference);
  return ref === `pending_hooks.${hook.id}`
    || ref === `pending_hooks[${JSON.stringify(hook.id)}]`
    || ref === `pending_hooks[id=${JSON.stringify(hook.id)}]`;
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
  const referencedIds = new Set(
    input.codexEntries
      .filter((entry, entryIndex) =>
        input.openingContract?.promises.some((promise) =>
          promise.architectureRefs.some((reference) =>
            codexReferenceMatches(reference, entry, entryIndex),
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
  const architectureSources: ArchitectureSource[] = [];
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

  input.storyFrameDocument.cards.forEach((card, index) => {
    const item = makeItem({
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
    }, input.revisionRefs);
    if (item) {
      architectureSources.push({
        item,
        matches: (reference) => storyFrameReferenceMatches(reference, card, index),
        disclosable: index < 3,
      });
    }
  });

  const openingVolumeItem = makeItem({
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
  }, input.revisionRefs);
  if (openingVolumeItem) {
    architectureSources.push({
      item: openingVolumeItem,
      matches: (reference) => openingVolumeReferenceMatches(reference, input.openingVolume),
      disclosable: true,
    });
  }

  const publicCodex = publicCodexItems(input);
  for (const item of publicCodex) {
    const entryIndex = input.codexEntries.findIndex((entry) =>
      item.provenance.path.includes(JSON.stringify(entry.id))
    );
    const entry = input.codexEntries[entryIndex];
    if (entry) {
      architectureSources.push({
        item,
        matches: (reference) => codexReferenceMatches(reference, entry, entryIndex),
        disclosable: true,
      });
    }
  }

  const referencedHookIds = new Set(
    (input.openingContract?.promises ?? []).flatMap((promise) =>
      (input.pendingHooks ?? [])
        .filter((hook) => promise.architectureRefs.some((reference) =>
          pendingHookReferenceMatches(reference, hook)
        ))
        .map((hook) => hook.id)
    ),
  );
  for (const hook of [...(input.pendingHooks ?? [])]
    .filter((item) => referencedHookIds.has(item.id))
    .sort((left, right) => compareStableText(left.id, right.id))) {
    const item = makeItem({
      kind: "pending-hook",
      source: "pending-hooks",
      label: `伏笔: ${hook.description}`,
      path: `pending_hooks[id=${JSON.stringify(hook.id)}]`,
      text: {
        description: hook.description,
        expectedPayoff: hook.expectedPayoff,
        id: hook.id,
        payoffTiming: hook.payoffTiming,
      },
      coverageBases: ["hook"],
    }, input.revisionRefs);
    if (item) {
      architectureSources.push({
        item,
        matches: (reference) => pendingHookReferenceMatches(reference, hook),
        disclosable: true,
      });
    }
  }

  const sortedPromises = [...(input.openingContract?.promises ?? [])].sort(
    (left, right) =>
      (OPENING_PROMISE_ORDER[left.kind] ?? Number.MAX_SAFE_INTEGER)
        - (OPENING_PROMISE_ORDER[right.kind] ?? Number.MAX_SAFE_INTEGER)
      || compareStableText(left.id, right.id),
  );
  const resolvedPromises = sortedPromises.filter((promise) =>
    normalizeSynopsisComparisonText(promise.claim).length > 0
    && promise.architectureRefs.every((reference) =>
      architectureSources.some((source) => source.matches(reference))
    )
  );
  for (const promise of sortedPromises) {
    const publicClaim = normalizeSynopsisComparisonText(promise.claim);
    if (publicClaim.length === 0) continue;
    const resolved = resolvedPromises.includes(promise);
    push(makeItem({
      kind: "opening-promise",
      source: "opening-contract",
      label: `开篇承诺: ${promise.kind}`,
      path: `opening_contract.promises[id=${JSON.stringify(promise.id)}]`,
      text: {
        claim: publicClaim,
        kind: promise.kind,
      },
      coverageBases: resolved ? promiseBasis(promise.kind) : [],
    }, input.revisionRefs));
  }

  const basesByItemRef = new Map<string, Set<SynopsisCoverageBasis>>();
  for (const promise of resolvedPromises) {
    for (const reference of promise.architectureRefs) {
      for (const source of architectureSources) {
        if (!source.matches(reference)) continue;
        const bases = basesByItemRef.get(source.item.ref) ?? new Set<SynopsisCoverageBasis>();
        for (const basis of promiseBasis(promise.kind)) bases.add(basis);
        basesByItemRef.set(source.item.ref, bases);
      }
    }
  }
  for (const source of architectureSources) {
    if (!source.disclosable) continue;
    const dynamicBases = basesByItemRef.get(source.item.ref) ?? new Set<SynopsisCoverageBasis>();
    const coverageBases = [...new Set([
      ...source.item.coverageBases,
      ...dynamicBases,
    ])];
    items.push({ ...source.item, coverageBases });
  }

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
