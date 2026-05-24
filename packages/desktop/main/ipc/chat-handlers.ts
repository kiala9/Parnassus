import { ipcMain } from 'electron'
import type {
  ResolvedRoute,
  SubagentSpawnRequest,
} from '@muses/writing-contracts'
import { PipelineHost } from '../pipeline-host'
import type { ChatMessage, IpcRequest } from '../../shared/ipc-contract'

const MOCK_ROUTE: ResolvedRoute = {
  matched: false,
  provider: 'mock',
  model: 'mock-v1',
  temperature: 0.7,
}

export function wireChatHandlers(): void {
  ipcMain.handle(
    'chat:send',
    async (_event, input: IpcRequest['chat:send']): Promise<ChatMessage> => {
      const host = PipelineHost.get()
      const req: SubagentSpawnRequest = {
        agent: 'reviser',
        stage: 'chat',
        bookId: input.sessionId,
        systemMessage:
          '你是一位帮助中文网络小说作者修订正文与节奏的写作助手。回应简洁、克制，不要解释明显的事。',
        userMessage: input.text,
        route: MOCK_ROUTE,
      }
      const result = await host.subagent.spawn(req)
      const time = new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      })
      return {
        role: 'assistant',
        content: result.content,
        sessionId: result.sessionId,
        time,
        ...(result.tokens ? { tokens: result.tokens } : {}),
      }
    },
  )
}
