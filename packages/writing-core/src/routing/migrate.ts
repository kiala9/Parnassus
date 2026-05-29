import { z } from "zod";
import {
  AgentNameSchema,
  ChapterTagSchema,
  ModelClassSchema,
  RouterConfigSchema,
  RouterDefaultsSchema,
  RetryPolicySchema,
  type AgentName,
  type ChapterTag,
  type ModelRoute,
  type RouterConfig,
} from "@muses/writing-contracts";

export interface MigratedRouterConfig {
  config: RouterConfig;
  warnings: string[];
}

const LegacyRouteWhenSchema = z.object({
  chapterTag: ChapterTagSchema.optional(),
  chapterRange: z
    .object({
      from: z.number().int().nonnegative().optional(),
      to: z.number().int().nonnegative().optional(),
    })
    .optional(),
  mode: z.string().optional(),
  intentTag: z.string().optional(),
});

const LegacyRouteSchema = z.object({
  agent: AgentNameSchema,
  when: LegacyRouteWhenSchema.optional(),
  mode: z.string().optional(),
  provider: z.string().optional(),
  model: z.string(),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().positive().optional(),
  retries: RetryPolicySchema.optional(),
});

const LegacyRouterConfigSchema = z.object({
  defaults: RouterDefaultsSchema,
  routes: z.array(LegacyRouteSchema).default([]),
  proseModelClass: ModelClassSchema.optional(),
  allowStyleClassMixing: z.boolean().optional().default(false),
});

type LegacyRoute = z.infer<typeof LegacyRouteSchema>;

export function migrateRouterConfig(raw: unknown): MigratedRouterConfig {
  if (isRecord(raw) && raw.schemaVersion === 2) {
    return { config: RouterConfigSchema.parse(raw), warnings: [] };
  }

  const legacy = LegacyRouterConfigSchema.parse(raw);
  const warnings: string[] = [];
  const agents: Partial<Record<AgentName, { models: ModelRoute[] }>> = {};
  const mergeKeys = new Map<AgentName, Map<string, ModelRoute>>();
  const primaryAssigned = new Set<AgentName>();

  for (const route of legacy.routes) {
    const agentModels = (agents[route.agent] ??= { models: [] });
    const agentKeys = getAgentKeys(mergeKeys, route.agent);
    const dropped = droppedConditions(route);
    const tags = tagsFor(route, dropped);
    let primary = false;

    if (dropped.length > 0) {
      warnings.push(
        `Dropped unsupported routing condition(s) for agent ${route.agent}: ${dropped.join(
          ", ",
        )}`,
      );
    } else if (tags.length === 0 && !primaryAssigned.has(route.agent)) {
      primary = true;
      primaryAssigned.add(route.agent);
    }

    const provider = route.provider ?? legacy.defaults.provider;
    const key = JSON.stringify([
      provider,
      route.model,
      route.temperature,
      route.maxTokens ?? null,
    ]);
    const existing = agentKeys.get(key);
    if (existing) {
      existing.primary = existing.primary || primary;
      for (const tag of tags) {
        if (!existing.tags.includes(tag)) existing.tags.push(tag);
      }
      continue;
    }

    const model: ModelRoute = {
      id: `${route.model}-${agentModels.models.length + 1}`,
      provider,
      model: route.model,
      primary,
      tags: [...tags],
      temperature: route.temperature,
      ...(route.maxTokens !== undefined ? { maxTokens: route.maxTokens } : {}),
      ...(route.retries !== undefined ? { retries: route.retries } : {}),
    };
    agentModels.models.push(model);
    agentKeys.set(key, model);
  }

  const config = RouterConfigSchema.parse({
    schemaVersion: 2,
    agents,
    defaults: legacy.defaults,
    ...(legacy.proseModelClass !== undefined
      ? { proseModelClass: legacy.proseModelClass }
      : {}),
    allowStyleClassMixing: legacy.allowStyleClassMixing,
  });

  return { config, warnings };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getAgentKeys(
  mergeKeys: Map<AgentName, Map<string, ModelRoute>>,
  agent: AgentName,
): Map<string, ModelRoute> {
  let keys = mergeKeys.get(agent);
  if (!keys) {
    keys = new Map<string, ModelRoute>();
    mergeKeys.set(agent, keys);
  }
  return keys;
}

function droppedConditions(route: LegacyRoute): string[] {
  const dropped: string[] = [];
  if (route.mode !== undefined) dropped.push("mode");
  if (route.when?.mode !== undefined) dropped.push("when.mode");
  if (route.when?.intentTag !== undefined) dropped.push("when.intentTag");
  if (route.when?.chapterRange !== undefined) dropped.push("when.chapterRange");
  return dropped;
}

function tagsFor(route: LegacyRoute, dropped: string[]): ChapterTag[] {
  if (dropped.length > 0) return [];
  return route.when?.chapterTag ? [route.when.chapterTag] : [];
}
