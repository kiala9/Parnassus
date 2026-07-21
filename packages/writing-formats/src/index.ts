export {
  FormatParseError,
  stableContentHash,
} from "./common.js";
export {
  HOOK_HEADERS,
  collectHookNarrative,
  hookContentHash,
  parseHookDocument,
  repairHookDocument,
  serializeHookDocument,
  type ParsedFormatDocument,
} from "./hook-codec.js";
export {
  VOLUME_MAP_SENTINELS,
  collectVolumeMapNarrative,
  parseVolumeMapDocument,
  repairVolumeMapDocument,
  serializeVolumeMapDocument,
} from "./volume-map-codec.js";
export { adaptLegacyVolumeMap } from "./legacy-volume-adapter.js";
export {
  resolveBookBibleSemanticTarget,
  resolveSemanticTargetFromSourceMap,
  type SemanticResolveResult,
  type SemanticSection,
} from "./semantic-map.js";
export {
  encodeStoryFrameDocumentV2,
  parseStoryFrameDocumentV2,
  repairStoryFrameSection,
  escapeStoryFrameNarrative,
  unescapeStoryFrameNarrative,
  type ParsedStoryFrame,
} from "./story-frame-codec.js";
export {
  buildCodexEntriesSourceMap,
  isCodexCharacterSemanticTarget,
  parseArchitectCodexEntries,
  serializeArchitectCodexEntries,
} from "./codex-entries-codec.js";

export type {
  BookBibleFormatReport,
  BookBibleFormatSourceMap,
  BookBibleFormatSourceMapEntry,
  BookBibleSemanticTarget,
  BookBibleSectionFormatReport,
  DeepPartial,
  FormatDiagnostic,
  FormatSourceRange,
  HookDocumentField,
  HookDocumentStatus,
  HookDocumentV1,
  HookPayoffTiming,
  SectionRepairOperation,
  SectionRepairResult,
  VolumeMapDocumentV1,
  VolumeMapField,
  VolumeMapVolumeV1,
} from "@muses/writing-contracts";
