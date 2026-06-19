import { RsTabs, IconFileText, IconHistory, IconActivity } from '@muses/desktop'

const noop = () => {}

const editorTabs = [
  { id: 'ch12', title: '第十二章 · 山门血战', icon: <IconFileText size={12} /> },
  { id: 'ch13', title: '第十三章 · 暗流', icon: <IconFileText size={12} /> },
  { id: 'outline', title: '分卷大纲', icon: <IconHistory size={12} /> },
]

export const Default = () => (
  <RsTabs
    tabs={editorTabs}
    activeId="ch12"
    onSelect={noop}
    onClose={noop}
    onAdd={noop}
  />
)

export const ActiveMiddle = () => (
  <RsTabs
    tabs={editorTabs}
    activeId="ch13"
    onSelect={noop}
    onClose={noop}
    onAdd={noop}
  />
)

export const SingleTab = () => (
  <RsTabs
    tabs={[{ id: 'log', title: '运行日志', icon: <IconActivity size={12} /> }]}
    activeId="log"
    onSelect={noop}
    onClose={noop}
    onAdd={noop}
    allowEmpty={true}
  />
)

export const NoAddButton = () => (
  <RsTabs
    tabs={editorTabs}
    activeId="outline"
    onSelect={noop}
    onClose={noop}
    onAdd={noop}
    showAdd={false}
  />
)
