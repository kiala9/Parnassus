import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  EditProposalSchema,
  type EditProposal,
  type EditProposalTarget,
} from "@muses/writing-contracts";

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

export interface EditProposalListFilter {
  target?: EditProposalTarget;
}

export class EditProposalStore {
  private readonly proposals = new Map<string, EditProposal>();

  private constructor(private readonly bookRoot: string) {}

  static load(bookRoot: string): EditProposalStore {
    const store = new EditProposalStore(bookRoot);
    const dir = store.rootDir();
    if (!existsSync(dir)) return store;

    for (const fileName of readdirSync(dir)) {
      if (!fileName.endsWith(".json")) continue;
      try {
        const raw = readFileSync(join(dir, fileName), "utf-8");
        const parsed = EditProposalSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          store.put(parsed.data);
        } else {
          store.quarantine(fileName);
        }
      } catch {
        store.quarantine(fileName);
      }
    }

    return store;
  }

  create(input: unknown): EditProposal {
    const proposal = EditProposalSchema.parse(input);
    if (this.proposals.has(proposal.id)) {
      throw new Error(`EditProposalStore: proposal ${proposal.id} already exists`);
    }
    this.writeAtomic(proposal);
    this.put(proposal);
    return proposal;
  }

  read(id: string): EditProposal | null {
    return this.proposals.get(id) ?? null;
  }

  list(filter: EditProposalListFilter = {}): EditProposal[] {
    return [...this.proposals.values()]
      .filter((proposal) => filter.target === undefined || sameTarget(proposal.target, filter.target))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  update(input: unknown): EditProposal {
    const proposal = EditProposalSchema.parse(input);
    if (!this.proposals.has(proposal.id)) {
      throw new Error(`EditProposalStore: proposal ${proposal.id} not found`);
    }
    this.writeAtomic(proposal);
    this.put(proposal);
    return proposal;
  }

  delete(id: string): void {
    this.proposals.delete(id);
    const file = this.filePath(id);
    if (existsSync(file)) {
      rmSync(file, { force: true });
    }
  }

  dropByTarget(target: EditProposalTarget): void {
    for (const proposal of this.list({ target })) {
      this.delete(proposal.id);
    }
  }

  private rootDir(): string {
    return join(this.bookRoot, ".swarm", "edit-proposals");
  }

  private filePath(id: string): string {
    return join(this.rootDir(), `${proposalFileStem(id)}.json`);
  }

  private put(proposal: EditProposal): void {
    this.proposals.set(proposal.id, proposal);
  }

  private writeAtomic(proposal: EditProposal): void {
    const dir = this.rootDir();
    mkdirSync(dir, { recursive: true });
    const file = this.filePath(proposal.id);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(proposal, null, 2), "utf-8");
    renameSync(tmp, file);
  }

  private quarantine(fileName: string): void {
    const corrupt = join(this.rootDir(), ".corrupt");
    mkdirSync(corrupt, { recursive: true });
    renameSync(join(this.rootDir(), fileName), join(corrupt, fileName));
  }
}

function proposalFileStem(id: string): string {
  return id.replace(WIN_RESERVED, "-");
}

function sameTarget(a: EditProposalTarget, b: EditProposalTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "bible" && b.kind === "bible") {
    return a.section === b.section;
  }
  if (a.kind === "node" && b.kind === "node") {
    return a.nodeId === b.nodeId && a.chapterNumber === b.chapterNumber;
  }
  return false;
}
