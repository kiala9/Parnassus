import { DraftStrip } from '@muses/desktop'

const noop = () => {}
const noopAsync = async () => null

const baseDraft = (over: any = {}) => ({
  index: 1,
  status: 'pending' as const,
  createdAt: '2026-06-12T09:14:00.000Z',
  ...over,
})

const draftsAllStatuses: any[] = [
  baseDraft({ index: 0, status: 'superseded', auditTotalScore: 62 }),
  baseDraft({ index: 1, status: 'pending', auditTotalScore: 78 }),
  baseDraft({ index: 2, status: 'generating' }),
  baseDraft({ index: 3, status: 'manual-edit', auditTotalScore: 88, hasWorkingDraft: true }),
  baseDraft({ index: 4, status: 'final', auditTotalScore: 92 }),
]

const draftsLong: any[] = [
  baseDraft({ index: 0, status: 'superseded', auditTotalScore: 58 }),
  baseDraft({ index: 1, status: 'superseded', auditTotalScore: 67 }),
  baseDraft({ index: 2, status: 'manual-edit', auditTotalScore: 74 }),
  baseDraft({ index: 3, status: 'pending', auditTotalScore: 81, hasWorkingDraft: true }),
  baseDraft({ index: 4, status: 'final', auditTotalScore: 89 }),
  baseDraft({ index: 5, status: 'final', auditTotalScore: 93 }),
  baseDraft({ index: 6, status: 'generating' }),
  baseDraft({ index: 7, status: 'manual-edit', auditTotalScore: 86 }),
  baseDraft({ index: 8, status: 'final', auditTotalScore: 95 }),
]

const draftsMid: any[] = [
  baseDraft({ index: 0, status: 'manual-edit', auditTotalScore: 71 }),
  baseDraft({ index: 1, status: 'pending', auditTotalScore: 84 }),
  baseDraft({ index: 2, status: 'pending' }),
  baseDraft({ index: 3, status: 'final', auditTotalScore: 90 }),
]

export const AllStatuses = () => (
  <DraftStrip
    drafts={draftsAllStatuses}
    activeIndex={3}
    finalIndex={4}
    onSelect={noop}
    onSwitchRevision={noop}
    onCommitFork={noop}
    canFork
    onLoadDraft={noopAsync}
  />
)

export const WithFinal = () => (
  <DraftStrip
    drafts={draftsMid}
    activeIndex={1}
    finalIndex={3}
    onSelect={noop}
    onSwitchRevision={noop}
    onCommitFork={noop}
    canFork
    onLoadDraft={noopAsync}
  />
)

export const ManyDrafts = () => (
  <DraftStrip
    drafts={draftsLong}
    activeIndex={4}
    finalIndex={8}
    onSelect={noop}
    onSwitchRevision={noop}
    onCommitFork={noop}
    canFork={false}
    onLoadDraft={noopAsync}
  />
)

export const Single = () => (
  <DraftStrip
    drafts={[baseDraft({ index: 0, status: 'pending' })]}
    activeIndex={0}
    finalIndex={null}
    onSelect={noop}
    onSwitchRevision={noop}
    onCommitFork={noop}
    onLoadDraft={noopAsync}
  />
)
