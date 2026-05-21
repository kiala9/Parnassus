/**
 * generateDiffView — render a RuntimeStateDelta as three diff projections
 * so the review UI doesn't have to compute them.
 *
 *   - line:      unified terminal diff (-/+ marks, `@@ region @@` headers)
 *   - table:     markdown table for richer UIs
 *   - yamlPatch: human-readable YAML summary of the patch
 *
 * The line diff intentionally avoids depth — it's per-field, not nested
 * JSON. Most reviews care about "what changed in characters/hooks/
 * summaries" not "byte-level structural diff".
 */

import type {
  Character,
  DiffView,
  Hook,
  RuntimeState,
  RuntimeStateDelta,
} from "@muses/writing-contracts";

export function generateDiffView(
  current: RuntimeState,
  delta: RuntimeStateDelta,
): DiffView {
  return {
    line: renderLineDiff(current, delta),
    table: renderTableDiff(current, delta),
    yamlPatch: renderYamlPatch(delta),
  };
}

// ---------------------------------------------------------------------------
// Line diff (terminal-friendly)
// ---------------------------------------------------------------------------

function renderLineDiff(
  current: RuntimeState,
  delta: RuntimeStateDelta,
): string {
  const lines: string[] = [`=== Chapter ${delta.chapter} state changes ===`];

  if (delta.worldClockPatch) {
    lines.push(``, `@@ worldClock @@`);
    if (delta.worldClockPatch.currentChapter !== undefined) {
      lines.push(`- currentChapter: ${current.worldClock.currentChapter}`);
      lines.push(`+ currentChapter: ${delta.worldClockPatch.currentChapter}`);
    }
    if (delta.worldClockPatch.storyTime !== undefined) {
      lines.push(`- storyTime: ${current.worldClock.storyTime ?? "(none)"}`);
      lines.push(`+ storyTime: ${delta.worldClockPatch.storyTime}`);
    }
  }

  if (delta.characterOps) {
    for (const c of delta.characterOps.upsert) {
      const exists = current.characters.find((x) => x.id === c.id);
      lines.push(``, `@@ character/${c.id} ${exists ? "(update)" : "(new)"} @@`);
      if (exists) {
        renderCharacterFieldDiff(exists, c).forEach((l) => lines.push(l));
      } else {
        lines.push(`+ name: ${c.name}`);
        lines.push(`+ role: ${c.role}`);
        if (c.currentLocation) lines.push(`+ currentLocation: ${c.currentLocation}`);
        if (c.currentState) lines.push(`+ currentState: ${c.currentState}`);
      }
    }
    for (const id of delta.characterOps.remove) {
      lines.push(``, `@@ character/${id} (remove) @@`, `- ${id}`);
    }
  }

  if (delta.hookOps) {
    for (const h of delta.hookOps.upsert) {
      const exists = current.hooks.find((x) => x.id === h.id);
      lines.push(``, `@@ hook/${h.id} ${exists ? "(update)" : "(new)"} @@`);
      if (exists) {
        renderHookFieldDiff(exists, h).forEach((l) => lines.push(l));
      } else {
        lines.push(`+ description: ${h.description}`);
        lines.push(`+ status: ${h.status}`);
        lines.push(`+ startChapter: ${h.startChapter}`);
        lines.push(`+ expectedPayoff: ${h.expectedPayoff}`);
      }
    }
    for (const id of delta.hookOps.resolve) {
      lines.push(``, `@@ hook/${id} (resolve) @@`, `+ status: resolved`);
    }
    for (const id of delta.hookOps.defer) {
      lines.push(``, `@@ hook/${id} (defer) @@`, `+ status: deferred`);
    }
    for (const id of delta.hookOps.mention) {
      lines.push(``, `@@ hook/${id} (mention, no advance) @@`);
    }
  }

  for (const summary of delta.summaryAppends) {
    lines.push(``, `@@ summary/ch.${summary.chapter} (append) @@`);
    lines.push(`+ title: ${summary.title}`);
    lines.push(`+ events: ${summary.events}`);
    if (summary.hookActivity) lines.push(`+ hookActivity: ${summary.hookActivity}`);
  }

  if (delta.notes.length > 0) {
    lines.push(``, `@@ notes @@`);
    for (const n of delta.notes) lines.push(`+ ${n}`);
  }

  return lines.join("\n");
}

function renderCharacterFieldDiff(before: Character, after: Character): string[] {
  const lines: string[] = [];
  for (const key of ["role", "currentLocation", "currentState"] as const) {
    if (before[key] !== after[key]) {
      lines.push(`- ${key}: ${before[key] ?? "(none)"}`);
      lines.push(`+ ${key}: ${after[key] ?? "(none)"}`);
    }
  }
  const addedKnown = after.knownInfo.filter((x) => !before.knownInfo.includes(x));
  const removedKnown = before.knownInfo.filter((x) => !after.knownInfo.includes(x));
  for (const k of removedKnown) lines.push(`- knownInfo: ${k}`);
  for (const k of addedKnown) lines.push(`+ knownInfo: ${k}`);
  return lines;
}

function renderHookFieldDiff(before: Hook, after: Hook): string[] {
  const lines: string[] = [];
  for (const key of [
    "status",
    "lastAdvancedChapter",
    "promoted",
    "coreHook",
  ] as const) {
    if (before[key] !== after[key]) {
      lines.push(`- ${key}: ${String(before[key])}`);
      lines.push(`+ ${key}: ${String(after[key])}`);
    }
  }
  if (before.notes !== after.notes) {
    if (before.notes) lines.push(`- notes: ${before.notes}`);
    if (after.notes) lines.push(`+ notes: ${after.notes}`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Table diff (markdown)
// ---------------------------------------------------------------------------

function renderTableDiff(
  current: RuntimeState,
  delta: RuntimeStateDelta,
): string {
  const rows: string[] = [];
  rows.push("| 区块 | 操作 | ID | 摘要 |");
  rows.push("|------|------|----|------|");

  if (delta.worldClockPatch) {
    const parts: string[] = [];
    if (delta.worldClockPatch.currentChapter !== undefined) {
      parts.push(`chapter ${current.worldClock.currentChapter}→${delta.worldClockPatch.currentChapter}`);
    }
    if (delta.worldClockPatch.storyTime !== undefined) {
      parts.push(`time→${delta.worldClockPatch.storyTime}`);
    }
    rows.push(`| worldClock | patch | — | ${parts.join("; ")} |`);
  }

  if (delta.characterOps) {
    for (const c of delta.characterOps.upsert) {
      const exists = current.characters.find((x) => x.id === c.id);
      rows.push(
        `| character | ${exists ? "update" : "new"} | ${c.id} | role=${c.role}; loc=${c.currentLocation ?? "?"} |`,
      );
    }
    for (const id of delta.characterOps.remove) {
      rows.push(`| character | remove | ${id} | — |`);
    }
  }

  if (delta.hookOps) {
    for (const h of delta.hookOps.upsert) {
      const exists = current.hooks.find((x) => x.id === h.id);
      const summary = exists
        ? `${exists.status}→${h.status}; advanced@${h.lastAdvancedChapter}`
        : `new; status=${h.status}; payoff=${h.payoffTiming}`;
      rows.push(`| hook | ${exists ? "advance" : "new"} | ${h.id} | ${summary} |`);
    }
    for (const id of delta.hookOps.resolve) {
      rows.push(`| hook | resolve | ${id} | → resolved |`);
    }
    for (const id of delta.hookOps.defer) {
      rows.push(`| hook | defer | ${id} | → deferred |`);
    }
    for (const id of delta.hookOps.mention) {
      rows.push(`| hook | mention | ${id} | (no advance) |`);
    }
  }

  for (const summary of delta.summaryAppends) {
    rows.push(
      `| summary | append | ch.${summary.chapter} | ${summary.title} |`,
    );
  }

  if (delta.notes.length > 0) {
    rows.push(`| notes | append | — | ${delta.notes.length} note(s) |`);
  }

  return rows.join("\n");
}

// ---------------------------------------------------------------------------
// YAML patch (human-readable, not RFC 6902 strict)
// ---------------------------------------------------------------------------

function renderYamlPatch(delta: RuntimeStateDelta): string {
  const lines: string[] = [];
  lines.push(`# RuntimeState delta for chapter ${delta.chapter}`);
  lines.push(`chapter: ${delta.chapter}`);

  if (delta.worldClockPatch) {
    lines.push(`worldClockPatch:`);
    if (delta.worldClockPatch.currentChapter !== undefined) {
      lines.push(`  currentChapter: ${delta.worldClockPatch.currentChapter}`);
    }
    if (delta.worldClockPatch.storyTime !== undefined) {
      lines.push(`  storyTime: "${escapeYaml(delta.worldClockPatch.storyTime)}"`);
    }
  }

  if (delta.characterOps) {
    const { upsert, remove } = delta.characterOps;
    if (upsert.length || remove.length) {
      lines.push(`characterOps:`);
      if (upsert.length) {
        lines.push(`  upsert: [${upsert.map((c) => c.id).join(", ")}]`);
      }
      if (remove.length) {
        lines.push(`  remove: [${remove.join(", ")}]`);
      }
    }
  }

  if (delta.hookOps) {
    const { upsert, mention, resolve, defer } = delta.hookOps;
    if (upsert.length || mention.length || resolve.length || defer.length) {
      lines.push(`hookOps:`);
      if (upsert.length) {
        lines.push(`  upsert: [${upsert.map((h) => h.id).join(", ")}]`);
      }
      if (mention.length) {
        lines.push(`  mention: [${mention.join(", ")}]`);
      }
      if (resolve.length) {
        lines.push(`  resolve: [${resolve.join(", ")}]`);
      }
      if (defer.length) {
        lines.push(`  defer: [${defer.join(", ")}]`);
      }
    }
  }

  if (delta.summaryAppends.length) {
    lines.push(
      `summaryAppends: [${delta.summaryAppends.map((s) => `ch.${s.chapter}`).join(", ")}]`,
    );
  }

  if (delta.notes.length) {
    lines.push(`notes:`);
    for (const n of delta.notes) lines.push(`  - "${escapeYaml(n)}"`);
  }

  return lines.join("\n");
}

function escapeYaml(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
