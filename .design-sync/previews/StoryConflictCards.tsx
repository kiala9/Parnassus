import { StoryConflictCards } from '@muses/desktop'

const noop = () => {}

const possessionWarning = {
  id: 'scw:1',
  kind: 'exclusive_state_overlap',
  subject: '林烬',
  predicateFamily: 'possession',
  chapters: [37, 50],
  oldObject: '木剑',
  newObject: '黑钥匙',
  evidence: {
    old: '他握紧手中的木剑，那是师尊留给他唯一的东西。',
    new: '黑钥匙贴着掌心，木剑早已在那场大火里化作焦炭。',
  },
}

const transitionWarning = {
  id: 'scw:2',
  kind: 'missing_transition',
  subject: '主角一行',
  predicateFamily: 'location',
  chapters: [48, 50],
  oldObject: '城南破庙',
  newObject: '青云楼顶',
  evidence: {
    old: '他们在破庙里挨过了一夜，雨声敲了整宿。',
    new: '青云楼顶风很大，他俯瞰整座城，像俯瞰一盘残局。',
  },
}

export const Single = () => (
  <StoryConflictCards
    warnings={[possessionWarning] as any}
    decisions={[]}
    onResolve={noop}
    onDismiss={noop}
    onRevoke={noop}
  />
)

export const MissingTransition = () => (
  <StoryConflictCards
    warnings={[transitionWarning] as any}
    decisions={[]}
    onResolve={noop}
    onDismiss={noop}
    onRevoke={noop}
  />
)

export const Accepted = () => (
  <StoryConflictCards
    warnings={[possessionWarning] as any}
    decisions={[{ warningId: 'scw:1', action: 'accept-new' }]}
    onResolve={noop}
    onDismiss={noop}
    onRevoke={noop}
  />
)

export const Rewritten = () => (
  <StoryConflictCards
    warnings={[transitionWarning] as any}
    decisions={[]}
    rewrittenConflicts={new Set(['scw:2'])}
    onResolve={noop}
    onDismiss={noop}
    onRevoke={noop}
  />
)

export const Multiple = () => (
  <StoryConflictCards
    warnings={[possessionWarning, transitionWarning] as any}
    decisions={[]}
    onResolve={noop}
    onDismiss={noop}
    onRevoke={noop}
  />
)
