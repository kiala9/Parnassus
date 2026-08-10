import type { Sha256 } from "@muses/writing-contracts";

import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";

export function invocationAuthorityHashV0(
  invocationHash: Sha256,
  authority: {
    readonly bundleHash: Sha256;
    readonly agentContextId: Sha256;
    readonly executionContextId: Sha256;
  },
): Sha256 {
  return sha256CanonicalJson({
    invocationHash,
    bundleHash: authority.bundleHash,
    agentContextId: authority.agentContextId,
    executionContextId: authority.executionContextId,
  } as JsonValue);
}
