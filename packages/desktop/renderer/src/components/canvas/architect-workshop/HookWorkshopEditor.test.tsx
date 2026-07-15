// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseHookDocument, serializeHookDocument } from '@muses/writing-formats'
import { HookWorkshopEditor } from './HookWorkshopEditor'

const RAW = serializeHookDocument([
  {
    id: 'H002',
    description: '门上的红点',
    type: 'mystery',
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: '查清红点来源',
    payoffTiming: 'mid-arc',
    coreHook: true,
    notes: '',
  },
  {
    id: 'H010',
    description: '师兄的真实身份',
    type: 'identity',
    status: 'progressing',
    startChapter: 1,
    lastAdvancedChapter: 3,
    expectedPayoff: '揭示父辈关系',
    payoffTiming: 'slow-burn',
    coreHook: false,
    notes: '观察中',
  },
])

afterEach(() => cleanup())

describe('HookWorkshopEditor', () => {
  it('uses a single-expanded-card form with read-only stable IDs', () => {
    render(<HookWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled={false} />)

    expect(screen.getByLabelText('H002 描述')).toHaveValue('门上的红点')
    expect(screen.queryByLabelText('H010 描述')).toBeNull()
    expect(screen.getByLabelText('H002 ID')).toHaveTextContent('H002')

    fireEvent.click(screen.getByRole('button', { name: '展开 H010' }))

    expect(screen.queryByLabelText('H002 描述')).toBeNull()
    expect(screen.getByLabelText('H010 描述')).toHaveValue('师兄的真实身份')
    expect(screen.getByLabelText('H010 ID')).toHaveTextContent('H010')
  })

  it('serializes field edits and moves without changing IDs', () => {
    const onContentChange = vi.fn()
    render(<HookWorkshopEditor raw={RAW} onContentChange={onContentChange} disabled={false} />)

    fireEvent.change(screen.getByLabelText('H002 描述'), {
      target: { value: '门上反复出现的红点' },
    })
    let parsed = parseHookDocument(onContentChange.mock.calls.at(-1)?.[0] as string)
    expect(parsed.document[0]).toMatchObject({
      id: 'H002',
      description: '门上反复出现的红点',
    })

    fireEvent.click(screen.getByRole('button', { name: '展开 H010' }))
    fireEvent.click(screen.getByRole('button', { name: '上移 H010' }))
    parsed = parseHookDocument(onContentChange.mock.calls.at(-1)?.[0] as string)
    expect(parsed.document.map((hook) => hook.id)).toEqual(['H010', 'H002'])
  })

  it('allocates from the maximum H number and never renumbers after delete', () => {
    const onContentChange = vi.fn()
    render(<HookWorkshopEditor raw={RAW} onContentChange={onContentChange} disabled={false} />)

    fireEvent.click(screen.getByRole('button', { name: '添加伏笔' }))
    fireEvent.change(screen.getByLabelText('新伏笔 描述'), {
      target: { value: '新增的门后脚步声' },
    })
    fireEvent.change(screen.getByLabelText('新伏笔 预期回收'), {
      target: { value: '找到脚步声的主人' },
    })
    fireEvent.click(screen.getByRole('button', { name: '确认添加' }))
    expect(screen.getByRole('button', { name: '折叠 H011' })).toBeInTheDocument()
    expect(screen.getByLabelText('H011 ID')).toHaveTextContent('H011')

    let parsed = parseHookDocument(onContentChange.mock.calls.at(-1)?.[0] as string)
    expect(parsed.document.map((hook) => hook.id)).toEqual(['H002', 'H010', 'H011'])

    fireEvent.click(screen.getByRole('button', { name: '展开 H002' }))
    fireEvent.click(screen.getByRole('button', { name: '删除 H002' }))
    parsed = parseHookDocument(onContentChange.mock.calls.at(-1)?.[0] as string)
    expect(parsed.document.map((hook) => hook.id)).toEqual(['H010', 'H011'])
  })

  it('disables every mutation control outside edit mode', () => {
    render(<HookWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />)

    expect(screen.getByLabelText('H002 描述')).toBeDisabled()
    expect(screen.getByRole('button', { name: '删除 H002' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '添加伏笔' })).toBeDisabled()
  })
})
