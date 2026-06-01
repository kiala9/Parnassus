/**
 * Typed agent output-contract failure. Carries whether the failed output can
 * still be released as a usable product, plus that salvageable product.
 */
export class ContractViolationError extends Error {
  readonly releasable: boolean;
  readonly product?: unknown;

  constructor(message: string, opts: { releasable: boolean; product?: unknown }) {
    super(message);
    this.name = "ContractViolationError";
    this.releasable = opts.releasable;
    this.product = opts.product;
    Object.setPrototypeOf(this, ContractViolationError.prototype);
  }
}
