import { NoActiveSessionState } from '@muses/desktop'

const noop = () => {}

const bookScope = { kind: 'book', bookId: 'jianzun' } as any
const scratchScope = { kind: 'scratch' } as any

const refs = [
  {
    id: 's1',
    title: '第十二章 山门血战 · 修订',
    scope: 'book',
    bookId: 'jianzun',
    updatedAt: '2026-06-18T09:21:00.000Z',
    messageCount: 14,
  },
  {
    id: 's2',
    title: '反派动机推演',
    scope: 'book',
    bookId: 'jianzun',
    updatedAt: '2026-06-17T20:05:00.000Z',
    messageCount: 7,
  },
  {
    id: 's3',
    title: '断章钩子打磨',
    scope: 'book',
    bookId: 'jianzun',
    updatedAt: '2026-06-15T11:40:00.000Z',
    messageCount: 22,
  },
] as any

export const WithRecentSessions = () => (
  <NoActiveSessionState
    scope={bookScope}
    refs={refs}
    onOpenSession={noop}
    onNewSession={noop}
  />
)

export const EmptyBook = () => (
  <NoActiveSessionState
    scope={bookScope}
    refs={[] as any}
    onOpenSession={noop}
    onNewSession={noop}
  />
)

export const ScratchScope = () => (
  <NoActiveSessionState
    scope={scratchScope}
    refs={refs.slice(0, 2)}
    onOpenSession={noop}
    onNewSession={noop}
  />
)
