# P5 26a–26h 导出视觉独立复核（view4）

## 结论摘要

本报告是未参与 P5 导出 UI 实现者的静态渲染复核，仅覆盖截图中可见的布局、层级、状态、裁切、可读性和恢复主图；不代签功能、文件内容、持久化、键盘焦点、AX/读屏或真实权限行为。

当前修后证据（`p5/after`、`small`、`fallback`、`narrow`、`rights`、`rightsSmall`、`deck`、`pptxAfter`）中，底栏和回执在两档视口均可见，目录失败计数、版本来源、按钮禁用和 PPTX 回执分离，主图恢复画面完整，视觉上 PASS（范围限定于下列已直接看图的状态）。

保留的历史 FAIL 是 `orderAfter/first.png`（同组 `moved/reentered` 也显示旧版长列表把底栏推到视口下方/贴底）：ZIP 回执只剩底部边缘或不可见。这与 26g/原 `sample/third.png`、`before/finished.png` 的问题同态。`fallback/first.png`、`narrow/first.png` 的修后复验已显示完整底栏和绿色 ZIP 回执，故历史缺陷不应覆盖修后结论，但旧证据不能删除或改写。

## 冻结条件与范围

- 版本：worktree `3d8c/TradeReview`，当前 HEAD `85a10fd69a`；本次只读看图，未改源码、未启动服务或测试。截图时间以证据文件为准（例如 fallback 04:45:01 +0800）。
- 对照：`.scratch/b-impl/DESIGN-COVERAGE.md` 第五期 26a–26h；原型/现有 B 视觉基准为 `docs/design-system/iterations/2026-12-27-replay-dock-b/reference/notes1440.png`、`shared-saved.png`、`shared-more.png`。P5 没有新原稿，按 26d/26f 的明确空间契约（操作与回执分离、2/6/0/6/长路径可折行、无底部裁切、按钮回执间隔）及 `p4/market/a/expPartial.png` 失败回执对照。
- 视口：宽档 PNG 均为 1440×900，窄档 PNG 为 1080×800；截图未提供独立 CSS/DPR 日志，因此不把像素尺寸推导为断点，仅以文件标注和可见布局比较。
- 直接看图范围：`before/finished`、`sample/third`、`pptxProbe/result`、`p4/market/a/expPartial`；`after/{writing,finished,deny,third,completed,escaped}`、`small/{writing,finished,deny,third,completed,escaped}`；`pptxAfter/{loading,result,previous}`；`orderAfter/{first,moved,reentered}`；追加 `fallback/{first,previous,back}`、`narrow/{first,previous,back}`、`rights/{deny,third}`、`rightsSmall/{deny,third}`、`deck/result`。

## 逐项观察

### 26a/26b：来源、版本、目录失败和禁用状态

- `p5/after/writing.png`：当前草稿标签保持选中，底栏显示“当前草稿（已留存内容）”；ZIP 与目录按钮均为灰色禁用，右侧绿色“正在写入目录，请勿切换导出版本或顺序…”独立成块，没有压住按钮或列表。
- `after/finished.png`、`after/completed.png`：分别显示当前草稿和上次完成版本，底栏来源文本随选中版本改变，ZIP/本地目录两个按钮同级排列，绿色写入回执完整可读，未见上次成功回执错误残留。
- `after/deny.png` 和 `small/deny.png`：红色失败回执包在底栏内部，长文折为两行但没有越过下边框；按钮仍与回执分离。`rights/deny.png`、`rightsSmall/deny.png` 的计数“未获得目录写入权限（0/6）”完整可见，属于更清楚的权限拒绝态。
- `after/third.png`、`small/third.png`：部分写入失败路径的路径串折行后仍在红色回执框内；追加 `rights/third.png`、`rightsSmall/third.png` 直接显示“（2/6）”和目标路径，宽窄两档均未裁切。权限计数、失败原因和“重试或下载 ZIP”在同一视觉层级，未与主图/底栏混淆。
- 这些截图证明“看起来能辨认版本、禁用和失败信息”，不证明权限请求、重试写入或文件数量实际正确。

### 26c/26f：PPTX 加载、结果与按钮/回执分离

- `p5/pptxAfter/loading.png`：`正在生成 PPTX…` 按钮为禁用态，说明文字、版本提示和快照列表仍可读，未出现生成中误切版本的视觉混乱。
- `pptxAfter/result.png`、`pptxAfter/previous.png` 与追加 `p5/deck/result.png`：`下载 PPTX`/禁用按钮和绿色“PPTX 已开始下载”在同一行但有清楚间隔，回执不粘在按钮边框内；当前草稿与上次完成版本的说明和快照数量随标签切换，信息顺序稳定。`pptxProbe/result.png` 的旧状态作为历史对照保留。
- 视觉上满足 26f 的“按钮与回执同级、间隔至少可辨认”的要求；截图不证明实际 PPTX 字节或下载成功。

### 26d/26e/26g：底栏和 ZIP 降级

- 历史 `p5/before/finished.png`、`sample/third.png`：长列表占满弹窗，底栏按钮/回执不在首屏或只露出边缘；`p4/market/a/expPartial.png` 的失败回执也贴近底部，说明原先空间预算不足。历史 `pptxProbe/result.png` 仅作为旧按钮/回执布局参照，不替代修后证据。
- 历史 `orderAfter/first.png`：底栏文本、按钮可见，但绿色 `ZIP 已开始下载` 在弹窗下边框处被裁掉，只剩上缘；这是明确的视觉 FAIL（P2，底栏/反馈裁切）。`orderAfter/moved.png` 和 `reentered.png` 的长列表状态也不能证明完整回执可见：一张底栏落在截图外，另一张回执/底栏贴底，故均记录为历史 `NOT VERIFIED/FAIL`，不能作为修后 PASS。
- 修后 `fallback/first.png`（1440×900）显示完整三张卡、底栏来源、ZIP 按钮、禁用目录按钮、浏览器不支持目录的说明以及绿色 `ZIP 已开始下载`，均在弹窗边界内；`fallback/previous.png` 同样保持上次完成版本选中，底栏没有被历史版本切换推走。
- 修后 `narrow/first.png`、`narrow/previous.png`（1080×800）弹窗较窄但无横向溢出，卡片缩略图、标题、说明和底栏仍可读；`narrow/first.png` 的绿色 ZIP 回执完整可见。`fallback/back.png`、`narrow/back.png` 关闭弹窗后主图和底栏恢复，没有导出层残留或主图被遮挡。
- 因而 26g 的旧裁切在追加 fallback/narrow 实际渲染中得到视觉修后复验；旧 `orderAfter` FAIL 仍需保留作为回归历史。

### 主图、底栏和恢复

- `after/escaped.png`、`small/escaped.png` 以及 `fallback/back.png`、`narrow/back.png` 中，导出层关闭后 K 线主图、顶部身份/回合信息和底部回放栏恢复；没有出现导出弹窗遮盖主图、底栏被推离视口或空白遮罩残留。
- 与 `notes1440.png` 的 B 参考相比，主图仍是首屏主区，导出只是居中的暗色层；参考中的右栏/底栏层级未被导出状态改写。当前截图没有提供导出弹窗打开时的全部背景右栏状态，因此只对可见主图和底栏作结论。

## 问题与状态

| ID | 严重度 | 分类 | 证据 | 实际观察 | 状态 |
|---|---|---|---|---|---|
| P5-26g-V01 | P2 | 布局/反馈/底部裁切 | `.data/b-impl/p5/orderAfter/first.png`；同组 `moved/reentered.png` | 旧长列表使底栏或绿色 ZIP 回执落在弹窗边界外/只露边缘；不能让用户确认结果 | 历史 FAIL，已由 `fallback/first.png`、`fallback/previous.png`、`narrow/first.png`、`narrow/previous.png` 直接复验修后视觉 |
| P5-26d-V01 | P2 | 布局/密度 | `.data/b-impl/p5/before/finished.png`、`sample/third.png`、`p4/market/a/expPartial.png` | 旧版本 footer/失败回执在长内容下不可见或贴边 | 历史 FAIL，保留，不以新图覆盖 |
| P5-26h-V01 | P3 | 反馈可读性 | `.data/b-impl/p5/rights/{deny,third}.png`、`rightsSmall/{deny,third}.png` | 0/6、2/6、路径、重试/ZIP 说明均完整，长路径可折行且不遮挡按钮 | PASS（仅视觉） |
| P5-26f-V01 | P3 | 控件/反馈间距 | `.data/b-impl/p5/pptxAfter/{loading,result,previous}.png`、`deck/result.png` | PPTX 生成中禁用清楚；结果回执与按钮同级分离 | PASS（仅视觉） |

## 控件/覆盖口径

本轮是指定截图的独立视觉审查，不是全站控件普查；截图中的版本切换、ZIP/目录、PPTX、失败回执和关闭/恢复状态均已按上述实际渲染登记。没有真实点击、键盘、触屏或读屏操作，不能计算点击覆盖率、点击尝试率或 AX 通过率；这些项目为 `NOT VERIFIED`，不因静态 AX 文本存在而代签。权限计数和下载回执是视觉证据，不代表权限/下载状态链成立。

## 未覆盖和边界

- 未验证 ZIP/PPTX 字节、目录实际写入、重名覆盖、部分文件落盘后的停止规则、重试是否只写剩余项、版本/排序持久化和 reload。
- 未验证鼠标拖序、键盘 Tab/Enter/Escape、焦点回退、屏幕阅读器、真实浏览器权限对话框、动画中间帧及外部文件选择器。
- 未覆盖未列出的导出数据集、其他浏览器/DPR、真实小于 1080 的断点、移动/触屏设备，以及主控负责的整页功能和数据保护。

## 独立视觉门槛

在“P5 当前修后截图的指定视觉状态”范围内：PASS；历史 `orderAfter`/早期底栏裁切 FAIL 作为回归证据保留。功能正确性、端到端状态链、真实权限/下载、键盘/读屏均为 NOT VERIFIED，不能据本报告宣称 P5 全部验收或整页交付。
