/**
 * Read-only disk-backed store for committed AUTO journals.
 *
 * The filesystem is the source of truth: every read validates the complete
 * journal directory before returning a result.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CodexAutoJournalEntrySchema,
  type CodexAutoJournalEntry,
} from "@muses/writing-contracts";
import { codexAutoJournalFileName } from "./book-transaction-file-plan.js";
import { assertNoSymlinkAlongTarget } from "./book-transaction-manifest-store.js";
import { compareJournalAppliedOrder } from "./codex-journal-applied-order.js";

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface CodexAutoJournalStoreOptions {
  readonly bookRoot: string;
  readonly bookId: string;
}

export class CodexAutoJournalStore {
  private readonly bookRoot: string;
  private readonly bookId: string;

  constructor(options: CodexAutoJournalStoreOptions) {
    if (!options.bookId.trim()) {
      throw new Error("CodexAutoJournalStore: bookId is required");
    }
    this.bookRoot = options.bookRoot;
    this.bookId = options.bookId;
  }

  read(id: string): CodexAutoJournalEntry | null {
    const journal = this.readAllFromDisk().find((entry) => entry.id === id);
    return journal === undefined ? null : structuredClone(journal);
  }

  list(): CodexAutoJournalEntry[] {
    return this.readAllFromDisk()
      .sort((a, b) =>
        compareJournalAppliedOrder(
          { appliedAt: a.appliedAt, id: a.id },
          { appliedAt: b.appliedAt, id: b.id },
        ),
      )
      .map((entry) => structuredClone(entry));
  }

  private readAllFromDisk(): CodexAutoJournalEntry[] {
    const dir = join(this.bookRoot, ".swarm", "codex-auto-journals");
    assertNoSymlinkAlongTarget(
      this.bookRoot,
      ".swarm/codex-auto-journals",
    );
    if (!existsSync(dir)) return [];

    const journals: CodexAutoJournalEntry[] = [];
    const ids = new Set<string>();

    for (const fileName of readdirSync(dir).sort(compareCodeUnit)) {
      if (!fileName.endsWith(".json")) continue;

      assertNoSymlinkAlongTarget(
        this.bookRoot,
        `.swarm/codex-auto-journals/${fileName}`,
      );

      let input: unknown;
      try {
        input = JSON.parse(readFileSync(join(dir, fileName), "utf8"));
      } catch {
        throw new Error(
          `CodexAutoJournalStore: invalid JSON in ${fileName}`,
        );
      }

      const parsed = CodexAutoJournalEntrySchema.safeParse(input);
      if (!parsed.success) {
        throw new Error(
          `CodexAutoJournalStore: schema validation failed for ${fileName}: ${parsed.error.message}`,
        );
      }

      const journal = parsed.data as CodexAutoJournalEntry;
      if (ids.has(journal.id)) {
        throw new Error(
          `CodexAutoJournalStore: duplicate journal id ${journal.id}`,
        );
      }
      ids.add(journal.id);

      const canonicalFileName = codexAutoJournalFileName(journal.id);
      if (fileName !== canonicalFileName) {
        throw new Error(
          `CodexAutoJournalStore: canonical filename mismatch for ${journal.id}: expected ${canonicalFileName}, got ${fileName}`,
        );
      }

      if (journal.bookId !== this.bookId) {
        throw new Error(
          `CodexAutoJournalStore: foreign journal ${journal.id} has bookId ${journal.bookId}; expected ${this.bookId}`,
        );
      }

      journals.push(journal);
    }

    return journals;
  }
}
