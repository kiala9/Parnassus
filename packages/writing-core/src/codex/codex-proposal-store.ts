import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  CodexChangeProposalSchema,
  type CodexChangeProposal,
} from "@muses/writing-contracts";

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

export class CodexProposalStore {
  private readonly proposals = new Map<string, CodexChangeProposal>();

  private constructor(private readonly bookRoot: string) {}

  static load(bookRoot: string): CodexProposalStore {
    const store = new CodexProposalStore(bookRoot);
    const dir = store.rootDir();
    if (!existsSync(dir)) return store;

    for (const fileName of readdirSync(dir).sort()) {
      if (!fileName.endsWith(".json")) continue;

      let input: unknown;
      try {
        input = JSON.parse(readFileSync(join(dir, fileName), "utf-8"));
      } catch {
        store.quarantine(fileName);
        continue;
      }

      const parsed = CodexChangeProposalSchema.safeParse(input);
      if (!parsed.success || store.proposals.has(parsed.data.id)) {
        store.quarantine(fileName);
        continue;
      }
      store.put(parsed.data);
    }

    return store;
  }

  create(input: unknown): CodexChangeProposal {
    const proposal = CodexChangeProposalSchema.parse(input);
    if (this.proposals.has(proposal.id)) {
      throw new Error(`CodexProposalStore: proposal ${proposal.id} already exists`);
    }

    this.writeAtomic(proposal);
    this.put(proposal);
    return structuredClone(proposal);
  }

  read(id: string): CodexChangeProposal | null {
    const proposal = this.proposals.get(id);
    return proposal ? structuredClone(proposal) : null;
  }

  list(): CodexChangeProposal[] {
    return [...this.proposals.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((proposal) => structuredClone(proposal));
  }

  update(input: unknown): CodexChangeProposal {
    const proposal = CodexChangeProposalSchema.parse(input);
    if (!this.proposals.has(proposal.id)) {
      throw new Error(`CodexProposalStore: proposal ${proposal.id} not found`);
    }

    this.writeAtomic(proposal);
    this.put(proposal);
    return structuredClone(proposal);
  }

  delete(id: string): void {
    const file = this.filePath(id);
    if (existsSync(file)) {
      rmSync(file, { force: true });
    }
    this.proposals.delete(id);
  }

  private rootDir(): string {
    return join(this.bookRoot, ".swarm", "codex-proposals");
  }

  private filePath(id: string): string {
    return join(this.rootDir(), proposalFileName(id));
  }

  private put(proposal: CodexChangeProposal): void {
    this.proposals.set(proposal.id, structuredClone(proposal));
  }

  private writeAtomic(proposal: CodexChangeProposal): void {
    const dir = this.rootDir();
    mkdirSync(dir, { recursive: true });
    const file = this.filePath(proposal.id);
    const tmp = join(dir, `.tmp-${proposalFileName(proposal.id)}-${randomUUID()}`);

    try {
      writeFileSync(tmp, `${JSON.stringify(proposal, null, 2)}\n`, "utf-8");
      renameSync(tmp, file);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
  }

  private quarantine(fileName: string): void {
    const source = join(this.rootDir(), fileName);
    const corruptDir = join(this.rootDir(), ".corrupt");
    mkdirSync(corruptDir, { recursive: true });

    let destination: string;
    do {
      destination = join(
        corruptDir,
        `${fileName}.${Date.now()}-${randomUUID()}.corrupt`,
      );
    } while (existsSync(destination));

    renameSync(source, destination);
  }
}

function proposalFileName(id: string): string {
  const safe = id.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-").slice(0, 120) || "proposal";
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
}
