# P2-2 ext · Chat Message Versioning — Design Spec

> **Status**: brainstormed 2026-05-24. Last sub-project of P2-2 chat slice before final ship + dual review.
> **Branch target**: `feat/gui-rewrite` (continues post `dbc100b`).
> **Parent**: [docs/superpowers/specs/2026-05-24-p2-2-composer-real-llm-design.md](2026-05-24-p2-2-composer-real-llm-design.md). This sub closes the only open ChatGPT-parity gap left by the Retry feature (no `< 2/2 >` navigator after retry).

## Goal

When user clicks Retry on an assistant message, the new generation is added as a **sibling version in the same group** (not a replacement). Each assistant message that has siblings shows a `< N/M >` navigator in its MessageActions row; clicking switches the displayed version. Active version is persisted to `session.json` so it survives restart and stays consistent across tabs/windows.

## Data model

Two optional fields on `ChatMessage`:

```ts
// shared/session.ts
interface ChatMessage {
  id; role; content; createdAt; tokens?; metadata?  // existing
  versionGroupId?: string   // genId('grp'); shared by sibling versions
  versionIndex?: number     // 0-based; unique within group
}
```

One field on `Session`:

```ts
interface Session {
  ...existing...
  activeVersionByGroup?: Record<string, number>  // groupId → active index
}
```

**Group formation:**
- Group only contains role='assistant' messages
- First-time generation: no group fields (legacy / no siblings)
- Retry creates a group if absent, copying the existing msg into it as index 0; new msg becomes index 1
- Subsequent retry: bumps max + 1
- Newly-appended version is always active (highest index becomes active)

**Schema migration:** lazy. Sessions without `versionGroupId` or `activeVersionByGroup` work as today (no nav rendered, no filter). New `activeVersionByGroup` is `{}` by default.

## SessionStore

New method:

```ts
setActiveVersion(input: {id; scope; bookRoot?} & { versionGroupId: string; versionIndex: number }): void
  // Throws if (a) the group has no messages with that versionIndex
  // Mutates session.activeVersionByGroup[versionGroupId] = versionIndex
  // Bumps updatedAt
  // Writes back
```

Modified method:

```ts
appendAssistantOnly(input: ... existing fields ... + {
  versionGroupId?: string
  versionIndex?: number
}): ChatMessage
  // If groupId given: tag the new ChatMessage with both fields
  // Also set session.activeVersionByGroup[groupId] = versionIndex (mark as active)
  // Otherwise: behave as today (no group fields)
```

Modified method:

```ts
dropMessagesAfter(...): void
  // Existing logic + AFTER computing dropped set:
  // Collect dropped messages' groupIds → for each groupId, check if any remaining message has that groupId → if none, delete session.activeVersionByGroup[groupId]
```

## IPC additions

```ts
// shared/ipc-contract.ts
'session:set-active-version': { sessionId; versionGroupId: string; versionIndex: number }
// response: SessionRef
```

Behavior of existing `session:regenerate-last`:
- Find last visible assistant message (filter session.messages through active-version-by-group)
- Determine the message's `versionGroupId`. If absent: assign a new `genId('grp')`, mutate that message's `versionGroupId = newGroupId, versionIndex = 0` in-store (via a new internal method or inline within handler — adds 1 small store method)
- Compute newIndex = max existing in group + 1
- Build LLM history using the active (currently visible) version content
- Call llm.chat
- appendAssistantOnly with versionGroupId + newIndex (which becomes active)
- Broadcast event:session-updated
- Return { assistantMsg }

For `session:edit-and-resend`: drop logic stays as-is; dropMessagesAfter automatically cleans activeVersionByGroup entries whose groupIds vanish.

## Renderer

`useSession`: new method `setActiveVersion(versionGroupId, versionIndex)`. Sync IPC, sending=false (no LLM). After IPC the session-updated event triggers re-read.

**Visible messages filtering** in useSession's derived `visibleSession`:
```ts
const visible = useMemo(() => {
  if (!session) return null
  const activeByGroup = session.activeVersionByGroup ?? {}
  const filtered = session.messages.filter((m) => {
    if (!m.versionGroupId) return true
    const activeIdx = activeByGroup[m.versionGroupId]
    return m.versionIndex === activeIdx
  })
  // Also filter pendingReplaceIds (existing logic)
  return { ...session, messages: pendingReplaceIds.size > 0 ? filtered.filter(m => !pendingReplaceIds.has(m.id)) : filtered }
}, [session, pendingReplaceIds])
```

**Group size + nav info** — `useSession` exposes a derived helper:
```ts
// returns { groupSize: number; currentIndex: number; canPrev: boolean; canNext: boolean } | null
getVersionNav(msgId: string): VersionNav | null
```

Or `useSession` returns the full `activeVersionByGroup` and `messagesByGroup` and renderer computes. Either is fine — pick the more ergonomic. Recommend exposing both: `activeVersionByGroup`, `messageGroups: Map<groupId, ChatMessage[]>` (computed). Component code does the rest.

**Message component:** when `msg.versionGroupId` is set AND `messageGroups[groupId].length > 1`, render navigator inside MessageActions:

```tsx
{groupSize > 1 && (
  <span className="msg-version-nav">
    <button onClick={onPrev} disabled={!canPrev}>‹</button>
    <span>{currentIndex + 1}/{groupSize}</span>
    <button onClick={onNext} disabled={!canNext}>›</button>
  </span>
)}
```

CSS: subtle, inline within action row.

**Wire** from CanvasView through Thread to Message: pass `onSetActiveVersion(versionGroupId, versionIndex)` and `messageGroups` map.

## Multi-turn context

`session-handlers.appendMessage`, `regenerate-last`, `edit-and-resend` all build LLM history. They must filter through `activeVersionByGroup` before mapping to LLM messages. Otherwise LLM sees ALL assistant versions which is confusing. New helper in handlers:

```ts
function activeMessages(session: Session): ChatMessage[] {
  const active = session.activeVersionByGroup ?? {}
  return session.messages.filter(m => !m.versionGroupId || m.versionIndex === active[m.versionGroupId])
}
```

Use in all three handlers for LLM history construction.

## Tests

Unit (session-store):
- appendAssistantOnly with versionGroupId tags new msg + sets active
- setActiveVersion mutates + bumps updatedAt; throws for unknown index
- dropMessagesAfter cleans activeVersionByGroup for fully-dropped groups
- Sessions without versioning data work as before

Unit (session-handlers):
- regenerate-last first time: tags previous assistant as group index 0, new assistant as index 1, active=1
- regenerate-last second time: increments index in same group, active=new
- set-active-version IPC happy path
- multi-turn context uses active version only

Renderer (use-session):
- visible session filters non-active group members
- messageGroups derivation
- setActiveVersion calls IPC

Smoke (manual):
1. Chat normally → 1 user + 1 assistant (no group fields, no nav)
2. Click Retry → group forms (size 2), nav `< 2/2 >` appears on the new assistant
3. Click `‹` → switches to v1; multi-turn context now sends v1 in next turn
4. Send another message → LLM uses v1 history; new turn appears
5. Retry on the new assistant → group size 2 on it, separate from first group
6. Edit the user message → old assistant + its group versions all dropped, fresh assistant appears

## Out of scope

- Conversation branching (edit creates new branch with separate history). Stays YAGNI; edit hard-drops the conversation tail including group versions.
- Version metadata (timestamps per version, "thumbs up", etc.). Just content + index.
- Garbage collection of old versions. All stored. Revisit if session.json bloat becomes an issue.
- Per-version model attribution (showing which model generated which version). Could come with P4 popovers.
- Streaming a regenerated version inline within the existing bubble (replacing only the body). Current pattern: thinking ghost bubble appears below, then replaces. Acceptable.

## Locked decisions

| Decision | Locked value |
|---|---|
| Schema fields | `versionGroupId?: string` + `versionIndex?: number` on ChatMessage; `activeVersionByGroup?: Record<string, number>` on Session |
| First retry handling | Tag existing last assistant as index 0 (group created), new as index 1, active=1 |
| Active persistence | Stored in session.json (durable across restart + cross-tab consistent) |
| Restart default active | Whatever's in activeVersionByGroup; not auto-bumped to latest |
| Edit handling | Drops group entirely (no branching) |
| Multi-turn context | Uses active version content for LLM history |
| Migration | Lazy — legacy sessions render as-is |
