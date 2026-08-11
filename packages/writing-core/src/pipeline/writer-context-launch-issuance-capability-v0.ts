/**
 * Unforgeable issuance capability for Writer-context launch authority.
 *
 * Only {@link mintWriterContextLaunchIssuanceCapabilityV0} can mint a live token.
 * That mint site is consumed by Pipeline-owned archive construction — not by
 * public barrel callers forging plain objects.
 */

export type WriterContextLaunchIssuanceCapabilityV0 = {
  readonly brand: "writer-context-launch-issuance-v0";
};

const liveIssuanceCapabilitiesV0 = new WeakSet<object>();

/** Mint a live issuance capability. Not re-exported from the public barrel. */
export function mintWriterContextLaunchIssuanceCapabilityV0(): WriterContextLaunchIssuanceCapabilityV0 {
  const capability = Object.freeze({
    brand: "writer-context-launch-issuance-v0" as const,
  });
  liveIssuanceCapabilitiesV0.add(capability);
  return capability;
}

/** Runtime proof check — forged plain objects are rejected. */
export function assertWriterContextLaunchIssuanceCapabilityV0(
  value: unknown,
): asserts value is WriterContextLaunchIssuanceCapabilityV0 {
  if (
    typeof value !== "object"
    || value === null
    || !liveIssuanceCapabilitiesV0.has(value)
  ) {
    throw Object.assign(
      new Error(
        "ABORTED_RESTART_REQUIRED: Writer-context launch authority issuance requires a live Pipeline capability",
      ),
      { code: "ABORTED_RESTART_REQUIRED" as const },
    );
  }
}
