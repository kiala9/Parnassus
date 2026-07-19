/**
 * P9·Architect-c — pure chapter≥1 nonblocking bible EditProposal builder.
 * Diffs five-section runtime Bible projection (current vs desired).
 * No filesystem writes.
 */
import {
  BibleEditSectionSchema,
  EditProposalSchema,
  type BibleEditSection,
  type EditProposal,
} from "@muses/writing-contracts";

export class ArchitectBibleProposalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArchitectBibleProposalError";
    this.code = code;
  }
}

/** Five-section runtime Bible projection (Codex-projected or legacy prose). */
export interface ArchitectBibleProjection {
  readonly storyFrame: string;
  readonly volumeMap: string;
  readonly roles: string;
  readonly bookRules: string;
  readonly pendingHooks: string;
}

export interface BuildArchitectBibleProposalsArgs {
  readonly bookId: string;
  /** Chapter that authored these proposals; must be ≥ 1. */
  readonly chapter: number;
  readonly baseRevision: number;
  readonly current: ArchitectBibleProjection;
  readonly desired: ArchitectBibleProjection;
  /** Prefix for deterministic proposal/segment ids. */
  readonly idPrefix?: string;
  readonly createdAt?: string;
  /** Restrict to canonical Bible document sections; defaults to all five. */
  readonly sections?: readonly BibleEditSection[];
}

const SECTION_ORDER = BibleEditSectionSchema.options;

function sectionValue(
  projection: ArchitectBibleProjection,
  section: BibleEditSection,
): string {
  return projection[section];
}

/**
 * Build pending bible EditProposal[] for sections that differ.
 * Returns null when every section is unchanged.
 */
export function buildArchitectBibleProposals(
  args: BuildArchitectBibleProposalsArgs,
): EditProposal[] | null {
  if (!Number.isInteger(args.chapter) || args.chapter < 1) {
    throw new ArchitectBibleProposalError(
      "invalid_chapter",
      `chapter must be an integer ≥ 1, got ${args.chapter}`,
    );
  }
  if (!Number.isInteger(args.baseRevision) || args.baseRevision < 0) {
    throw new ArchitectBibleProposalError(
      "invalid_base_revision",
      `baseRevision must be a non-negative integer, got ${args.baseRevision}`,
    );
  }

  const createdAt = args.createdAt ?? new Date().toISOString();
  const idPrefix =
    args.idPrefix ??
    `architect:${args.bookId}:ch${args.chapter}:rev${args.baseRevision}:`;

  const proposals: EditProposal[] = [];

  const selectedSections = new Set(args.sections ?? SECTION_ORDER);
  for (const section of SECTION_ORDER) {
    if (!selectedSections.has(section)) continue;
    const oldText = sectionValue(args.current, section);
    const newText = sectionValue(args.desired, section);
    if (oldText === newText) continue;

    const proposal = EditProposalSchema.parse({
      id: `${idPrefix}${section}`,
      target: { kind: "bible", section },
      baseRef: { kind: "bible", revision: args.baseRevision },
      status: "pending",
      segments: [
        {
          id: `${idPrefix}${section}:full`,
          anchor: { before: "", oldText, after: "" },
          newText,
          status: "pending",
        },
      ],
      createdAt,
      updatedAt: createdAt,
    });
    proposals.push(proposal);
  }

  return proposals.length === 0 ? null : proposals;
}
