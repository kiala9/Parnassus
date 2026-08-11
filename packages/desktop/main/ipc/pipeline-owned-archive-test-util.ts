/**
 * Test-only helper: obtain an issuance-capable run archive through Pipeline
 * construction (the only supported mint path after the public factory seal).
 */
import {
  AgentRegistry,
  EventBus,
  FileSystemArchiveStore,
  FileSystemSnapshotStore,
  Pipeline,
  Router,
  type RunArchiveStore,
} from '@muses/writing-core'

export function createPipelineOwnedArchiveForTests(
  rootDir: string,
  bookId = 'book-1',
): RunArchiveStore {
  const pipeline = new Pipeline({
    bus: new EventBus(),
    router: new Router({
      schemaVersion: 2,
      agents: {},
      defaults: {
        provider: 'test-provider',
        model: 'test-model',
        temperature: 0,
      },
      allowStyleClassMixing: false,
    }),
    snapshotStore: new FileSystemSnapshotStore({ rootDir, hydrate: false }),
    registry: new AgentRegistry(),
    runtime: {
      execute: async () => ({
        content: '',
        sessionId: 'test-session',
      }),
      stream: async () => ({
        content: '',
        sessionId: 'test-session',
      }),
    },
    bookId,
    archiveStore: new FileSystemArchiveStore({ rootDir }),
    runArchiveRootDir: rootDir,
  })
  return pipeline.runArchiveStore
}
