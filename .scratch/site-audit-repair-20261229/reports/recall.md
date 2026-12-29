# 复盘返回与读取修复报告

状态：实现者报告，未接受。协调者负责真实浏览器、独立视觉比对和集成验收。

## 触发与范围

- 触发：`DESIGN-COVERAGE.md` UX-P1-2、`.scratch/site-audit-wayfinder-20261229/UX-REPAIR.md` L70。
- 已读参考：`.data/site-audit-private/k-open.png`、`k-open.ax`、`workspace.ax`，以及 `review.png`、`x-click.png`、`x-return.png`。
- 本批修改仅限 `app/components/recall/`、`app/lib/recall/` 及本报告：返回样式、错误态出口、读取契约、未保存离开确认与针对性回归。
- 只读追溯 `app/components/workspace/workspace-recall-host.tsx` 的来源路由和 `app/api/storage/recall/route.ts` 的返回契约；未改通用 workspace、API、数据库、依赖或来源逻辑。

## 控件登记

|控件/路径|作用范围|本批处理|证据|
|---|---|---|---|
|`.recall-return` 返回按钮|复盘头部，来源为分析/交易库等既有路由|宽屏显示完整 `返回分析`/`返回交易库` 文字；保留箭头、焦点和点击回调|`RecallHeader` 的 `returnAction` 透传；CSS scoped to `#recall-room`|
|`.recall-return` 窄屏状态|宽度 `< 960px` 的复盘头部|视觉保持 32px 图标热区，文字仍在 DOM/无障碍名称中，不强制头部额外换行|CSS container query|
|文档读取|`fetchRecallDocument(episodeId)`|仅 `{ error: { code: "not-found" } }` 的 404 → `null`；其他 404、503、无效 JSON 和回合错配抛错，不安装空稿|`route.ts` 契约、`repository.ts` 与回归测试|
|读取错误态返回|无文档/读取失败时的 `role="alert"`|保留重试；透传父级来源返回控件，避免错误态困在复盘页|`RecallWorkspace` 与工作区回归测试|
|未保存离开|存在本地编辑且目的地离开|第一层提供继续编辑/保存后离开/放弃修改；放弃修改进入第二层确认，仅在无在途保存时清除本地脏状态并放行，已保存记录不写不删|`useRecallConfirmation`、`useRecallSession`、`useRecallPersistence` 与回归测试|

## 实现结果

1. 恢复桌面复盘头部的来源返回文字；不再让宽屏只剩箭头。
2. 窄屏只压缩视觉呈现，不移除完整可访问名称，避免返回目标不可读。
3. 读取层现在只接受 API 明确的 `not-found` 文档缺失契约；非预期 404（错误码不符或缺失）、503、200 回合错配均抛出，工作区错误态不再以空稿覆盖。
4. 错误态保留“重试读取复盘草稿”，并显示父级“返回交易库/返回分析”等来源按钮。
5. 未保存离开第一层仍可取消/保存后离开；新增“放弃修改”后必须再次确认。放弃分支只在没有保存队列或请求时通过 `discardLocalDraft` 清除本地脏状态并返回，不调用保存、不删除或改写服务端记录；保存进行中则拒绝放弃导航。

## 验证矩阵

|验证项|结果|边界/未验项|
|---|---|---|
|`app/lib/recall/repository.test.ts`|PASS，4 tests|只覆盖 repository 合约，不替代 API/浏览器|
|`app/components/recall/recall-workspace.test.tsx`|PASS，定向错误态测试 1 test|未覆盖真实 CSS layout/像素位置；此前整文件命令因测试夹具缺少 `returnAction` 的一次失败已修正，修正后的该路径已通过|
|未保存放弃修改|PASS，定向测试 1 test|覆盖两层确认、无保存调用；保存进行中竞态和真实浏览器焦点回归未验|
|404 文档缺失|PASS：标准 `not-found` 404 返回 `null`|仅约定文档不存在；未在真实服务复现非预期 404|
|非预期 404/503|PASS：4 个 repository 回归样本均拒绝|真实服务响应、错误文案和隔离库未验证|
|回合错配/保存冲突|PASS：现有 repository/workspace 断言保留保护路径|真实服务冲突与未知回合未验证|
|返回按钮鼠标、键盘、窄屏读屏|NOT VERIFIED|协调者需在 1440×900、390×844 和断点两侧直接操作并检查焦点/来源恢复|
|503、非预期 404、空稿覆盖保护|代码/单测 PASS，浏览器 NOT VERIFIED|未启动服务，未改库；需隔离环境实测|
|未保存离开三分支|代码/单测 PASS，浏览器 NOT VERIFIED|需协调者实测继续编辑、保存后离开、放弃修改；另验保存进行中时放弃按钮不能绕过守卫|
|触摸与滚动恢复|NOT VERIFIED|不在本批自动化范围|

## 约束记录

- 未启动服务器、未写数据库、未运行全仓测试、未新增依赖。
- 未声称视觉或集成接受；本报告仅记录局部实现和针对性测试结果。
