import type {
  ChapterSummary,
  Character,
  CodexEntry,
  Hook,
  OutlineDocument,
  RuntimeState,
  Secret,
} from "@muses/writing-contracts";
import { projectCodexToRuntimeState } from "../codex/project.js";
import { readOutlineSummaries } from "../outline/summary-backfill.js";

export interface NarrativeReadModel {
  characters: Character[];
  hooks: Hook[];
  secrets: Secret[];
  summaries: ChapterSummary[];
}

export interface BuildReadModelInput {
  state: RuntimeState;
  codexEntries?: readonly CodexEntry[];
  outlineDocument?: OutlineDocument;
}


function resolveSummarySource(state: RuntimeState, outlineDocument?: OutlineDocument): ChapterSummary[] {
  if (outlineDocument) {
    const outlineSummaries = readOutlineSummaries(outlineDocument);
    if (outlineSummaries.length > 0) return outlineSummaries;
  }
  return state.summaries;
}

export function buildNarrativeReadModel(input: BuildReadModelInput): NarrativeReadModel {
  if (input.state.codexSeeded) {
    if (!input.codexEntries) {
      throw new Error(
        "buildNarrativeReadModel: codexSeeded=true but codexEntries not provided (CodexStore unavailable) - fail loud per D1",
      );
    }
    const projected = projectCodexToRuntimeState(input.codexEntries, input.state);
    return {
      characters: projected.characters,
      hooks: projected.hooks,
      secrets: projected.secrets,
      summaries: resolveSummarySource(input.state, input.outlineDocument),
    };
  }
  return {
    characters: input.state.characters,
    hooks: input.state.hooks,
    secrets: input.state.secrets,
    summaries: input.state.summaries,
  };
}

export function resolveChars(
  readModel: NarrativeReadModel | undefined,
  state: RuntimeState,
): Character[] {
  if (readModel) return readModel.characters;
  if (state.codexSeeded) {
    throw new Error("resolveChars: codexSeeded=true but readModel not provided (D1 fail loud)");
  }
  return state.characters ?? [];
}

export function resolveHooks(
  readModel: NarrativeReadModel | undefined,
  state: RuntimeState,
): Hook[] {
  if (readModel) return readModel.hooks;
  if (state.codexSeeded) {
    throw new Error("resolveHooks: codexSeeded=true but readModel not provided (D1 fail loud)");
  }
  return state.hooks ?? [];
}

export function resolveSecrets(
  readModel: NarrativeReadModel | undefined,
  state: RuntimeState,
): Secret[] {
  if (readModel) return readModel.secrets;
  if (state.codexSeeded) {
    throw new Error("resolveSecrets: codexSeeded=true but readModel not provided (D1 fail loud)");
  }
  return state.secrets ?? [];
}

export function resolveSummaries(
  readModel: NarrativeReadModel | undefined,
  state: RuntimeState,
): ChapterSummary[] {
  if (readModel) return readModel.summaries;
  if (state.codexSeeded) {
    throw new Error("resolveSummaries: codexSeeded=true but readModel not provided (D1 fail loud)");
  }
  return state.summaries ?? [];
}
