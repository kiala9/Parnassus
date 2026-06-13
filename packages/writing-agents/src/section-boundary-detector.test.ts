import { describe, expect, it } from 'vitest'
import {
  SectionBoundaryDetector,
  type SectionCheckpoint,
  type EditableField,
} from './section-boundary-detector'

function makeCallbacks() {
  const completed: SectionCheckpoint[] = []
  const partials: Array<{ field: EditableField; buffer: string }> = []
  return {
    completed,
    partials,
    callbacks: {
      onSectionComplete: (cp: SectionCheckpoint) => completed.push(cp),
      onPartialUpdate: (field: EditableField, buffer: string) => partials.push({ field, buffer }),
    },
  }
}

describe('SectionBoundaryDetector', () => {
  it('emits 5 sections from a complete response fed in small chunks', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    const response = [
      '=== SECTION: story_frame ===\n',
      'World setting content here.\n',
      '=== SECTION: volume_map ===\n',
      'Volume outline content.\n',
      '=== SECTION: roles ===\n',
      'Character descriptions.\n',
      '=== SECTION: book_rules ===\n',
      'Rules content.\n',
      '=== SECTION: pending_hooks ===\n',
      'Hooks table here.\n',
    ]
    for (const chunk of response) det.feed(chunk)
    det.flush()

    expect(completed).toHaveLength(5)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[0]!.content).toBe('World setting content here.')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[2]!.field).toBe('roles')
    expect(completed[3]!.field).toBe('bookRules')
    expect(completed[4]!.field).toBe('pendingHooks')
    expect(completed[4]!.content).toBe('Hooks table here.')
  })

  it('handles marker split across two chunks', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\nContent A.\n=== SECT')
    det.feed('ION: volume_map ===\nContent B.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[0]!.content).toBe('Content A.')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[1]!.content).toBe('Content B.')
  })

  it('flushPartial emits the in-progress section as partial when interrupted', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\nComplete frame.\n')
    det.feed('=== SECTION: volume_map ===\nHalf volume...')
    det.flushPartial()

    expect(completed).toHaveLength(1)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(partials).toHaveLength(1)
    expect(partials[0]!.field).toBe('volumeMap')
    expect(partials[0]!.buffer).toBe('Half volume...')
  })

  it('flush (normal end) emits the last section as complete', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\nFrame.\n')
    det.feed('=== SECTION: volume_map ===\nVolume.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[1]!.content).toBe('Volume.')
  })

  it('emits nothing when no section markers are present', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('Just some random text without markers.')
    det.flush()

    expect(completed).toHaveLength(0)
  })

  it('handles extra whitespace in markers', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('===  SECTION: story_frame  ===\nContent.\n')
    det.feed('===   SECTION: volume_map   ===\nMore.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[1]!.field).toBe('volumeMap')
  })

  it('resume mode: skips already-complete fields', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, {
      alreadyComplete: ['storyFrame', 'volumeMap'],
      activeField: null,
      activeBuffer: '',
    })

    det.feed('=== SECTION: story_frame ===\nPrefilled frame.\n')
    det.feed('=== SECTION: volume_map ===\nPrefilled volume.\n')
    det.feed('=== SECTION: roles ===\nNew roles content.\n')
    det.flush()

    expect(completed).toHaveLength(1)
    expect(completed[0]!.field).toBe('roles')
    expect(completed[0]!.content).toBe('New roles content.')
  })

  it('currentField and completedFields track state correctly', () => {
    const { callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    expect(det.currentField()).toBeNull()
    expect(det.completedFields()).toEqual([])

    det.feed('=== SECTION: story_frame ===\nContent.\n')
    expect(det.currentField()).toBe('storyFrame')

    det.feed('=== SECTION: volume_map ===\nMore.\n')
    expect(det.currentField()).toBe('volumeMap')
    expect(det.completedFields()).toEqual(['storyFrame'])

    det.flush()
    expect(det.completedFields()).toEqual(['storyFrame', 'volumeMap'])
  })

  it('handles empty section (marker immediately followed by next marker)', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\n=== SECTION: volume_map ===\nVolume.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[0]!.content).toBe('')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[1]!.content).toBe('Volume.')
  })
})
