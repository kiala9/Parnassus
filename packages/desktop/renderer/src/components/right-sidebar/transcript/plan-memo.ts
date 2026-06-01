export interface PlanFrontmatter {
  chapter: number
  goal: string
  chapterTag?: string
  isGoldenOpening: boolean
  threadRefs: string[]
}

export interface HookEntry {
  id?: string
  title: string
  outcome?: string
  transition?: { from: string; to: string }
  isNew?: boolean
}

export interface KeyChoice {
  subject: string
  decision: string
  why?: string
  interest?: string
  character?: string
}

export interface TransitionTask {
  label?: string
  text: string
}

export interface ChapterEndChange {
  dimension?: string
  text: string
}

export interface HookLedger {
  open: HookEntry[]
  advance: HookEntry[]
  resolve: HookEntry[]
  defer: HookEntry[]
}

export interface ParsedPlan {
  frontmatter: PlanFrontmatter
  currentTask: string
  readerExpectation: string[]
  payoff: { deliver: string[]; defer: string[] }
  transitionTasks: TransitionTask[]
  keyChoices: KeyChoice[]
  chapterEndChanges: ChapterEndChange[]
  hookLedger: HookLedger
  guardrails: string[]
}

const stripBold = (s: string): string => s.replace(/\*\*/g, '').trim()
const isItem = (line: string): boolean => /^\s*(?:[-*]|\d+[.)、])/.test(line)
const stripMarker = (line: string): string =>
  line.replace(/^\s*(?:[-*]|\d+[.)、])\s*/, '').trim()

function stripOuterFence(raw: string): string {
  const t = raw.trim()
  if (!t.startsWith('```')) return raw
  const lines = t.split('\n')
  lines.shift()
  if (lines[lines.length - 1]?.trim().startsWith('```')) lines.pop()
  return lines.join('\n')
}

function splitFrontmatter(text: string): { fmLines: string[]; body: string } | null {
  const lines = text.split('\n')
  if (lines[0]?.trim() !== '---') return null
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.trim() === '---') {
      return { fmLines: lines.slice(1, i), body: lines.slice(i + 1).join('\n') }
    }
  }
  return null
}

function parseFrontmatter(fmLines: string[]): PlanFrontmatter | null {
  const unquote = (s: string): string => s.trim().replace(/^["'“]|["'”]$/g, '')
  let chapter = Number.NaN
  let goal = ''
  let chapterTag: string | undefined
  let isGoldenOpening = false
  const threadRefs: string[] = []

  for (const line of fmLines) {
    const kv = line.match(/^([A-Za-z][A-Za-z0-9_]*)\s*:\s*(.*)$/)
    if (!kv) {
      const li = line.match(/^\s*-\s*(.+)$/)
      if (li) threadRefs.push(unquote(li[1]!))
      continue
    }
    const key = kv[1]!.toLowerCase()
    const val = kv[2]!.trim()
    if (key === 'chapter') chapter = Number(val)
    else if (key === 'goal') goal = unquote(val)
    else if (key === 'chaptertag') { if (val) chapterTag = val }
    else if (key === 'isgoldenopening') isGoldenOpening = /^true$/i.test(val)
    else if (key === 'threadrefs') {
      const inline = val.match(/^\[(.*)\]$/)
      if (inline) {
        for (const s of inline[1]!.split(/[,，]/)) {
          const t = unquote(s)
          if (t) threadRefs.push(t)
        }
      }
    }
  }
  if (!goal) return null
  return {
    chapter: Number.isFinite(chapter) ? chapter : 0,
    goal,
    ...(chapterTag ? { chapterTag } : {}),
    isGoldenOpening,
    threadRefs,
  }
}

interface Section {
  heading: string
  lines: string[]
}

function splitSections(body: string): Section[] {
  const out: Section[] = []
  let cur: Section | null = null
  for (const line of body.split('\n')) {
    const h = line.match(/^##\s+(.*)$/)
    if (h) {
      cur = { heading: h[1]!.trim(), lines: [] }
      out.push(cur)
    } else if (cur) {
      cur.lines.push(line)
    }
  }
  return out
}

function section(sections: Section[], ...keywords: string[]): string[] {
  const s = sections.find((sec) => keywords.some((k) => sec.heading.includes(k)))
  return s ? s.lines : []
}

function listItems(lines: string[]): string[] {
  const items: string[] = []
  for (const raw of lines) {
    const t = raw.trim()
    if (!t) continue
    if (isItem(raw)) items.push(stripBold(stripMarker(raw)))
    else if (items.length) items[items.length - 1] += stripBold(t)
  }
  return items
}

function parsePayoff(lines: string[]): { deliver: string[]; defer: string[] } {
  const deliver: string[] = []
  const defer: string[] = []
  for (const raw of lines) {
    if (!isItem(raw)) continue
    const t = stripBold(stripMarker(raw))
    if (t.startsWith('该兑现')) deliver.push(t.replace(/^该兑现\s*[:：]?\s*/, ''))
    else if (t.startsWith('暂不掀') || t.startsWith('暂缓')) {
      defer.push(t.replace(/^(?:暂不掀|暂缓)\s*[:：]?\s*/, ''))
    }
  }
  return { deliver, defer }
}

function parseTransitionTasks(lines: string[]): TransitionTask[] {
  const out: TransitionTask[] = []
  for (const raw of lines) {
    if (!isItem(raw)) continue
    const t = stripMarker(raw)
    const m =
      t.match(/^\*\*(.+?)\*\*\s*[:：]\s*(.+)$/) ?? t.match(/^([^：:]{1,14})[:：]\s*(.+)$/)
    if (m) out.push({ label: stripBold(m[1]!), text: stripBold(m[2]!) })
    else out.push({ text: stripBold(t) })
  }
  return out
}

function subjectLabel(s: string): string {
  if (s.includes('主角')) return '主角选择'
  if (s.includes('对手') || s.includes('配角')) return '对手 / 配角选择'
  return stripBold(s)
}

function parseKeyChoices(lines: string[]): KeyChoice[] {
  const out: KeyChoice[] = []
  for (const raw of lines) {
    if (!/^\s*[-*]/.test(raw)) continue
    const full = stripMarker(raw).replace(/\*\*/g, '')
    let subject = '关键选择'
    let rest = full
    const subjM = full.match(/^(.+?)\s*[:：]\s*/)
    if (subjM && subjM[1]!.length <= 20) {
      subject = subjM[1]!
      rest = full.slice(subjM[0].length)
    }
    const markers: Array<{ key: 'why' | 'interest' | 'character'; re: RegExp }> = [
      { key: 'why', re: /为什么[?？]/ },
      { key: 'interest', re: /(?:符合)?利益(?:吗)?[?？]/ },
      { key: 'character', re: /(?:符合)?人设(?:吗)?[?？]/ },
    ]
    const hits = markers
      .map((m) => {
        const mm = rest.match(m.re)
        return mm && mm.index != null
          ? { key: m.key, start: mm.index, end: mm.index + mm[0].length }
          : null
      })
      .filter(
        (x): x is { key: 'why' | 'interest' | 'character'; start: number; end: number } =>
          x != null,
      )
      .sort((a, b) => a.start - b.start)
    const decision = (hits[0] ? rest.slice(0, hits[0].start) : rest)
      .trim()
      .replace(/[。.；;，,]\s*$/, '')
    const choice: KeyChoice = { subject: subjectLabel(subject), decision }
    for (let i = 0; i < hits.length; i += 1) {
      const h = hits[i]!
      const next = hits[i + 1]
      const ans = rest
        .slice(h.end, next ? next.start : undefined)
        .trim()
        .replace(/^[，,、]\s*/, '')
        .replace(/[。.；;]\s*$/, '')
      if (ans) choice[h.key] = ans
    }
    out.push(choice)
  }
  return out
}

function parseChapterEndChanges(lines: string[]): ChapterEndChange[] {
  const out: ChapterEndChange[] = []
  for (const raw of lines) {
    if (!isItem(raw)) continue
    const t = stripMarker(raw)
    // `**信息维度**：…` (bold) or a plain short dimension prefix `信息：…`.
    // The fallback caps the label at 8 chars with no sentence punctuation so a
    // free sentence that happens to contain an early colon isn't mis-split.
    const m =
      t.match(/^\*\*(.+?)\*\*\s*[:：]\s*(.+)$/) ??
      t.match(/^([^：:，。、；！？\s]{1,8})\s*[:：]\s*(.+)$/)
    if (m) out.push({ dimension: stripBold(m[1]!), text: stripBold(m[2]!) })
    else out.push({ text: stripBold(t) })
  }
  return out
}

function parseHookEntry(text: string): HookEntry {
  let t = text.trim()
  let transition: { from: string; to: string } | undefined
  const tr = t.match(/[（(]\s*([A-Za-z_]+)\s*(?:→|->|—>|-->)\s*([A-Za-z_]+)\s*[）)]/)
  if (tr) {
    transition = { from: tr[1]!.toLowerCase(), to: tr[2]!.toLowerCase() }
    t = t.replace(tr[0], '').trim()
  }
  let isNew = false
  if (/^\[new\]/i.test(t)) {
    isNew = true
    t = t.replace(/^\[new\]\s*/i, '')
  }
  let id: string | undefined
  const idM = t.match(/^([A-Za-z]\d{2,4})\b\s*/)
  if (idM) {
    id = idM[1]!
    t = t.slice(idM[0].length)
  }
  let title = t
  let outcome: string | undefined
  const sep = t.search(/→|->|\|\|/)
  if (sep >= 0) {
    title = t.slice(0, sep).trim()
    outcome = t.slice(sep).replace(/^(?:→|->|\|\|)\s*/, '').trim()
  }
  title = stripBold(title.replace(/^["“”]|["“”]$/g, '')).trim()
  return {
    ...(id ? { id } : {}),
    title,
    ...(outcome ? { outcome: stripBold(outcome) } : {}),
    ...(transition ? { transition } : {}),
    ...(isNew ? { isNew: true } : {}),
  }
}

function parseHookLedger(lines: string[]): HookLedger {
  const ledger: HookLedger = { open: [], advance: [], resolve: [], defer: [] }
  let lane: keyof HookLedger | null = null
  for (const raw of lines) {
    const t = raw.trim()
    if (!t) continue
    const laneM = t.match(/^(open|advance|resolve|defer)\s*[:：]?\s*$/i)
    if (laneM) {
      lane = laneM[1]!.toLowerCase() as keyof HookLedger
      continue
    }
    if (!lane || !/^[-*]/.test(t)) continue
    ledger[lane].push(parseHookEntry(stripMarker(t)))
  }
  return ledger
}

export function parsePlanMemo(raw: string): ParsedPlan | null {
  if (!raw || !raw.trim()) return null
  const split = splitFrontmatter(stripOuterFence(raw))
  if (!split) return null
  const frontmatter = parseFrontmatter(split.fmLines)
  if (!frontmatter) return null

  const sections = splitSections(split.body)
  const currentTask = section(sections, '当前任务')
    .map((l) => stripBold(l.trim()))
    .filter(Boolean)
    .join('')
  const readerExpectation = listItems(section(sections, '读者'))
  const payoff = parsePayoff(section(sections, '兑现', '暂不掀'))
  const transitionTasks = parseTransitionTasks(section(sections, '日常', '过渡'))
  const keyChoices = parseKeyChoices(section(sections, '关键抉择', '三连问'))
  const chapterEndChanges = parseChapterEndChanges(section(sections, '章尾'))
  const hookLedger = parseHookLedger(section(sections, 'hook', '伏笔账'))
  const guardrails = listItems(section(sections, '不要做'))

  const hookEmpty =
    hookLedger.open.length === 0 &&
    hookLedger.advance.length === 0 &&
    hookLedger.resolve.length === 0 &&
    hookLedger.defer.length === 0
  const empty =
    !currentTask &&
    readerExpectation.length === 0 &&
    payoff.deliver.length === 0 &&
    payoff.defer.length === 0 &&
    transitionTasks.length === 0 &&
    keyChoices.length === 0 &&
    chapterEndChanges.length === 0 &&
    guardrails.length === 0 &&
    hookEmpty
  if (empty) return null

  return {
    frontmatter,
    currentTask,
    readerExpectation,
    payoff,
    transitionTasks,
    keyChoices,
    chapterEndChanges,
    hookLedger,
    guardrails,
  }
}
