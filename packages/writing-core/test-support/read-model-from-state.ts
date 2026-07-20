import type { RuntimeState } from "@muses/writing-contracts";
import type { NarrativeReadModel } from "../src/memory/read-model.js";

/** Test helper: mirror RuntimeState arrays into a NarrativeReadModel. */
export function readModelFromState(state: RuntimeState): NarrativeReadModel {
  return {
    characters: state.characters ?? [],
    hooks: state.hooks ?? [],
    secrets: state.secrets ?? [],
    summaries: state.summaries ?? [],
  };
}
