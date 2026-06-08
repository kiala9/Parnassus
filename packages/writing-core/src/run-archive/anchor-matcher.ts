/**
 * computeAnchor moved to @muses/writing-contracts so the browser renderer can
 * call it without pulling the node-only writing-core barrel (util/id imports
 * node:crypto, which Vite externalizes for the browser → renderer crash).
 * Re-exported here so writing-core's node-side consumers and the existing
 * barrel export keep working unchanged — single source of truth now lives in
 * writing-contracts.
 */
export { computeAnchor } from "@muses/writing-contracts";
