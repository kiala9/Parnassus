# Test fixtures convention

A repo-root `test-fixtures/` directory holds local-only secrets needed for end-to-end manual testing of Parnassus — primarily a real LLM provider profile so dev launches can chat against an actual API without the tester pasting keys into Settings every time.

## Why

Manual smoke of Parnassus's LLM surfaces (composer chat, pipeline begin-chapter, etc.) requires a configured `ProviderProfile` with a real api key. Doing that through the Settings UI on every fresh launch is tedious and risks the key leaking into commit history. This fixture lets you keep the key on disk locally, gitignored.

## Setup

1. From repo root:
   ```bash
   mkdir -p test-fixtures
   cp docs/dev/provider.local.json.example test-fixtures/provider.local.json
   # edit test-fixtures/provider.local.json: replace REPLACE_WITH_REAL_KEY with your real key
   ```

2. Launch dev as normal:
   ```bash
   cd packages/desktop
   corepack pnpm dev
   ```

3. On startup `packages/desktop/main/dev-seed.ts` detects the fixture, calls `providerStore.add(profile)` (idempotent: skip if a profile with that id is already in store), and optionally `setActive`. You'll see in the dev terminal:
   ```
   [dev-seed] seeded provider <id> from test fixture
   ```

## Fixture format

`test-fixtures/provider.local.json` matches the `ProviderProfile` interface from `packages/desktop/shared/ipc-contract.ts`:

```json
{
  "id": "opencode-go-test",
  "label": "OpenCode Go (test)",
  "baseURL": "https://opencode.ai/zen/go/v1",
  "apiKey": "REPLACE_WITH_REAL_KEY",
  "defaultModel": "deepseek-v4-flash",
  "temperature": 0.7,
  "isActive": true
}
```

## Provider examples

### OpenCode Go (recommended for cheap testing)

- Endpoint: `https://opencode.ai/zen/go/v1` (OpenAI Chat Completions shape — drop-in for `OpenAILikeClient`)
- Get key: https://opencode.ai/zen — subscribe to Go ($5 first month, $10/mo after)
- Recommended model: `deepseek-v4-flash` — largest quota allowance (~158k req/month), cheapest tier. Other OpenAI-compatible models: `glm-5.1` / `glm-5` / `kimi-k2.5` / `kimi-k2.6` / `deepseek-v4-pro` / `mimo-v2.5` / `mimo-v2.5-pro`
- Anthropic-compatible models (`minimax-m2.7` / `qwen3.6-plus` etc) post to `/v1/messages` and are **not** drop-in for `OpenAILikeClient` — skip until a real Anthropic adapter lands

### OpenAI direct
```json
{
  "id": "openai-test",
  "label": "OpenAI gpt-4o-mini (test)",
  "baseURL": "https://api.openai.com/v1",
  "apiKey": "sk-...",
  "defaultModel": "gpt-4o-mini",
  "temperature": 0.7,
  "isActive": true
}
```

### DeepSeek direct
```json
{
  "id": "deepseek-test",
  "label": "DeepSeek (test)",
  "baseURL": "https://api.deepseek.com/v1",
  "apiKey": "sk-...",
  "defaultModel": "deepseek-chat",
  "temperature": 0.7,
  "isActive": true
}
```

## Reset / cleanup

Provider profiles are persisted to Electron's userData path encrypted via `safeStorage`. To wipe and re-seed from fixture:

```bash
# Windows
rm -rf "$APPDATA/@muses/desktop"

# macOS
rm -rf ~/Library/Application\ Support/@muses/desktop

# Linux
rm -rf ~/.config/@muses/desktop
```

Then relaunch dev — fixture re-seeds.

To remove just the seeded test provider without wiping everything: open Parnassus → Settings (⌘,) → Providers → Remove.

## Safety

- The repo-root `/test-fixtures/` directory is fully gitignored — every file under it (including this fixture) is local-only. You can never accidentally commit a key by adding it to that dir.
- API keys are encrypted at rest via Electron `safeStorage` once seed lands. The fixture file is the only place where the key sits in plaintext on disk; remove it (or revoke the key) when you're done testing.
- When in doubt, rotate the key in your provider console after sharing it anywhere (chat, screenshots, etc.) — chat histories can outlive your trust window.

## Provenance

Added 2026-05-24 alongside P2-1 → P2-2 transition. See `packages/desktop/main/dev-seed.ts` for the seed implementation.
