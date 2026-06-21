import { HookSecretStub } from '@muses/desktop'

const hookEntry: any = {
  id: 'hook:1',
  kind: 'hook',
  name: '铜牌的另一半',
  version: 1,
  aliases: [],
  tags: ['伏笔'],
  status: 'active',
  revealChapter: 41,
  links: [],
  source: 'extracted',
  legacyKeys: [],
  description: '铜牌实为两半之一，另一半在楚昭手里。',
  data: { description: '铜牌另一半', type: 'mystery', startChapter: 1 },
}

export const Hook = () => (
  <div className="codex-detail-panel" style={{ width: 480 }}>
    <HookSecretStub entry={hookEntry} />
  </div>
)
