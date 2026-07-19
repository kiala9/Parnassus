import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

export const ArchitectFinalizationReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    bookId: z.string().min(1),
    draftIndex: z.number().int().positive(),
    revision: z.number().int().positive(),
    foundationVersion: z.union([z.literal(1), z.literal(2)]),
    contentHash: z.string().min(1),
    entryVersions: z.record(z.string().min(1), z.number().int().positive()),
    committedAt: z.string().min(1),
  })
  .strict();

export type ArchitectFinalizationReceipt = z.infer<
  typeof ArchitectFinalizationReceiptSchema
>;

export interface ReversibleReceiptWrite {
  readonly receipt: ArchitectFinalizationReceipt;
  readonly undo: () => void;
}

/**
 * Durable ownership receipt for Chapter 0 Architect regeneration.
 *
 * It deliberately lives outside `.swarm/codex`: CodexStore treats every
 * non-dot JSON file in that directory as a canonical Codex entry.
 */
export class ArchitectFinalizationReceiptStore {
  constructor(private readonly bookRoot: string) {}

  read(): ArchitectFinalizationReceipt | null {
    const file = this.filePath();
    if (!existsSync(file)) return null;
    const raw = readFileSync(file, "utf8");
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw) as unknown;
    } catch (error) {
      throw new Error(
        `Architect finalization receipt is not valid JSON: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    const parsed = ArchitectFinalizationReceiptSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new Error(
        `Architect finalization receipt is invalid: ${parsed.error.issues
          .map((issue) => issue.message)
          .join("; ")}`,
      );
    }
    return structuredClone(parsed.data);
  }

  write(input: unknown): ReversibleReceiptWrite {
    const receipt = ArchitectFinalizationReceiptSchema.parse(input);
    const file = this.filePath();
    const previous = existsSync(file) ? readFileSync(file) : null;

    try {
      this.writeAtomic(receipt);
    } catch (error) {
      this.restore(previous);
      throw error;
    }

    let undone = false;
    return {
      receipt: structuredClone(receipt),
      undo: () => {
        if (undone) return;
        this.restore(previous);
        undone = true;
      },
    };
  }

  private filePath(): string {
    return join(
      this.bookRoot,
      ".swarm",
      "architect-finalization",
      "receipt.json",
    );
  }

  private writeAtomic(receipt: ArchitectFinalizationReceipt): void {
    const file = this.filePath();
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
  }

  private restore(previous: Buffer | null): void {
    const file = this.filePath();
    if (previous === null) {
      if (existsSync(file)) rmSync(file, { force: true });
      return;
    }
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.undo.tmp`;
    writeFileSync(tmp, previous);
    renameSync(tmp, file);
  }
}
