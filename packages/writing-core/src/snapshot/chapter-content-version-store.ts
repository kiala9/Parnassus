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

/**
 * Immutable, read-only disk basis used by pure transaction planners.
 * `chapterDir` is book-root-relative and preserves the store's padded versus
 * legacy-unpadded directory selection.
 */
export interface ChapterContentVersionBasis {
  readonly chapter: number;
  readonly chapterDir: string;
  readonly currentText: string | null;
  readonly currentVersion: number | null;
}

const PAD = 4;

export class ChapterContentVersionStore {
  private readonly rootDir: string;

  constructor(options: ChapterContentVersionStoreOptions) {
    this.rootDir = options.rootDir;
  }

  /** Inspect current chapter state without materializing a version sidecar. */
  inspect(chapter: number): Readonly<ChapterContentVersionBasis> {
    const dir = this.existingOrPreferredChapterDir(chapter);
    const textPath = path.join(dir, "text.md");
    const currentVersion = this.readCurrentVersion(dir);
    const hasText = existsSync(textPath);
    if (currentVersion !== null && !hasText) {
      throw new Error(
        `Chapter ${chapter} has content-version ${currentVersion} but no text.md`,
      );
    }
    const chapterDir = path.relative(this.rootDir, dir).split(path.sep).join("/");
    return Object.freeze({
      chapter,
      chapterDir,
      currentText: hasText ? readFileSync(textPath, "utf-8") : null,
      currentVersion,
    });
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
    const textPath = path.join(dir, "text.md");
    const currentVersion = this.readCurrentVersion(dir);
    const hasText = existsSync(textPath);
    if (currentVersion !== null && !hasText) {
      throw new Error(
        `Chapter ${chapter} has content-version ${currentVersion} but no text.md`,
      );
    }
    mkdirSync(dir, { recursive: true });
    if (!hasText) {
      this.writeAtomic(textPath, artifacts.text);
      this.writeVersion(dir, 1);
      return { chapterNumber: chapter, contentVersion: 1 };
    }

    const currentRef = this.ensureMaterialized(chapter, dir);
    const currentText = readFileSync(textPath, "utf-8");
    if (currentText === artifacts.text) {
      return currentRef;
    }

    if (currentRef.contentVersion >= Number.MAX_SAFE_INTEGER) {
      throw new Error(
        `Chapter ${chapter} content-version cannot increment beyond Number.MAX_SAFE_INTEGER`,
      );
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
    if (!Number.isSafeInteger(chapter) || chapter < 0) {
      throw new Error(
        `ChapterContentVersionStore: chapter must be a non-negative safe integer, got ${String(chapter)}`,
      );
    }
    const padded = path.join(this.rootDir, ".swarm", "chapters", String(chapter).padStart(PAD, "0"));
    const unpadded = path.join(this.rootDir, ".swarm", "chapters", String(chapter));
    const paddedExists = existsSync(padded);
    const unpaddedExists = existsSync(unpadded);
    if (padded !== unpadded && paddedExists && unpaddedExists) {
      throw new Error(
        `Chapter ${chapter} has ambiguous padded and legacy chapter directories`,
      );
    }
    if (paddedExists) {
      return padded;
    }
    return unpaddedExists ? unpadded : padded;
  }

  private readCurrentVersion(dir: string): number | null {
    const versionPath = path.join(dir, "content-version.json");
    if (!existsSync(versionPath)) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(versionPath, "utf-8")) as unknown;
    } catch (error) {
      if (error instanceof SyntaxError) {
        return null;
      }
      throw error;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const contentVersion = (parsed as { contentVersion?: unknown }).contentVersion;
    return Number.isSafeInteger(contentVersion) && Number(contentVersion) > 0
      ? Number(contentVersion)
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
