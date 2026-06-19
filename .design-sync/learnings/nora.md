# Nora's Learnings

## 成功组件 (All Good)
- ModelMenu
- ReasoningMenu
- PermissionsMenu
- FolderSessionItem
- PinnedSection
- SidebarSection
- SessionTab

## 需改 Config / DS-Entry 的组件 (Needs Config Changes)
- **ChipMenu**: 此组件是复合组件，通常配合 `CmSection` 和 `CmItem` 一起使用。然而在当前的 `ds-entry.tsx` 和 `config.json` 中，只有 `ChipMenu` 被导出了，而 `CmItem` 和 `CmSection` 没有导出到 `@muses/desktop`。这导致预览文件直接从 `@muses/desktop` 导入 `CmItem` 时报错并且渲染空白。请在入口文件中添加它们的导出，或者更新 `config.json`。

## 遇到的坑 (Gotchas & Workarounds)
- **ChipMenu 及其衍生组件的位置**: `ChipMenu`（包括基于它的 `ModelMenu`、`ReasoningMenu` 等）默认是从上一个相对定位的锚点向上（或者向下）弹出的绝对定位元素。如果不包裹在一个有相对定位 (`position: relative`) 以及适当高度的容器中，预览时会因为溢出截断或者定位在视口之外而导致不可见（纯黑屏/空白）。解决方案：在所有此类组件的外层套一个 `Wrapper` div（包含 `position: 'relative', width: 280, height: 280` 及内层的 `position: 'absolute', bottom: 20` 等），从而给其下拉/上拉留出空间。
