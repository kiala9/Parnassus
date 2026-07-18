/**
 * Parse /oracle and /扫榜 slash lines into OracleInput.
 * Canonical platform is tomato; fanqie / 番茄 are aliases only.
 */
import {
  OracleInputSchema,
  type OracleBoard,
  type OracleInput,
  type OracleIntent,
  type OraclePlatform,
  type OracleTimeWindow,
} from '@muses/writing-contracts'

const PLATFORM_ALIASES: Record<string, OraclePlatform> = {
  起点: 'qidian',
  qidian: 'qidian',
  番茄: 'tomato',
  番茄小说: 'tomato',
  tomato: 'tomato',
  fanqie: 'tomato', // alias only
  晋江: 'jjwxc',
  jjwxc: 'jjwxc',
}

const BOARD_ALIASES: Record<string, OracleBoard> = {
  畅销: 'bestseller',
  热销: 'bestseller',
  bestseller: 'bestseller',
  新书: 'new_book',
  新书榜: 'new_book',
  new_book: 'new_book',
  飙升: 'rising',
  潜力: 'rising',
  rising: 'rising',
  完本: 'completed',
  completed: 'completed',
  题材: 'genre_hot',
  题材热度: 'genre_hot',
  genre_hot: 'genre_hot',
}

const WINDOW_ALIASES: Record<string, OracleTimeWindow> = {
  今天: 'today',
  today: 'today',
  本周: 'week',
  周: 'week',
  week: 'week',
  本月: 'month',
  月: 'month',
  month: 'month',
  季度: 'quarter',
  quarter: 'quarter',
}

export function isOracleSlash(line: string): boolean {
  const t = line.trim()
  return (
    /^\/oracle(?:\s|$)/iu.test(t)
    || /^\/扫榜(?:\s|$)/u.test(t)
    || t === '/oracle'
    || t === '/扫榜'
  )
}

export interface ParseOracleSlashOptions {
  readonly hasActiveBook?: boolean
  readonly bookId?: string
  readonly bookGenre?: string
  readonly bookTitle?: string
}

/**
 * /oracle with no args:
 * - active book → current-book comparable-title query
 * - no book → this week's cross-platform genre scan
 */
export function parseOracleSlash(
  line: string,
  options: ParseOracleSlashOptions = {},
): OracleInput {
  const trimmed = line.trim()
  if (!isOracleSlash(trimmed)) {
    throw new Error(`Not an oracle slash: ${line}`)
  }

  const rest = trimmed
    .replace(/^\/oracle\s*/iu, '')
    .replace(/^\/扫榜\s*/u, '')
    .trim()

  if (!rest) {
    if (options.hasActiveBook) {
      const genre = options.bookGenre?.trim()
      const title = options.bookTitle?.trim()
      const query =
        title && genre
          ? `对标「${title}」同类 ${genre} 近期畅销与新书切入点`
          : title
            ? `对标「${title}」同类近期榜单与开书切入点`
            : '当前书籍对标与题材趋势扫榜'
      return OracleInputSchema.parse({
        query,
        platform: 'unspecified',
        board: 'bestseller',
        timeWindow: 'week',
        intent: 'benchmark',
        ...(options.bookId ? { bookId: options.bookId } : {}),
        ...(genre ? { genre } : {}),
        language: 'zh',
      })
    }
    return OracleInputSchema.parse({
      query: '本周跨平台题材热度扫描',
      platform: 'unspecified',
      board: 'genre_hot',
      timeWindow: 'week',
      intent: 'topic_scan',
      language: 'zh',
    })
  }

  const tokens = rest.split(/\s+/u).filter(Boolean)
  let platform: OraclePlatform = 'unspecified'
  let board: OracleBoard = 'unspecified'
  let timeWindow: OracleTimeWindow = 'week'
  let intent: OracleIntent = 'unspecified'
  const genreParts: string[] = []

  for (const tok of tokens) {
    const lower = tok.toLowerCase()
    if (PLATFORM_ALIASES[tok] || PLATFORM_ALIASES[lower]) {
      platform = PLATFORM_ALIASES[tok] ?? PLATFORM_ALIASES[lower]!
      continue
    }
    if (BOARD_ALIASES[tok] || BOARD_ALIASES[lower]) {
      board = BOARD_ALIASES[tok] ?? BOARD_ALIASES[lower]!
      continue
    }
    if (WINDOW_ALIASES[tok] || WINDOW_ALIASES[lower]) {
      timeWindow = WINDOW_ALIASES[tok] ?? WINDOW_ALIASES[lower]!
      continue
    }
    if (tok === '开新书' || lower === 'new_book') {
      intent = 'new_book'
      continue
    }
    if (tok === '对标' || lower === 'benchmark') {
      intent = 'benchmark'
      continue
    }
    genreParts.push(tok)
  }

  if (platform !== 'unspecified' && board === 'unspecified') {
    board = 'bestseller'
  }
  if (intent === 'unspecified') {
    intent = options.hasActiveBook ? 'benchmark' : 'topic_scan'
  }

  return OracleInputSchema.parse({
    query: rest,
    platform,
    board,
    timeWindow,
    intent,
    ...(genreParts.length > 0 ? { genre: genreParts.join(' ') } : {}),
    ...(options.bookId ? { bookId: options.bookId } : {}),
    language: 'zh',
  })
}
