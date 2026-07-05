export { BUILTIN_TEMPLATES, createEmptyOutlineDocument } from "./outline-defaults.js";
export { deriveChapterNumberProbe, type ChapterProbeResult } from "./derive-chapter-probe.js";
export { applyChapterApproval, convertPlanToStagedOutline, discoverOutlinePlan } from "./outline-bridge.js";
export { backfillOutlineSummaries, readOutlineSummaries, writeApprovedSummariesToOutline, type OutlineSummaryWriteResult } from "./summary-backfill.js";
export { convertStagedOutlineToPlan, migrateFromLegacy } from "./outline-migration.js";
export { loadOutline, reconcileDeletedChapters, repairChapterWordCounts, saveOutline } from "./outline-store.js";
export { OutlineSnapshotStore, type SnapshotOptions, type SnapshotRef } from "./outline-snapshot-store.js";
export { captureNodeSnapshot, restoreNodeSnapshot, type RestoreNodeSnapshotArgs, type RestoreResult } from "./outline-restore.js";
export { createEmptyScratchpad, loadScratchpad, saveScratchpad } from "./scratchpad-store.js";
export {
  acknowledgeImpact,
  acknowledgeImpacts,
  addProposal,
  applyProposalItems,
  cascadeMarkStale,
  pruneResolvedProposals,
  resolveProposal,
  revertProposal,
} from "./outline-proposals.js";
export type { ApplyItemResult, ApplyResult, CascadeResult } from "./outline-proposals.js";
export {
  addPlan,
  certifySynopsis,
  clearOpeningScore,
  clearSelfCheck,
  collectSubtreeIds,
  createNode,
  deleteNode,
  findByPipelineChapter,
  getActivePlan,
  getAncestors,
  getChildren,
  getLatestCertification,
  getNode,
  markStale,
  moveNode,
  reorderChildren,
  setActivePlan,
  setOpeningScore,
  setSelfCheck,
  setVolumeExpansion,
  restoreSynopsis,
  updatePlanStatus,
  setPlanDerivedVersion,
  updateNode,
  updateSynopsis,
} from "./outline-manager.js";
