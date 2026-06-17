import type {
  AgentName,
  DraftProposal,
  OutlineDocument,
  ProposalMode,
} from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";

import { BaseAgent } from "./base.js";

export type OutlinerMode = ProposalMode;

export interface ColdStartContext {
  readonly premise: string;
  readonly tone: string;
  readonly genre: string;
  readonly targetWords: number;
}

export interface VolumeExpandContext {
  readonly volumeId: string;
  readonly volumeTitle: string;
  readonly existingSiblingTitles: readonly string[];
  readonly bookBibleSummary: string;
}

export interface SingleChapterContext {
  readonly nodeId: string;
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly neighborSummaries: ReadonlyArray<{
    readonly chapter: number;
    readonly title: string;
    readonly summary: string;
  }>;
  readonly bookBibleSummary: string;
}

export interface RestructureContext {
  readonly selectedNodeIds: readonly string[];
  readonly treeSnapshot: string;
}

export type OutlinerInput =
  | {
      readonly mode: "cold-start";
      readonly context: ColdStartContext;
      readonly outlineSnapshot: OutlineDocument;
    }
  | {
      readonly mode: "volume-expand";
      readonly context: VolumeExpandContext;
      readonly outlineSnapshot: OutlineDocument;
    }
  | {
      readonly mode: "single-chapter";
      readonly context: SingleChapterContext;
      readonly outlineSnapshot: OutlineDocument;
    }
  | {
      readonly mode: "restructure";
      readonly context: RestructureContext;
      readonly outlineSnapshot: OutlineDocument;
    };

export class OutlinerAgent extends BaseAgent<OutlinerInput, DraftProposal> {
  override readonly name: AgentName = "outliner";

  protected override get streamsText(): boolean {
    return false;
  }

  protected override buildUserMessage(input: OutlinerInput, ctx: AgentContext): string {
    void ctx;
    switch (input.mode) {
      case "cold-start":
        return this.buildColdStartMessage(input.context, input.outlineSnapshot);
      case "volume-expand":
        return this.buildVolumeExpandMessage(input.context, input.outlineSnapshot);
      case "single-chapter":
        return this.buildSingleChapterMessage(input.context, input.outlineSnapshot);
      case "restructure":
        return this.buildRestructureMessage(input.context, input.outlineSnapshot);
    }
  }

  protected override parseResponse(
    raw: string,
    input: OutlinerInput,
    ctx: AgentContext,
  ): DraftProposal {
    void input;
    void ctx;
    return this.parseDraftProposal(raw);
  }

  private buildColdStartMessage(ctx: ColdStartContext, doc: OutlineDocument): string {
    void ctx;
    void doc;
    throw new Error("Not implemented");
  }

  private buildVolumeExpandMessage(ctx: VolumeExpandContext, doc: OutlineDocument): string {
    void ctx;
    void doc;
    throw new Error("Not implemented");
  }

  private buildSingleChapterMessage(ctx: SingleChapterContext, doc: OutlineDocument): string {
    void ctx;
    void doc;
    throw new Error("Not implemented");
  }

  private buildRestructureMessage(ctx: RestructureContext, doc: OutlineDocument): string {
    void ctx;
    void doc;
    throw new Error("Not implemented");
  }

  private parseDraftProposal(raw: string): DraftProposal {
    void raw;
    throw new Error("Not implemented");
  }
}
