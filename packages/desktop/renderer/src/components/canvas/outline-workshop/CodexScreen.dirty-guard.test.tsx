// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import type { CodexEntry } from '@muses/writing-contracts'
import { CodexScreen } from './CodexScreen.js'
import {
  clearWorkshopDirtyGuardForTesting,
  runWorkshopDirtyGuard,
} from './workshop-dirty-registry.js'

const mk = (id: string, name: string): CodexEntry =>
  ({
    id,
    kind: 'character',
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: [],
    data: { role: 'minor', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
  }) as unknown as CodexEntry

const entryA = mk('a', '林秋')
const entryB = mk('b', '楚昭')

beforeEach(() => {
  ;(globalThis as any).window.muses = {
    codex: {
      list: vi.fn().mockResolvedValue([entryA, entryB]),
      upsert: vi.fn().mockResolvedValue(entryA),
      delete: vi.fn().mockResolvedValue({ deleted: true }),
      onChange: vi.fn().mockReturnValue(() => {}),
    },
  }
})

afterEach(() => {
  clearWorkshopDirtyGuardForTesting()
  cleanup()
  ;(globalThis as any).window.muses = undefined
})

function clickEntry(name: string) {
  const btn = screen.getByText(name).closest('button')
  expect(btn).not.toBeNull()
  fireEvent.click(btn!)
}

async function renderSelectedAndDirty(confirmStub: (m: string) => boolean, onClose = vi.fn()) {
  render(
    <CodexScreen bookId="b" bookTitle="矿城" onClose={onClose} confirmDiscard={confirmStub} />,
  )
  await screen.findByText('林秋')
  clickEntry('林秋')
  const nameInput = (await screen.findByLabelText('词条名称')) as HTMLInputElement
  fireEvent.change(nameInput, { target: { value: '林秋改' } })
  return { onClose }
}

describe('CodexScreen dirty guard', () => {
  it('prompts and keeps the current entry when a switch is declined', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    await renderSelectedAndDirty(confirmStub)
    clickEntry('楚昭')
    expect(confirmStub).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText('词条名称') as HTMLInputElement).value).toBe('林秋改')
  })

  it('switches entries when discard is accepted', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    await renderSelectedAndDirty(confirmStub)
    clickEntry('楚昭')
    expect(confirmStub).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect((screen.getByLabelText('词条名称') as HTMLInputElement).value).toBe('楚昭'),
    )
  })

  it('does not prompt when switching with no unsaved edits', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    render(<CodexScreen bookId="b" bookTitle="矿城" onClose={vi.fn()} confirmDiscard={confirmStub} />)
    await screen.findByText('林秋')
    clickEntry('林秋')
    clickEntry('楚昭')
    expect(confirmStub).not.toHaveBeenCalled()
  })

  it('blocks onClose while dirty when the prompt is declined', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    const { onClose } = await renderSelectedAndDirty(confirmStub)
    fireEvent.click(screen.getByLabelText('关闭秘典'))
    expect(confirmStub).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('registers a workshop dirty guard that blocks a book switch while dirty', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    await renderSelectedAndDirty(confirmStub)
    const proceed = await runWorkshopDirtyGuard()
    expect(confirmStub).toHaveBeenCalled()
    expect(proceed).toBe(false)
  })
})
