# Parnassus test fixtures

Local-only test data: pre-configured LLM provider profiles for manual smoke testing during development. **None of these files are ever committed to git** (this directory uses default-deny `.gitignore` + repo-root double-safety).

## Why this exists

Manual smoke of Parnassus's LLM-routing surfaces (composer chat → real LLM, pipeline begin-chapter, etc.) needs a configured `ProviderProfile` with a real API key. Doing that manually through the Settings UI on every fresh launch is tedious and risks leaking the key into commit history. This fixture lets you keep the key on disk locally, with multiple layers of `.gitignore` protection.

## Setup

1. Copy the example:
   ```bash
   cp provider.local.json.example provider.local.json
   ```
2. Edit `provider.local.json`:
   - `apiKey`: paste your real key
   - `baseURL` / `defaultModel`: change if using a different provider
   - `isActive: true` — auto-becomes the active provider on dev launch
3. Launch dev as normal:
   ```bash
   cd packages/desktop
   corepack pnpm dev
   ```
4. On startup `main/dev-seed.ts` detects the fixture, calls `providerStore.add(profile)` (idempotent — skip if a profile with that id already exists), and optionally `setActive`. You'll see:
   ```
   [dev-seed] seeded provider opencode-go-test from test fixture
   ```
   in the dev terminal.

## Provider examples

### OpenCode Go (recommended for cheap testing)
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
- Endpoint speaks OpenAI Chat Completions shape — drop-in for `OpenAILikeClient`.
- `deepseek-v4-flash` model has the largest quota allowance (~158k req/month) and is the cheapest tier — use for smoke unless testing model-specific behavior.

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

To remove just the seeded test provider without wiping everything, open Parnassus → Settings (⌘,) → Providers tab → Remove.

## Safety notes

- `.gitignore` in this directory is default-deny with an explicit whitelist for `.gitignore` / `README.md` / `*.example`. Any new file you drop here is automatically untracked unless you explicitly allowlist it.
- The repo-root `.gitignore` also lists `packages/desktop/test-fixtures/*` with the same whitelist as belt-and-suspenders. Either layer alone would protect; both layers protect even if one is accidentally edited.
- `provider.local.json` is the canonical fixture name detected by `dev-seed.ts`. You can have other local fixtures with different names — they'll be gitignored too but won't auto-seed.
- API keys are stored encrypted at rest via Electron `safeStorage` after seed lands. The fixture file is the only place where the key sits in plaintext on disk; remove it (or revoke the key) when you're done testing.
