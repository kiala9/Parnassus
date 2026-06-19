import { ChipSelect } from '@muses/desktop'

const genres = [
  { value: 'xuanhuan', label: '玄幻', sub: '东方修真 · 升级流' },
  { value: 'dushi', label: '都市', sub: '现代异能 · 日常' },
  { value: 'kehuan', label: '科幻', sub: '星际 · 末世' },
  { value: 'lishi', label: '历史', sub: '架空 · 权谋' },
] as any

const platforms = [
  { value: 'qidian', label: '起点中文网' },
  { value: 'fanqie', label: '番茄小说' },
  { value: 'qimao', label: '七猫免费' },
] as any

export const Genre = () => (
  <ChipSelect value="xuanhuan" options={genres} onChange={() => {}} ariaLabel="题材" variant="form" />
)

export const Platform = () => (
  <ChipSelect value="qidian" options={platforms} onChange={() => {}} ariaLabel="平台" variant="form" />
)

export const Toolbar = () => (
  <ChipSelect value="dushi" options={genres} onChange={() => {}} ariaLabel="章节标签" variant="toolbar" />
)

export const Disabled = () => (
  <ChipSelect value="lishi" options={genres} onChange={() => {}} ariaLabel="题材" variant="form" disabled />
)
