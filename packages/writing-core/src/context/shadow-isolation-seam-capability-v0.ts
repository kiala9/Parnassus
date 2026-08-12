/**
 * Unforgeable seam capability for SHADOW isolation boundary evidence.
 *
 * A boundary counts as instrumented only when something real watches it: a
 * write wrapper that intercepts the write methods, or a state watch that reads
 * a baseline and re-reads it when the window closes. Both seams live in
 * `shadow-harness-v0.ts` and are the only mint sites; the mint function is not
 * re-exported from the public barrel, so a caller outside this module cannot
 * register evidence for a boundary nothing observed.
 *
 * Same shape as `writer-context-launch-issuance-capability-v0.ts`.
 */

export type ShadowIsolationSeamKindV0 = "WRITE_WRAPPER" | "STATE_WATCH";

export type ShadowIsolationSeamCapabilityV0 = {
  readonly brand: "shadow-isolation-seam-v0";
  readonly seam: ShadowIsolationSeamKindV0;
};

const liveShadowIsolationSeamsV0 = new WeakSet<object>();
const liveShadowIsolationProbesV0 = new WeakSet<object>();

/** Mint a live seam capability. Not re-exported from the public barrel. */
export function mintShadowIsolationSeamCapabilityV0(
  seam: ShadowIsolationSeamKindV0,
): ShadowIsolationSeamCapabilityV0 {
  const capability = Object.freeze({
    brand: "shadow-isolation-seam-v0" as const,
    seam,
  });
  liveShadowIsolationSeamsV0.add(capability);
  return capability;
}

/** Runtime proof check — forged plain objects are rejected. */
export function assertShadowIsolationSeamCapabilityV0(
  value: unknown,
): asserts value is ShadowIsolationSeamCapabilityV0 {
  if (
    typeof value !== "object"
    || value === null
    || !liveShadowIsolationSeamsV0.has(value)
  ) {
    throw Object.assign(
      new Error(
        "CONTRACT_EDGE_MISMATCH: SHADOW isolation boundary evidence requires a live wrapper or watch seam",
      ),
      { code: "CONTRACT_EDGE_MISMATCH" as const },
    );
  }
}

/** Brand a probe produced by `createShadowIsolationProbeV0`. */
export function brandShadowIsolationProbeV0<T extends object>(probe: T): T {
  liveShadowIsolationProbesV0.add(probe);
  return probe;
}

/**
 * A dual run may only be observed by a probe this module minted. A hand-rolled
 * object implementing the probe interface would be the harness reporting its
 * own isolation, which is exactly what the evidence chain exists to prevent.
 */
export function assertLiveShadowIsolationProbeV0(value: unknown): void {
  if (
    typeof value !== "object"
    || value === null
    || !liveShadowIsolationProbesV0.has(value)
  ) {
    throw Object.assign(
      new Error(
        "CONTRACT_EDGE_MISMATCH: SHADOW isolation observations require a probe minted by createShadowIsolationProbeV0",
      ),
      { code: "CONTRACT_EDGE_MISMATCH" as const },
    );
  }
}
