import {
  LengthContractSchema,
  type LengthContract,
} from "@muses/writing-contracts";
import { createHash } from "node:crypto";

export const CJK_CONTENT_CHARS_POLICY_VERSION = "cjk-content-chars-v1" as const;

export interface LengthFailViolation {
  readonly code: "LENGTH_FAIL";
  readonly evidenceSpans: readonly string[];
  readonly overridePolicy: "NEVER";
}

export interface LengthValidationResult {
  readonly contract: LengthContract;
  readonly actualCount: number;
  readonly subjectHash: string;
  readonly valid: boolean;
  readonly violation?: LengthFailViolation;
}

export type PipelineLengthValidationSnapshot =
  | ({ readonly coverage: "AVAILABLE" } & LengthValidationResult)
  | {
      readonly coverage: "UNAVAILABLE";
      readonly valid: false;
      readonly reason: "NO_LENGTH_CONTRACT" | "NO_DRAFT_TEXT";
    };

export class UnsupportedLengthContractError extends Error {
  readonly code = "UNSUPPORTED_LENGTH_CONTRACT" as const;

  constructor(reason: string) {
    super(`UNSUPPORTED_LENGTH_CONTRACT: ${reason}`);
    this.name = "UnsupportedLengthContractError";
  }
}

export class LengthValidationError extends Error {
  readonly code = "LENGTH_FAIL" as const;
  readonly actualCount: number;
  readonly requiredMinimum: number;
  readonly validation: LengthValidationResult;

  constructor(validation: LengthValidationResult & { readonly violation: LengthFailViolation }) {
    super(
      `LENGTH_FAIL: chapter length ${validation.actualCount} is below required minimum ${validation.contract.minAcceptable}`,
    );
    this.name = "LengthValidationError";
    this.actualCount = validation.actualCount;
    this.requiredMinimum = validation.contract.minAcceptable;
    this.validation = validation;
  }
}

export function createDefaultLengthContract(target: number): LengthContract {
  return assertSupportedLengthContract({
    target,
    minAcceptable: Math.floor(target * 0.85),
    metric: "CJK_CONTENT_CHARS",
    includePunctuation: false,
    countingPolicyVersion: CJK_CONTENT_CHARS_POLICY_VERSION,
  });
}

export function assertSupportedLengthContract(input: unknown): LengthContract {
  const parsed = LengthContractSchema.safeParse(input);
  if (!parsed.success) {
    throw new UnsupportedLengthContractError(parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const contract = parsed.data;
  if (contract.metric !== "CJK_CONTENT_CHARS") {
    throw new UnsupportedLengthContractError(`metric ${contract.metric} is not implemented`);
  }
  if (contract.countingPolicyVersion !== CJK_CONTENT_CHARS_POLICY_VERSION) {
    throw new UnsupportedLengthContractError(
      `counting policy ${contract.countingPolicyVersion} is not implemented`,
    );
  }
  return deepFreeze(structuredClone(contract));
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}

export function lengthSubjectHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function countLength(text: string, contract: LengthContract): number {
  const supported = assertSupportedLengthContract(contract);
  const cjkChars = text.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const latinWords = text.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g)?.length ?? 0;
  const punctuation = supported.includePunctuation
    ? text.match(/\p{P}/gu)?.length ?? 0
    : 0;
  return cjkChars + latinWords + punctuation;
}

export function validateLength(text: string, contract: LengthContract): LengthValidationResult {
  const supported = assertSupportedLengthContract(contract);
  const actualCount = countLength(text, supported);
  const subjectHash = lengthSubjectHash(text);
  if (actualCount >= supported.minAcceptable) {
    return deepFreeze({ contract: supported, actualCount, subjectHash, valid: true });
  }
  return deepFreeze({
    contract: supported,
    actualCount,
    subjectHash,
    valid: false,
    violation: {
      code: "LENGTH_FAIL",
      evidenceSpans: [`actual=${actualCount}`, `minimum=${supported.minAcceptable}`],
      overridePolicy: "NEVER",
    },
  });
}
