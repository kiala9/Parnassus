export { BUILTIN_TEMPLATES, createEmptyOutlineDocument } from "./outline-defaults.js";
export { loadOutline, saveOutline } from "./outline-store.js";
export {
  addPlan,
  certifySynopsis,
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
  updatePlanStatus,
  updateNode,
  updateSynopsis,
} from "./outline-manager.js";
