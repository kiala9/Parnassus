/**
 * Stable, short, lexicographically-sortable IDs for events / proposals /
 * audit reports. Time prefix + 6-char random suffix. Good enough until
 * P2 adds proper UUIDv7 if needed.
 */

import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

function randomSuffix(length = 6): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return out;
}

export function genId(prefix: string): string {
  const ts = Date.now().toString(36);
  return `${prefix}-${ts}-${randomSuffix()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
