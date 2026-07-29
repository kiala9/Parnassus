import * as z from "zod";
import { defineToolDefinition } from "./define-tool.js";

export const AskQuestionOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  consequence: z.string().min(1).optional(),
  slotId: z.string().min(1).optional(),
}).strict();

export type AskQuestionOption = z.infer<typeof AskQuestionOptionSchema>;

const AskQuestionProgressSchema = z.object({
  current: z.number().int().min(0),
  total: z.number().int().positive(),
  label: z.string().min(1).optional(),
}).strict();

const AskQuestionImpactReviewSchema = z.object({
  affected: z.array(z.object({
    key: z.string().min(1),
    reason: z.string().min(1),
  }).strict()).min(1),
}).strict();

const NewAskQuestionSchema = z.object({
  mode: z.literal("new"),
  questionId: z.string().min(1),
  question: z.string().min(1),
  anchorKey: z.string().min(1).optional(),
  progress: AskQuestionProgressSchema.optional(),
  impactReview: AskQuestionImpactReviewSchema.optional(),
  options: z.array(AskQuestionOptionSchema).min(2).max(3),
  allowFreeform: z.boolean().optional(),
  allowSkip: z.boolean().optional(),
  allowCancel: z.boolean().optional(),
}).strict();

const RerollAskQuestionSchema = z.object({
  mode: z.literal("reroll"),
  questionId: z.string().min(1),
  revision: z.number().int().positive(),
  replacements: z.array(
    AskQuestionOptionSchema.extend({
      slotId: z.string().min(1),
    }).strict(),
  ).min(1).max(3),
}).strict();

export const AskUserQuestionParamsSchema = z.discriminatedUnion("mode", [
  NewAskQuestionSchema,
  RerollAskQuestionSchema,
]);

export type AskUserQuestionParams = z.infer<typeof AskUserQuestionParamsSchema>;

export const AskQuestionResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("option"),
    optionId: z.string().min(1),
    note: z.string().trim().min(1).optional(),
  }).strict(),
  z.object({
    kind: z.literal("freeform"),
    text: z.string().trim().min(1),
  }).strict(),
  z.object({
    kind: z.literal("skipped"),
  }).strict(),
  z.object({
    kind: z.literal("cancelled"),
  }).strict(),
]);

export type AskQuestionResponse = z.infer<typeof AskQuestionResponseSchema>;

export const askUserQuestionTool = defineToolDefinition({
  name: "ask_user_question",
  description:
    "向用户提出一个必须由其判断的问题。一次只问一道题，提供 2-3 个互斥候选并允许自由回答、跳过或取消。",
  params: AskUserQuestionParamsSchema,
});
