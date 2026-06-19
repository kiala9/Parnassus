import { FolderSessionItem } from '@muses/desktop'

export const Standard = () => (
  <FolderSessionItem id="1" title="第三十七章：紫气东来" timestamp="10分钟前" onClick={() => {}} onRename={async () => {}} onDelete={async () => {}} />
)

export const ActiveAndPinned = () => (
  <FolderSessionItem id="2" title="设定集：世界地图与势力分布" timestamp="2小时前" isActive pinned onClick={() => {}} onRename={async () => {}} onDelete={async () => {}} onTogglePin={() => {}} />
)

export const WithPinAction = () => (
  <FolderSessionItem id="3" title="男主性格侧写方案" timestamp="1天前" onClick={() => {}} onRename={async () => {}} onDelete={async () => {}} onTogglePin={() => {}} />
)
