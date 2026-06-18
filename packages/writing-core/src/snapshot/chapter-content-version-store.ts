import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { OutlineContentRef } from "@muses/writing-contracts";

export interface ChapterArtifacts {
  readonly text: string;
}

export interface ChapterContentVersionStoreOptions {
  readonly rootDir: string;
}

const PAD = 4;

export class ChapterContentVersionStore {
  private readonly rootDir: string;

  constructor(options: ChapterContentVersionStoreOptions) {
    this.rootDir = options.rootDir;
  }

  captureRef(chapter: number): OutlineContentRef | null {
    const dir = this.existingOrPreferredChapterDir(chapter);
    const textPath = path.join(dir, "text.md");
    if (!existsSync(textPath)) {
      return null;
    }

    return this.ensureMaterialized(chapter, dir);
  }

  readVersion(ref: OutlineContentRef): ChapterArtifacts | null {
    const dir = this.existingOrPreferredChapterDir(ref.chapterNumber);
    const current = this.readCurrentVersion(dir);
    if (current === null) {
      if (existsSync(path.join(dir, "text.md"))) {
        this.ensureMaterialized(ref.chapterNumber, dir);
      } else {
        return null;
      }
    }

    const refreshedCurrent = this.readCurrentVersion(dir);
    if (refreshedCurrent === null) {
      return null;
    }
    if (ref.contentVersion === refreshedCurrent) {
      const textPath = path.join(dir, "text.md");
      return existsSync(textPath) ? { text: readFileSync(textPath, "utf-8") } : null;
    }

    const historicalPath = path.join(dir, ".history", String(ref.contentVersion), "text.md");
    return existsSync(historicalPath)
      ? { text: readFileSync(historicalPath, "utf-8") }
      : null;
  }

  commitVersion(chapter: number, artifacts: ChapterArtifacts): OutlineContentRef {
    const dir = this.existingOrPreferredChapterDir(chapter);
    mkdirSync(dir, { recursive: true });
    const textPath = path.join(dir, "text.md");
    if (!existsSync(textPath)) {
      this.writeAtomic(textPath, artifacts.text);
      this.writeVersion(dir, 1);
      return { chapterNumber: chapter, contentVersion: 1 };
    }

    const currentRef = this.ensureMaterialized(chapter, dir);
    const currentText = readFileSync(textPath, "utf-8");
    if (currentText === artifacts.text) {
      return currentRef;
    }

    const nextVersion = currentRef.contentVersion + 1;
    this.archiveText(dir, currentRef.contentVersion, currentText);
    this.writeAtomic(textPath, artifacts.text);
    this.writeVersion(dir, nextVersion);
    return { chapterNumber: chapter, contentVersion: nextVersion };
  }

  currentVersion(chapter: number): number | null {
    return this.readCurrentVersion(this.existingOrPreferredChapterDir(chapter));
  }

  private ensureMaterialized(chapter: number, dir: string): OutlineContentRef {
    const current = this.readCurrentVersion(dir);
    if (current !== null) {
      return { chapterNumber: chapter, contentVersion: current };
    }

    const textPath = path.join(dir, "text.md");
    if (!existsSync(textPath)) {
      throw new Error(`Chapter ${chapter} has no text.md to materialize`);
    }
    this.writeVersion(dir, 1);
    return { chapterNumber: chapter, contentVersion: 1 };
  }

  private existingOrPreferredChapterDir(chapter: number): string {
    const padded = path.join(this.rootDir, ".swarm", "chapters", String(chapter).padStart(PAD, "0"));
    if (existsSync(padded)) {
      return padded;
    }
    const unpadded = path.join(this.rootDir, ".swarm", "chapters", String(chapter));
    return existsSync(unpadded) ? unpadded : padded;
  }

  private readCurrentVersion(dir: string): number | null {
    const versionPath = path.join(dir, "content-version.json");
    if (!existsSync(versionPath)) {
      return null;
    }
    const parsed = JSON.parse(readFileSync(versionPath, "utf-8")) as { contentVersion?: unknown };
    return Number.isInteger(parsed.contentVersion) && Number(parsed.contentVersion) > 0
      ? Number(parsed.contentVersion)
      : null;
  }

  private writeVersion(dir: string, contentVersion: number): void {
    mkdirSync(dir, { recursive: true });
    this.writeAtomic(
      path.join(dir, "content-version.json"),
      `${JSON.stringify({ contentVersion }, null, 2)}\n`,
    );
  }

  private archiveText(dir: string, version: number, text: string): void {
    const archivePath = path.join(dir, ".history", String(version), "text.md");
    mkdirSync(path.dirname(archivePath), { recursive: true });
    this.writeAtomic(archivePath, text);
  }

  private writeAtomic(filePath: string, content: string): void {
    mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    writeFileSync(tmpPath, content, "utf-8");
    renameSync(tmpPath, filePath);
  }
}
