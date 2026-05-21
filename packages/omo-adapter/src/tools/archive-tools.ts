/**
 * Archive-related read-only OmO tools.
 *
 * - muses_list_archives: enumerate rejected proposals and rewound chapter
 *   buckets, optionally filtered by kind / type / since
 * - muses_show_archive: read one archive entry by its absolute path
 *
 * Both delegate to Pipeline.listArchives / readArchive which in turn
 * delegate to the configured ArchiveStore. Path safety (rejection of paths
 * outside .swarm/archive/) is enforced inside FileSystemArchiveStore.read.
 *
 * Read-only — no ctx.ask, no state mutation. Safe to call at any phase.
 */

import { tool, type ToolDefinition } from "@opencode-ai/plugin/tool";
import type { Pipeline } from "@muses/writing-core";

export interface ArchiveToolsDeps {
  /**
   * Resolve the Pipeline for the active book. Mirrors the bookSession()
   * helper used by muses-tools.ts so wiring stays consistent.
   */
  readonly getPipeline: () => Pipeline;
}

export interface ArchiveTools {
  readonly muses_list_archives: ToolDefinition;
  readonly muses_show_archive: ToolDefinition;
}

export function createArchiveTools(deps: ArchiveToolsDeps): ArchiveTools {
  const muses_list_archives = tool({
    description:
      "List archived rejected proposals and rewound chapter buckets. " +
      "Read-only — safe to call any time. Filters: kind (rejected | rewound), " +
      "type (chapter-proposal | consolidation | book-bible — only meaningful for kind=rejected), " +
      "since (ISO 8601 timestamp; entries strictly older than this are dropped). " +
      "Returns an array of ArchiveIndexEntry { kind, type?, archivedAt, proposalId?, targetChapter?, archivePath } — " +
      "pass archivePath to muses_show_archive to inspect the payload.",
    args: {
      kind: tool.schema
        .enum(["rejected", "rewound"])
        .optional()
        .describe("Restrict to one archive kind."),
      type: tool.schema
        .enum(["chapter-proposal", "consolidation", "book-bible"])
        .optional()
        .describe(
          "Restrict to a single rejected-archive type. Only meaningful when kind=rejected (rewound entries have no type).",
        ),
      since: tool.schema
        .string()
        .optional()
        .describe(
          "ISO 8601 timestamp; archives strictly older than this are excluded. Useful for incremental polling.",
        ),
    },
    async execute(args) {
      const pipeline = deps.getPipeline();
      // Build the filter object explicitly so optional keys aren't included
      // as `undefined` (exactOptionalPropertyTypes-friendly).
      const filter: {
        kind?: "rejected" | "rewound";
        type?: "chapter-proposal" | "consolidation" | "book-bible";
        since?: string;
      } = {};
      if (args.kind !== undefined) filter.kind = args.kind;
      if (args.type !== undefined) filter.type = args.type;
      if (args.since !== undefined) filter.since = args.since;
      const archives = pipeline.listArchives(filter);

      const lines: string[] = [];
      lines.push(`**Archives**: ${archives.length} entr${archives.length === 1 ? "y" : "ies"}`);
      if (archives.length > 0) {
        lines.push("");
        for (const entry of archives) {
          const idLine = entry.proposalId
            ? `proposal ${entry.proposalId}`
            : entry.targetChapter !== undefined
              ? `rewind→ch.${entry.targetChapter}`
              : "(no id)";
          const typeLine = entry.type ? ` [${entry.type}]` : "";
          lines.push(`- [${entry.kind}]${typeLine} ${entry.archivedAt} — ${idLine}`);
          lines.push(`  \`${entry.archivePath}\``);
        }
      } else {
        lines.push("");
        lines.push("(no archives match the filter)");
      }

      return {
        title: `Archives (${archives.length})`,
        output: lines.join("\n"),
        metadata: {
          count: archives.length,
          archives,
        },
      };
    },
  });

  const muses_show_archive = tool({
    description:
      "Read a single archive entry by its absolute path (as returned by " +
      "muses_list_archives in archivePath). Returns the full payload: " +
      "RejectedArchive { archive, proposal, context } for rejected entries, or " +
      "RewoundManifest { archive, rewind } for rewound buckets. " +
      "Paths outside .swarm/archive/ are rejected for safety. Read-only.",
    args: {
      archivePath: tool.schema
        .string()
        .min(1)
        .describe(
          "Absolute filesystem path to the archive entry (rejected: a .json file; rewound: the bucket directory containing manifest.json). Copy verbatim from muses_list_archives output.",
        ),
    },
    async execute(args) {
      const pipeline = deps.getPipeline();
      const content = pipeline.readArchive(args.archivePath);

      const kind = content.archive.kind;
      const archivedAt = content.archive.archivedAt;
      const lines: string[] = [];
      lines.push(`**Kind**: ${kind}`);
      lines.push(`**Archived at**: ${archivedAt}`);
      if (kind === "rejected") {
        const rej = content as Extract<typeof content, { archive: { kind: "rejected" } }>;
        lines.push(`**Type**: ${rej.archive.type}`);
        lines.push(`**Decided by**: ${rej.archive.decidedBy}`);
        lines.push(`**Reason**: ${rej.archive.reason}`);
        lines.push(`**Proposal id**: ${rej.proposal.proposalId}`);
        lines.push(`**Book / chapter**: ${rej.context.bookId} / ${rej.context.chapter}`);
        lines.push(`**Phase at reject**: ${rej.context.phaseAtReject}`);
      } else {
        const rew = content as Extract<typeof content, { archive: { kind: "rewound" } }>;
        lines.push(`**Performed by**: ${rew.archive.performedBy}`);
        lines.push(`**Target chapter**: ${rew.rewind.targetChapter}`);
        lines.push(
          `**Dropped chapters**: ${rew.rewind.droppedChapters.length > 0 ? rew.rewind.droppedChapters.join(", ") : "(none)"}`,
        );
      }

      return {
        title: `Archive ${kind} — ${archivedAt}`,
        output: lines.join("\n"),
        metadata: {
          archivePath: args.archivePath,
          content,
        },
      };
    },
  });

  return { muses_list_archives, muses_show_archive };
}
