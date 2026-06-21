import { beforeEach, describe, expect, it, vi } from 'vitest'

const ipcHandlers = new Map<string, (...args: any[]) => any>()
const sent: Array<{ channel: string; payload: any }> = []
const showItemInFolderMock = vi.fn()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => any) => {
      ipcHandlers.set(channel, fn)
    },
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          send: (channel: string, payload: any) => {
            sent.push({ channel, payload })
          },
        },
      },
    ],
  },
  shell: {
    showItemInFolder: showItemInFolderMock,
  },
  app: {
    getPath: () => '/tmp/test-userdata',
  },
}))

const promptFixtures = {
  system: {
    id: 'system-default',
    label: 'System Prompt',
    kind: 'bundled' as const,
    role: 'system' as const,
    filePath: 'bundled/system-default.md',
    body: 'sys body',
  },
  expand: {
    id: 'expand',
    label: 'Expand',
    kind: 'editor-preset' as const,
    desc: '扩写',
    group: '改长改短',
    filePath: 'editor-presets/expand.md',
    body: 'exp body',
  },
  custom: {
    id: 'custom-aa11bb22',
    label: 'Custom',
    kind: 'custom' as const,
    role: 'system' as const,
    filePath: 'custom/custom-aa11bb22.md',
    body: 'custom body',
  },
}

const fakeStore = {
  init: vi.fn(async () => undefined),
  list: vi.fn(async () => [promptFixtures.system, promptFixtures.expand]),
  get: vi.fn(async (id: string) => {
    if (id === 'system-default') return promptFixtures.system
    if (id === 'expand') return promptFixtures.expand
    if (id === 'custom-aa11bb22') return promptFixtures.custom
    return null
  }),
  update: vi.fn(async (id: string, body: string) => ({
    id,
    label: 'X',
    kind: 'bundled' as const,
    filePath: `bundled/${id}.md`,
    body,
  })),
  addCustom: vi.fn(async (input: any) => ({
    id: 'custom-aa11bb22',
    label: input.label,
    kind: 'custom' as const,
    filePath: 'custom/custom-aa11bb22.md',
    body: input.body,
    ...input,
  })),
  deleteCustom: vi.fn(async () => undefined),
  reset: vi.fn(async (id: string) => ({
    id,
    label: 'Reset',
    kind: 'bundled' as const,
    filePath: `bundled/${id}.md`,
    body: 'reset body',
  })),
  absolutePathOf: vi.fn(
    async (id: string): Promise<string | null> =>
      `/tmp/test-userdata/prompts/bundled/${id}.md`,
  ),
}

const fakeBindingsStore = {
  get: vi.fn(() => ({ system: 'system-default', plan: 'plan-mode', sideChat: 'side-chat' })),
  set: vi.fn((role: any, promptId: string) => ({
    system: role === 'system' ? promptId : 'system-default',
    plan: role === 'plan' ? promptId : 'plan-mode',
    sideChat: role === 'sideChat' ? promptId : 'side-chat',
  })),
  setAll: vi.fn(),
}

const fakeTemplateStore = {
  projectTemplates: vi.fn((prompts: any[]) =>
    prompts.map((prompt) => ({
      ...prompt,
      revision: prompt.id === 'custom-aa11bb22' ? 2 : 1,
      variables: prompt.id === 'custom-aa11bb22'
        ? [{ name: '选区', required: true }]
        : [],
      updatedAt: prompt.id === 'custom-aa11bb22'
        ? '2026-06-19T00:00:00.000Z'
        : '2026-06-18T00:00:00.000Z',
    })),
  ),
  readRevisions: vi.fn((promptId: string) =>
    promptId === 'expand'
      ? [
          {
            revision: 1,
            body: 'exp body',
            changedAt: '2026-06-18T00:00:00.000Z',
            trigger: 'auto' as const,
          },
          {
            revision: 2,
            body: 'new body',
            changedAt: '2026-06-19T00:00:00.000Z',
            trigger: 'auto' as const,
          },
        ]
      : [],
  ),
  restoreRevision: vi.fn((promptId: string, revision: number) =>
    promptId === 'expand' && revision === 1 ? { body: 'exp body' } : null,
  ),
  setVariables: vi.fn(),
  onUpdate: vi.fn(),
  onAddCustom: vi.fn(),
  onDeleteCustom: vi.fn(),
  onReset: vi.fn(),
}

vi.mock('../prompts/prompt-store', () => ({
  createPromptStore: () => fakeStore,
}))
vi.mock('../prompts/role-bindings-store', () => ({
  createRoleBindingsStore: () => fakeBindingsStore,
}))

beforeEach(() => {
  ipcHandlers.clear()
  sent.length = 0
  showItemInFolderMock.mockReset()
  fakeStore.init.mockClear()
  fakeStore.list.mockClear()
  fakeStore.update.mockClear()
  fakeStore.addCustom.mockClear()
  fakeStore.deleteCustom.mockClear()
  fakeStore.reset.mockClear()
  fakeStore.absolutePathOf.mockReset()
  fakeStore.absolutePathOf.mockImplementation(
    async (id: string) => `/tmp/test-userdata/prompts/bundled/${id}.md`,
  )
  fakeStore.get.mockReset()
  fakeStore.get.mockImplementation(async (id: string) => {
    if (id === 'system-default') return promptFixtures.system
    if (id === 'expand') return promptFixtures.expand
    if (id === 'custom-aa11bb22') return promptFixtures.custom
    return null
  })
  fakeBindingsStore.get.mockReset()
  fakeBindingsStore.get.mockReturnValue({
    system: 'system-default',
    plan: 'plan-mode',
    sideChat: 'side-chat',
  })
  fakeBindingsStore.set.mockClear()
  fakeBindingsStore.set.mockImplementation((role: any, promptId: string) => ({
    system: role === 'system' ? promptId : 'system-default',
    plan: role === 'plan' ? promptId : 'plan-mode',
    sideChat: role === 'sideChat' ? promptId : 'side-chat',
  }))
  fakeBindingsStore.setAll.mockClear()
  fakeTemplateStore.projectTemplates.mockClear()
  fakeTemplateStore.readRevisions.mockClear()
  fakeTemplateStore.restoreRevision.mockClear()
  fakeTemplateStore.setVariables.mockClear()
  fakeTemplateStore.onUpdate.mockClear()
  fakeTemplateStore.onAddCustom.mockClear()
  fakeTemplateStore.onDeleteCustom.mockClear()
  fakeTemplateStore.onReset.mockClear()
  vi.resetModules()
})

async function wire() {
  const mod = await import('./prompts-handlers')
  await mod.wirePromptsHandlers({
    userDataDir: '/tmp/test-userdata',
    builtinDir: '/builtin',
    templateStore: fakeTemplateStore as any,
  })
  return ipcHandlers
}

describe('prompts IPC handlers (P4-3 T2)', () => {
  it('prompts:list returns prompts + roleBindings', async () => {
    const h = await wire()
    const fn = h.get('prompts:list')!
    const out = await fn({})
    expect(out.prompts).toHaveLength(2)
    expect(out.roleBindings.system).toBe('system-default')
  })

  it('prompts:update broadcasts event:prompts-changed', async () => {
    const h = await wire()
    const fn = h.get('prompts:update')!
    await fn({}, { id: 'expand', body: 'new body' })
    expect(sent.some((s) => s.channel === 'event:prompts-changed')).toBe(true)
  })

  it('prompts:list-templates returns prompt templates from template store projection', async () => {
    fakeStore.list.mockResolvedValueOnce([
      promptFixtures.system,
      promptFixtures.custom,
    ] as any)
    const h = await wire()
    const fn = h.get('prompts:list-templates')!

    const out = await fn({})

    expect(out.prompts).toHaveLength(2)
    expect(out.prompts[0]).toMatchObject({ id: 'system-default', revision: 1 })
    expect(out.prompts[1]).toMatchObject({
      id: 'custom-aa11bb22',
      revision: 2,
      variables: [{ name: '选区', required: true }],
    })
    expect(fakeTemplateStore.projectTemplates).toHaveBeenCalledWith([
      promptFixtures.system,
      promptFixtures.custom,
    ])
  })

  it('prompts:update records old and new bodies in template sidecar', async () => {
    const h = await wire()
    const fn = h.get('prompts:update')!

    await fn({}, { id: 'expand', body: 'new body' })

    expect(fakeStore.get).toHaveBeenCalledWith('expand')
    expect(fakeStore.update).toHaveBeenCalledWith('expand', 'new body', undefined)
    expect(fakeTemplateStore.onUpdate).toHaveBeenCalledWith(
      'expand',
      'exp body',
      'new body',
    )
  })

  it('prompts:read-revisions returns template history', async () => {
    const h = await wire()
    const fn = h.get('prompts:read-revisions')!

    const out = await fn({}, { promptId: 'expand' })

    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ revision: 1, body: 'exp body' })
    expect(fakeTemplateStore.readRevisions).toHaveBeenCalledWith('expand')
  })

  it('prompts:restore-revision writes historical body without sidecar bump', async () => {
    const h = await wire()
    const fn = h.get('prompts:restore-revision')!

    const out = await fn({}, { promptId: 'expand', revision: 1 })

    expect(out).toMatchObject({ id: 'expand', body: 'exp body' })
    expect(fakeTemplateStore.restoreRevision).toHaveBeenCalledWith('expand', 1)
    expect(fakeStore.update).toHaveBeenCalledWith('expand', 'exp body')
    expect(fakeTemplateStore.onUpdate).not.toHaveBeenCalled()
    expect(sent.some((s) => s.channel === 'event:prompts-changed')).toBe(true)
  })

  it('prompts:restore-revision rejects missing revision', async () => {
    const h = await wire()
    const fn = h.get('prompts:restore-revision')!

    await expect(fn({}, { promptId: 'expand', revision: 999 })).rejects.toThrow(/not found/i)
  })

  it('prompts:update-template-variables updates variables and returns projected template', async () => {
    const h = await wire()
    const fn = h.get('prompts:update-template-variables')!
    const variables = [{ name: '前文', required: false, description: '上文段落' }]

    const out = await fn({}, { promptId: 'expand', variables })

    expect(fakeTemplateStore.setVariables).toHaveBeenCalledWith('expand', variables)
    expect(fakeTemplateStore.projectTemplates).toHaveBeenCalledWith([promptFixtures.expand])
    expect(out).toMatchObject({ id: 'expand', revision: 1 })
  })

  it('prompts:add-custom calls store.addCustom and broadcasts', async () => {
    const h = await wire()
    const fn = h.get('prompts:add-custom')!
    const out = await fn({}, { kind: 'editor-preset', label: 'Test', body: 'x' })
    expect(out.id).toBe('custom-aa11bb22')
    expect(fakeTemplateStore.onAddCustom).toHaveBeenCalledWith('custom-aa11bb22', 'x')
    expect(sent.some((s) => s.channel === 'event:prompts-changed')).toBe(true)
  })

  it('prompts:set-role-binding calls bindingsStore.set', async () => {
    const h = await wire()
    const fn = h.get('prompts:set-role-binding')!
    const out = await fn({}, { role: 'system', promptId: 'custom-aa11bb22' })
    expect(out.system).toBe('custom-aa11bb22')
    expect(sent.some((s) => s.channel === 'event:prompts-changed')).toBe(true)
  })

  it('prompts:set-role-binding rejects unknown promptId', async () => {
    const h = await wire()
    const fn = h.get('prompts:set-role-binding')!
    await expect(fn({}, { role: 'system', promptId: 'no-such' })).rejects.toThrow(/not found/i)
  })

  it('prompts:delete-custom resets role binding if it was the bound one', async () => {
    fakeBindingsStore.get.mockReturnValue({
      system: 'custom-aa11bb22',
      plan: 'plan-mode',
      sideChat: 'side-chat',
    })
    fakeStore.get.mockImplementation(async (id: string) => {
      if (id === 'custom-aa11bb22') return promptFixtures.custom
      return null
    })
    const h = await wire()
    const fn = h.get('prompts:delete-custom')!
    await fn({}, { id: 'custom-aa11bb22' })
    expect(fakeBindingsStore.set).toHaveBeenCalledWith('system', 'system-default')
    expect(fakeTemplateStore.onDeleteCustom).toHaveBeenCalledWith('custom-aa11bb22')
  })

  it('prompts:reset clears template sidecar state', async () => {
    const h = await wire()
    const fn = h.get('prompts:reset')!
    const out = await fn({}, { id: 'expand' })

    expect(out).toMatchObject({ id: 'expand', body: 'reset body' })
    expect(fakeTemplateStore.onReset).toHaveBeenCalledWith('expand')
    expect(sent.some((s) => s.channel === 'event:prompts-changed')).toBe(true)
  })

  it('prompts:reveal-in-folder calls shell.showItemInFolder with abs path', async () => {
    const h = await wire()
    const fn = h.get('prompts:reveal-in-folder')!
    await fn({}, { id: 'system-default' })
    expect(showItemInFolderMock).toHaveBeenCalledWith(
      '/tmp/test-userdata/prompts/bundled/system-default.md',
    )
  })

  it('prompts:reveal-in-folder no-op when prompt missing', async () => {
    fakeStore.absolutePathOf.mockResolvedValueOnce(null)
    const h = await wire()
    const fn = h.get('prompts:reveal-in-folder')!
    await fn({}, { id: 'nonexistent' })
    expect(showItemInFolderMock).not.toHaveBeenCalled()
  })
})
