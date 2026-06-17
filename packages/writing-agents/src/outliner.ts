import type {
  AgentName,
  DraftProposal,
  OutlineDocument,
  ProposalMode,
} from "@muses/writing-contracts";
import { DraftProposalSchema } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";

import { BaseAgent, extractJsonObject } from "./base.js";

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
    const parsed = extractJsonObject(raw);
    const result = DraftProposalSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(
        `OutlinerAgent: invalid json - DraftProposal validation failed: ${result.error.message}`,
      );
    }

    const draft = result.data;
    const agentIds = new Set<string>();
    const tempIds = new Set<string>();

    for (const item of draft.items) {
      if (agentIds.has(item.agentItemId)) {
        throw new Error(`OutlinerAgent: duplicate agentItemId: ${item.agentItemId}`);
      }
      agentIds.add(item.agentItemId);

      if (item.tempId !== undefined) {
        if (tempIds.has(item.tempId)) {
          throw new Error(`OutlinerAgent: duplicate tempId: ${item.tempId}`);
        }
        tempIds.add(item.tempId);
      }
    }

    for (const item of draft.items) {
      for (const dep of item.dependsOn) {
        if (dep === item.agentItemId) {
          throw new Error(`OutlinerAgent: self-dependency in item ${item.agentItemId}`);
        }
        if (!agentIds.has(dep)) {
          throw new Error(`OutlinerAgent: unknown dependsOn ref ${dep} in item ${item.agentItemId}`);
        }
      }
    }

    return draft;
  }
}
