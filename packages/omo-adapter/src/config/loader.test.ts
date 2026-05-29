import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadMusesConfig } from "./loader.js";

describe("loadMusesConfig", () => {
  function withTempDir<T>(fn: (dir: string) => T): T {
    const dir = mkdtempSync(path.join(tmpdir(), "muses-config-"));
    try {
      return fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  function writeProjectConfig(dir: string, body: object): void {
    const configDir = path.join(dir, ".opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      path.join(configDir, "muses.jsonc"),
      `${JSON.stringify(body, null, 2)}\n`,
    );
  }

  it("migrates a v1 routing block before validating the plugin config", () => {
    withTempDir((dir) => {
      writeProjectConfig(dir, {
        bookId: "book-v1-routing",
        routing: {
          defaults: {
            provider: "anthropic",
            model: "claude-sonnet-4",
            temperature: 0.7,
          },
          routes: [
            {
              agent: "writer",
              provider: "anthropic",
              model: "claude-opus-4",
              temperature: 0.8,
            },
          ],
        },
      });

      const loaded = loadMusesConfig({ directory: dir, home: dir });

      expect(loaded.config.routing?.schemaVersion).toBe(2);
      expect(loaded.config.routing?.agents.writer?.models[0]).toMatchObject({
        provider: "anthropic",
        model: "claude-opus-4",
        primary: true,
        tags: [],
        temperature: 0.8,
      });
    });
  });
});
