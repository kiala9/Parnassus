import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, basename } from 'node:path'
import { parseFrontmatter } from '../prompts/prompt-store'

const here = dirname(fileURLToPath(import.meta.url))
const PRESETS_DIR = join(here, '..', 'prompts', 'builtin', 'editor-presets')

const KNOWN_PLACEHOLDERS = new Set([
  '选区',
  '前文',
  '后文',
  '指令',
  '前情',
  '相关角色',
  '相关钩子',
  '世界观',
  '世界观.框架',
  '世界观.规则',
])

const EXPECTED_IDS = [
  'expand',
  'shorten',
  'r-keep',
  'r-casual',
  'r-formal',
  'r-tight',
  'r-lyrical',
  'critique',
  'continue',
]

function presetFiles(): string[] {
  return readdirSync(PRESETS_DIR).filter((f) => f.endsWith('.md'))
}

describe('builtin editor presets', () => {
  it('ships exactly the 9 expected presets', () => {
    const ids = presetFiles().map((f) => basename(f, '.md')).sort()
    expect(ids).toEqual([...EXPECTED_IDS].sort())
  })

  for (const id of EXPECTED_IDS) {
    describe(id, () => {
      const raw = readFileSync(join(PRESETS_DIR, `${id}.md`), 'utf-8')
      const { meta, body } = parseFrontmatter(raw)

      it('has valid editor-preset frontmatter', () => {
        expect(meta['kind']).toBe('editor-preset')
        expect(meta['label']).toBeTruthy()
        expect(meta['group']).toBeTruthy()
      })

      it('contains the {选区} placeholder so it operates on the selection', () => {
        expect(body).toContain('{选区}')
      })

      it('only uses known placeholders', () => {
        const used = [...body.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]!)
        for (const p of used) {
          expect(KNOWN_PLACEHOLDERS.has(p), `unknown placeholder {${p}} in ${id}`).toBe(true)
        }
      })

      it('round-trips through frontmatter parsing (non-empty body)', () => {
        expect(body.trim().length).toBeGreaterThan(0)
      })
    })
  }

  it('critique does not pull in {世界观} (per spec — commentary, not prose)', () => {
    const { body } = parseFrontmatter(
      readFileSync(join(PRESETS_DIR, 'critique.md'), 'utf-8'),
    )
    expect(body).not.toContain('{世界观}')
  })

  it('continue absorbs full context ({前情} + {世界观} + {相关角色})', () => {
    const { body } = parseFrontmatter(
      readFileSync(join(PRESETS_DIR, 'continue.md'), 'utf-8'),
    )
    expect(body).toContain('{前情}')
    expect(body).toContain('{世界观}')
    expect(body).toContain('{相关角色}')
  })
})
