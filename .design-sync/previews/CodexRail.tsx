import { CodexRail } from '@muses/desktop'

const noop = () => {}

const mk = (
  id: string,
  kind: string,
  name: string,
  status = 'active',
  revealChapter = 0,
): any => ({
  id,
  kind,
  name,
  status,
  version: 1,
  aliases: [],
  tags: [],
  revealChapter,
  links: [],
  source: 'manual',
  legacyKeys: [],
})

const groups: any = [
  {
    kind: 'character',
    label: '角色',
    entries: [
      mk('c1', 'character', '林秋'),
      mk('c2', 'character', '楚昭', 'active', 41),
      mk('c3', 'character', '宋典簿', 'draft'),
    ],
  },
  { kind: 'world_rule', label: '世界规则', entries: [mk('w1', 'world_rule', '血遁规则')] },
  { kind: 'cheat', label: '金手指', entries: [mk('ch1', 'cheat', '铜牌')] },
  { kind: 'glossary', label: '术语', entries: [mk('g1', 'glossary', '矿城术语表')] },
]

export const Populated = () => (
  <div style={{ width: 300, height: 560 }}>
    <CodexRail
      groups={groups}
      selectedId="c1"
      query=""
      totalCount={6}
      onQuery={noop}
      onSelect={noop}
      onNew={noop}
    />
  </div>
)

export const Searching = () => (
  <div style={{ width: 300, height: 560 }}>
    <CodexRail
      groups={[groups[0]]}
      selectedId={null}
      query="楚"
      totalCount={6}
      onQuery={noop}
      onSelect={noop}
      onNew={noop}
    />
  </div>
)
