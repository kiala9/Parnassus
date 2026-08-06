---
label: 诚实评点
kind: editor-preset
desc: 指出问题，不修改
group: 自定义
surface: chapter
dispatch: compose
applyMode: replace-selection
---
对下面选中的段落做诚实评点，不修改原文。

前文（仅供理解上下文）：
{前文}

要评点的段落：
{选区}

{指令}

从这几个角度评点：
1. 节奏：哪里拖了、哪里太急
2. 信息密度：哪里信息过载、哪里空
3. 人物动机：是否能从对话 / 动作里看到
4. 画面感：读者能看到的画面是什么

每条最多 1 句话，总共不超过 4 条。只输出评点，不要改写原文。
