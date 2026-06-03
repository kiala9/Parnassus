export interface ParsedRole {
  name: string;
  tier: string;
  content: string;
}

export function parseRoles(rolesText: string | null | undefined): ParsedRole[] {
  if (!rolesText?.trim()) return [];
  const normalized = rolesText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  const blocks = normalized
    .split(/^---ROLE---\s*$/m)
    .map((block) => block.trim())
    .filter(Boolean);
  const roles: ParsedRole[] = [];

  for (const block of blocks) {
    const [header, ...contentParts] = block.split(/^---CONTENT---\s*$/m);
    if (!header || contentParts.length === 0) continue;

    const name = /^\s*name:\s*(.+?)\s*$/m.exec(header)?.[1]?.trim();
    if (!name) continue;

    const tier = /^\s*tier:\s*(.+?)\s*$/m.exec(header)?.[1]?.trim() ?? "";
    const content = contentParts.join("---CONTENT---").trim();
    roles.push({ name, tier, content });
  }

  return roles;
}

export function selectRelevantRoles(
  roles: ReadonlyArray<ParsedRole>,
  protagonist: string | undefined,
  planBody: string,
  cap: number,
): ParsedRole[] {
  if (roles.length === 0 || cap <= 0) return [];

  const validRoles = roles.filter((role) => role.name.length > 1);
  const selected: ParsedRole[] = [];
  const selectedNames = new Set<string>();
  const add = (role: ParsedRole | undefined) => {
    if (!role || selectedNames.has(role.name)) return;
    selected.push(role);
    selectedNames.add(role.name);
  };

  add(
    validRoles.find((role) => protagonist !== undefined && role.name === protagonist)
    ?? validRoles.find((role) => role.tier === "major"),
  );

  const mentioned = validRoles
    .map((role, index) => ({ role, index, mention: planBody.indexOf(role.name) }))
    .filter((entry) => entry.mention >= 0)
    .sort((a, b) => a.mention - b.mention || a.index - b.index);

  for (const entry of mentioned) {
    add(entry.role);
  }

  return selected.slice(0, cap);
}

export function protagonistName(bookRules: string | null | undefined): string | undefined {
  if (!bookRules?.trim()) return undefined;

  const lines = bookRules.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const protagonist = /^(\s*)protagonist:\s*$/.exec(line);
    if (!protagonist) continue;

    const parentIndent = protagonist[1]!.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      const childLine = lines[j] ?? "";
      if (childLine.trim() === "" || childLine.trim() === "---") continue;

      const childIndent = /^(\s*)/.exec(childLine)?.[1]?.length ?? 0;
      if (childIndent <= parentIndent) break;

      const name = /^\s*name:\s*(.+?)\s*$/.exec(childLine)?.[1]?.trim();
      if (name) return unquote(name);
    }
  }

  return undefined;
}

export function extractSection(content: string | null | undefined, heading: string): string | undefined {
  if (!content?.trim() || !heading.trim()) return undefined;

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start < 0) return undefined;

  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^##\s/.test(line)) break;
    body.push(line);
  }

  const text = body.join("\n").trim();
  return text || undefined;
}

function unquote(value: string): string {
  return value.replace(/^["'](.+)["']$/, "$1").trim();
}
