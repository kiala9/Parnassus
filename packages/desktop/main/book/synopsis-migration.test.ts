import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store.js'
import {
  firstEffectiveParagraph,
  readSynopsisMigrationSuggestion,
} from './synopsis-migration.js'

describe('synopsis migration suggestion', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'muses-synopsis-migration-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const v1Content = {
    storyFrame: `# Story Frame

这座城每逢月蚀就会遗忘一个人的名字，只有替亡者保管记忆的沈砚知道下一次轮到谁。

第二段不应成为迁移建议。`,
    volumeMap: '卷纲',
    roles: '角色',
    bookRules: '规则',
    pendingHooks: '伏笔',
  }

  it('extracts the first effective prose paragraph rather than a heading', () => {
    expect(firstEffectiveParagraph(v1Content.storyFrame)).toBe(
      '这座城每逢月蚀就会遗忘一个人的名字，只有替亡者保管记忆的沈砚知道下一次轮到谁。',
    )
  })

  it('uses only the selected final V1 revision and returns a preview-only suggestion', () => {
    bookBibleDraftStore.write(root, {
      index: 1,
      architectOutput: v1Content,
      auditReport: null,
      status: 'pending',
      createdAt: '2026-07-01T00:00:00.000Z',
      revisions: [{
        version: 1,
        label: '定稿',
        content: v1Content,
        createdAt: '2026-07-01T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
      finalRevision: 1,
    })
    bookBibleDraftStore.markRevisionFinal(root, 1, 1)
    bookBibleDraftStore.write(root, {
      index: 2,
      architectOutput: {
        ...v1Content,
        storyFrame: '这个非定稿段落足够长，但绝对不能被用于简介迁移建议。',
      },
      auditReport: null,
      status: 'pending',
      createdAt: '2026-07-02T00:00:00.000Z',
    })

    expect(readSynopsisMigrationSuggestion(root, '')).toEqual({
      text: '这座城每逢月蚀就会遗忘一个人的名字，只有替亡者保管记忆的沈砚知道下一次轮到谁。',
      source: 'story-frame-v1',
    })
  })

  it('does not suggest migration when a synopsis already exists or the final Bible is V2', () => {
    expect(readSynopsisMigrationSuggestion(root, '作者已有简介')).toBeUndefined()

    const v2Content = {
      schemaVersion: 2 as const,
      synopsis: 'V2 自带简介',
      story_frame: '{"schemaVersion":2,"cards":[]}',
      volume_map: '卷纲',
      codex_entries: [],
      pending_hooks: '伏笔',
    }
    bookBibleDraftStore.write(root, {
      index: 1,
      architectOutput: v2Content,
      auditReport: null,
      status: 'final',
      createdAt: '2026-07-01T00:00:00.000Z',
      revisions: [{
        version: 1,
        label: 'V2 定稿',
        content: v2Content,
        createdAt: '2026-07-01T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
      finalRevision: 1,
    })

    expect(readSynopsisMigrationSuggestion(root, '')).toBeUndefined()
  })
})
