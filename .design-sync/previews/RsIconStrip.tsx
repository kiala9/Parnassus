import {
  RsIconStrip,
  IconFileText,
  IconActivity,
  IconHistory,
  IconWorkflow,
  IconTarget,
} from '@muses/desktop'

const noop = () => {}

const divisions = [
  { id: 'files', title: '文件', icon: <IconFileText size={16} /> },
  { id: 'logs', title: '日志', icon: <IconActivity size={16} /> },
  { id: 'history', title: '历史', icon: <IconHistory size={16} /> },
  { id: 'pipeline', title: '流程', icon: <IconWorkflow size={16} /> },
  { id: 'targets', title: '目标', icon: <IconTarget size={16} /> },
]

export const Default = () => (
  <RsIconStrip divisions={divisions} active="files" onChange={noop} />
)

export const ActiveLogs = () => (
  <RsIconStrip divisions={divisions} active="logs" onChange={noop} />
)

export const ActiveHistory = () => (
  <RsIconStrip divisions={divisions} active="history" onChange={noop} />
)
