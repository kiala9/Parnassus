import { z } from "zod";

import {
  CompileErrorV0Schema,
  CompileStatsV0Schema,
  RequirementResultV0Schema,
} from "./milestone1-context-compiler.js";
import {
  CompilationKeySchema,
  ExecutionRootKeySchema,
  RepeatableReadBasesSchema,
} from "./milestone1-execution-context.js";
import { Sha256Schema } from "./writer-context-contract.js";

const NonBlankStringSchema = z.string().refine((value) => value.trim().length > 0, {
  message: "Expected a non-blank string",
});

export const BlockedWriterContextBuildResultV0Schema = z.object({
  status: z.literal("BLOCKED"),
  targetAgent: z.literal("WRITER"),
  requirements: z.array(RequirementResultV0Schema),
  blockers: z.array(CompileErrorV0Schema).min(1),
  stats: CompileStatsV0Schema,
}).strict();

export const ReadyWriterContextBuildResultV0Schema = z.object({
  status: z.literal("READY"),
  targetAgent: z.literal("WRITER"),
  executionContextId: Sha256Schema,
  agentContextId: Sha256Schema,
  executionRootKey: ExecutionRootKeySchema,
  compilationKey: CompilationKeySchema,
  compilationKeyHash: Sha256Schema,
  repeatableReadBases: RepeatableReadBasesSchema,
  requirements: z.array(RequirementResultV0Schema),
  blockers: z.tuple([]),
  stats: CompileStatsV0Schema,
  coreHash: Sha256Schema,
  bundleId: NonBlankStringSchema,
  bundleHash: Sha256Schema,
  validationSubjectHash: Sha256Schema,
  validationPlanHash: Sha256Schema,
}).strict();

export const WriterContextBuildResultV0Schema = z.discriminatedUnion("status", [
  BlockedWriterContextBuildResultV0Schema,
  ReadyWriterContextBuildResultV0Schema,
]);

export type BlockedWriterContextBuildResultV0 = z.infer<
  typeof BlockedWriterContextBuildResultV0Schema
>;
export type ReadyWriterContextBuildResultV0 = z.infer<
  typeof ReadyWriterContextBuildResultV0Schema
>;
export type WriterContextBuildResultV0 = z.infer<typeof WriterContextBuildResultV0Schema>;
