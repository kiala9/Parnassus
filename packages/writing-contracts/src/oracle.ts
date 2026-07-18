/**
 * Oracle agent — market / ranking intelligence contracts (P9 2B).
 * Independent agent; not a chapter pipeline stage.
 */
import { z } from 'zod'

export const OraclePlatformSchema = z.enum([
  'qidian',
  'tomato', // canonical; fanqie / 番茄 are parser aliases
  'jjwxc',
  'other',
  'unspecified',
])

export const OracleBoardSchema = z.enum([
  'bestseller',
  'new_book',
  'rising',
  'completed',
  'genre_hot',
  'unspecified',
])

export const OracleTimeWindowSchema = z.enum([
  'today',
  'week',
  'month',
  'quarter',
  'unspecified',
])

export const OracleIntentSchema = z.enum([
  'new_book',
  'benchmark',
  'reposition',
  'topic_scan',
  'unspecified',
])

export const OracleInputSchema = z.object({
  query: z.string().min(1),
  platform: OraclePlatformSchema.default('unspecified'),
  genre: z.string().optional(),
  board: OracleBoardSchema.default('unspecified'),
  timeWindow: OracleTimeWindowSchema.default('week'),
  intent: OracleIntentSchema.default('unspecified'),
  bookId: z.string().optional(),
  language: z.enum(['zh', 'en']).default('zh'),
})

export type OracleInput = z.infer<typeof OracleInputSchema>
export type OraclePlatform = z.infer<typeof OraclePlatformSchema>
export type OracleBoard = z.infer<typeof OracleBoardSchema>
export type OracleTimeWindow = z.infer<typeof OracleTimeWindowSchema>
export type OracleIntent = z.infer<typeof OracleIntentSchema>

export const OracleSourceSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  url: z.string().url().optional(),
  publisher: z.string().optional(),
  retrievedAt: z.string().datetime().optional(),
  note: z.string().optional(),
})

export const OracleTitleHitSchema = z.object({
  title: z.string(),
  author: z.string().optional(),
  platform: z.string().optional(),
  rank: z.number().int().positive().optional(),
  genreTags: z.array(z.string()).default([]),
  hook: z.string().optional(),
  whyItMatters: z.string().optional(),
  /** Must cite ≥1 valid source id when ranked / claimed. */
  sourceIds: z.array(z.string()).default([]),
})

export const OracleResearchModeSchema = z.enum(['live', 'partial', 'offline'])

export const OracleRunMetaSchema = z.object({
  provider: z.string(),
  model: z.string(),
  authMode: z.enum(['api_key', 'oauth', 'unknown']),
  researchMode: OracleResearchModeSchema,
  /** From actual response — never requested config alone. */
  agentCount: z.number().int().nonnegative().optional(),
  usedServerTools: z.array(z.string()).default([]),
  degraded: z.boolean().optional(),
  degradeReason: z.string().optional(),
})

export const OracleReportSchema = z
  .object({
    id: z.string().min(1),
    generatedAt: z.string().datetime(),
    agent: z.literal('oracle'),
    input: OracleInputSchema,
    /** Executive blurb ≤ 120 chars (CJK counted as 1). */
    headline: z.string().min(1).max(120),
    /** 3–7 trend bullets. */
    trends: z.array(z.string()).min(3).max(7),
    titles: z.array(OracleTitleHitSchema).default([]),
    opportunities: z.array(z.string()).default([]),
    risks: z.array(z.string()).default([]),
    recommendations: z.array(z.string()).min(1).max(8),
    openers: z
      .array(
        z.object({
          angle: z.string(),
          audience: z.string().optional(),
          avoid: z.string().optional(),
        }),
      )
      .default([]),
    sources: z.array(OracleSourceSchema).default([]),
    runMeta: OracleRunMetaSchema,
    narrative: z.string().optional(),
  })
  .superRefine((report, ctx) => {
    const sourceIds = new Set(report.sources.map((s) => s.id))
    for (let i = 0; i < report.titles.length; i++) {
      const hit = report.titles[i]!
      if (hit.rank !== undefined || hit.sourceIds.length > 0) {
        if (hit.sourceIds.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `titles[${i}] ranked/claimed hit must cite at least one sourceId`,
            path: ['titles', i, 'sourceIds'],
          })
          continue
        }
        for (const sid of hit.sourceIds) {
          if (!sourceIds.has(sid)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `titles[${i}] cites unknown sourceId '${sid}'`,
              path: ['titles', i, 'sourceIds'],
            })
          }
        }
      }
    }
  })

export type OracleSource = z.infer<typeof OracleSourceSchema>
export type OracleTitleHit = z.infer<typeof OracleTitleHitSchema>
export type OracleReport = z.infer<typeof OracleReportSchema>
export type OracleOutput = OracleReport
export type OracleResearchMode = z.infer<typeof OracleResearchModeSchema>
export type OracleRunMeta = z.infer<typeof OracleRunMetaSchema>

/** Transcript artifact — never reverse-parse from resultText. */
export const OracleReportArtifactSchema = z.object({
  kind: z.literal('oracle-report'),
  report: OracleReportSchema,
})

export type OracleReportArtifact = z.infer<typeof OracleReportArtifactSchema>
