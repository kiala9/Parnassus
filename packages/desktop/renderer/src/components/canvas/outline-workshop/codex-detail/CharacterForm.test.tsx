// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CharacterCodexDataSchema,
  type CharacterCodexEntry,
} from '@muses/writing-contracts'
import { CharacterForm } from './CharacterForm.js'
import '../CodexDetail.css'

const baseData: CharacterCodexEntry['data'] = {
  role: 'protagonist',
  knownInfo: ['师父死于灭门案'],
  unknownInfo: [],
  behavioralConstraints: [],
  motivation: { surface: '讨公道', hidden: '洗脱嫌疑' },
  weaknesses: ['见血晕厥'],
  blindSpots: ['不知师父与仇家有旧'],
  quirkAllowlist: ['「无妨。」'],
  signatureTics: ['说理前抚袖'],
  voice: {
    forbiddenWords: ['卧槽'],
    catchphrases: ['依我看——'],
    sentenceLength: 'medium',
    formalityLevel: 3,
  },
  growthArc: {
    initialFlaw: '逃避真相',
    currentStage: '自我接纳',
    milestoneChapters: [1, 14],
  },
  currentLocation: '城西废宅',
  currentState: '带伤 · 通缉中',
  contrastDetail: '与师兄形成对照',
  legacyRoleContent: '迁移原文',
}

afterEach(() => cleanup())

describe('CharacterForm', () => {
  it('renders all prototype character blocks', () => {
    render(<CharacterForm data={baseData} onChange={() => {}} />)

    expect(screen.getByText('角色核心')).toBeInTheDocument()
    expect(screen.getByText('弱点 · 盲区 · 口癖 · 标志动作')).toBeInTheDocument()
    expect(screen.getByText('语音指纹')).toBeInTheDocument()
    expect(screen.getByText('成长弧')).toBeInTheDocument()
    expect(screen.getByText('认知 · 当前态')).toBeInTheDocument()
  })

  it('round-trips role via segmented control', () => {
    const onChange = vi.fn()
    render(<CharacterForm data={baseData} onChange={onChange} />)

    fireEvent.click(screen.getByRole('radio', { name: '反派' }))
    expect(onChange).toHaveBeenCalledWith({ ...baseData, role: 'antagonist' })
    CharacterCodexDataSchema.parse(onChange.mock.calls[0]?.[0])
  })

  it('round-trips motivation surface and hidden', () => {
    const onChange = vi.fn()
    render(<CharacterForm data={baseData} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('表层动机'), {
      target: { value: '查清旧案' },
    })
    expect(onChange).toHaveBeenCalledWith({
      ...baseData,
      motivation: { surface: '查清旧案', hidden: '洗脱嫌疑' },
    })

    onChange.mockClear()
    fireEvent.change(screen.getByLabelText('里层动机'), {
      target: { value: '害怕自己是漏网之鱼' },
    })
    expect(onChange).toHaveBeenCalledWith({
      ...baseData,
      motivation: { surface: '讨公道', hidden: '害怕自己是漏网之鱼' },
    })
  })

  it('round-trips chip lists and location fields', () => {
    const onChange = vi.fn()
    render(<CharacterForm data={baseData} onChange={onChange} />)

    const weaknessInput = screen.getByRole('textbox', { name: '弱点' })
    fireEvent.change(weaknessInput, { target: { value: '护短' } })
    fireEvent.keyDown(weaknessInput, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith({
      ...baseData,
      weaknesses: ['见血晕厥', '护短'],
    })

    onChange.mockClear()
    fireEvent.change(screen.getByLabelText('当前位置'), {
      target: { value: '北城客栈' },
    })
    expect(onChange).toHaveBeenCalledWith({
      ...baseData,
      currentLocation: '北城客栈',
    })
  })

  it('keeps legacyRoleContent read-only and patches voice via VoiceFingerprint', () => {
    const onChange = vi.fn()
    render(<CharacterForm data={baseData} onChange={onChange} />)

    const legacy = screen.getByLabelText('迁移遗留')
    expect(legacy).toHaveAttribute('readonly')
    fireEvent.change(legacy, { target: { value: '不应写入' } })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('short'))
    const next = onChange.mock.calls.at(-1)?.[0]
    expect(next?.voice?.sentenceLength).toBe('short')
    CharacterCodexDataSchema.parse(next)
  })

  it('emits schema-valid data after editing growth arc', () => {
    const onChange = vi.fn()
    render(<CharacterForm data={baseData} onChange={onChange} />)

    fireEvent.change(screen.getByDisplayValue('逃避真相'), {
      target: { value: '畏惧权势' },
    })
    CharacterCodexDataSchema.parse(onChange.mock.calls.at(-1)?.[0])
  })
})

describe('CharacterForm legacy fallback block', () => {
  it('keeps the global default: block rendered even when legacy content is empty', () => {
    render(
      <CharacterForm
        data={{ ...baseData, legacyRoleContent: '' }}
        onChange={() => {}}
      />,
    )
    expect(screen.getByText('迁移遗留', { exact: false })).toBeInTheDocument()
    expect(
      document.querySelector('[data-semantic-field="data.legacyRoleContent"]'),
    ).not.toBeNull()
  })

  it('hides the block only when showLegacyRoleContent is explicitly false', () => {
    render(
      <CharacterForm
        data={baseData}
        onChange={() => {}}
        showLegacyRoleContent={false}
      />,
    )
    expect(screen.queryByText('迁移遗留', { exact: false })).toBeNull()
    expect(
      document.querySelector('[data-semantic-field="data.legacyRoleContent"]'),
    ).toBeNull()
  })
})
