# 第三期 D02 / D08 / G06 / P07 独立视觉对照

## 冻结条件与边界

- 复核者：view3；未参与本期 D02/D08 实现。依据 `.scratch/b-impl/DESIGN-COVERAGE.md` 第三期表、B 版 `README.md`/`ACCEPTANCE.md` 及以下批准基准图。
- 版本：当前 worktree 为 dirty，HEAD 为 detached（不以源码状态替代截图指纹）；仅使用本报告列出的截图和随附 JSON 几何记录。
- 视口：目标截图均为 DPR/缩放未记录的像素截图；1440×900：`realHit`、`notePicked`、`scale200`、`inkDock`、`recheck2`、`oldFix`、`afterFit`；1280×800：`compactHit`、`compactFocus1`。不据截图像素推断 CSS DPR/缩放。
- 服务/浏览器/数据：按用户要求不启动服务、不操作浏览器、不写 DB；静态受控样本，仅做视觉同态/边界对照。功能、持久化、键盘/触屏、动效和站点评分不在本报告分母。
- 原型基准：`reference/draw.png`、`draw-open.png`、`shared-written.png`、`notes1440.png`；计划价现场基准 `.data/b-impl/fresh/targetdrag.png`。

截图 hash（SHA-256）已固定：`realHit e6e9b964876b3053adac69ef7077144346c4502f78a0c4e67023156dc904e4be`、`notePicked f81ef68c860b18602d2af0af4bbe4d48587ca7f8a7d4790991e1aa3f56bcecb4`、`scale200 784c85b68136283e44aae762532c02f5d8a30c413b07df77fb1b554a0a79b96b`、`inkDock 40cadff3f980ae5b6d4dfdbbd079e3a234fe2dae678dea84e9568ff00a833f8d`、`compactHit 848f56f3c589e19e441de732997f1226dea86fcd6df7454647536ae20e0f68f9`；`recheck2 b0677401d7228958f5036df046773bf8e278d0b78865c1b6f2469e969208f67b`、`oldFix 09e08569cbc386c9abfb60d2dd7469c653bdb3429dc00f7c6348e8bce83da028`、`afterFit f5023b511b9fa95d6cae077d6c833bb6c097794f442f43d745370cc40ba4b5b0`、`compactFocus1 c0330f0a53b68b1258d8315ca6f183c760e43bfa71118f2dce67d987c43e6027`。

## 对照结果

| 范围 | 对照证据 | 视觉结论 | 观察 |
| --- | --- | --- | --- |
| D02 绘图工具、选中条 | `realHit.png` ↔ `reference/draw.png` | PASS（截图级） | 做多盈亏比选中态有控制点和编辑条，编辑条在对象上方、未碰价格轴；快捷色、自选色、线宽、线型、锁定、删除齐全。编辑条 36px 高。 |
| D02 文字编辑 | `notePicked.png` ↔ `reference/shared-written.png` | PASS（截图级） | 编辑浮层在文字卡左侧紧邻（右缘约 x512，卡左缘约 x519），不盖住原卡；textarea 304×96，取消/完成同一行，符合已批准“优先紧邻左侧、短文正文高≥96”的预算。与参考图的对象位置不同，是样本锚点不同，不是布局回流。 |
| D02 缩放/左栏/窄屏 | `scale200.png`、`inkDock.png`、`compactHit.png` ↔ `draw-open.png` | PASS（截图级） | 1440 收起舞台 x44–1440、左栏展开后 x284–1440，左栏宽 240；1280 工具条和浮层均在图区内，底栏单行无截断。 |
| D08 计划三价与右栏 | `recheck2.png`、`afterFit.png` ↔ `targetdrag.png`/`notes1440.png` | PASS（截图级，保留滚动态观察） | 1440 右栏稳定 x1120–1440、宽 320；入场/止损/止盈输入和图上线标签可读。`afterFit` 的 100/95/110 三条线均在图面内，标签未被轴或右栏截断；`compactFocus1` 1280 仍保持右栏 x960–1280、宽 320，153.2/158.5/147.2 三条标签可见。 |
| G06 归属与阶段提示 | `oldFix.png` | PASS（视觉状态） | 右栏明确“正在写 · 入场前判断”，没有沿用持仓过程标题；“原计划已留存，只读”可见，未显示未来成交。 |
| P07 旧计划只读值 | `oldFix.png` | PASS（视觉状态） | 旧快照三价 175/180/160 清晰可读；“查看计划”而非编辑式入口，右栏只读文案、方向/口径/三价均在同一信息层级。 |

## 局部差异与待跟进

1. `recheck2.png` 是右栏内部深滚动状态：标题/关闭键仍固定在顶部，但内容区在分隔线下方从一个已开始的段落切入；随附 `recheck2.json` 的记录阶段按钮和阶段笔记 rect 已在视口上方（负 y），计划输入从 y≈348 开始。这符合“右栏内部滚动”方向，但截图不能证明该滚动位置是否为用户动作后的有意位置。建议主控在真实浏览器补一张 scrollTop=0 与进入修订段后的同态图；当前不判实现 FAIL，标为 `NOT VERIFIED（滚动位置意图）`。
2. 参考 `draw*.png` 未绘出自选色方块，现状 `realHit`/`compactHit` 显示自选线条色输入（18×20）；这是 README Q6 明确允许的“六色快捷键位加现有自选色”，属于已批准能力带来的局部差异，不开缺陷。
3. `notePicked.png` 的编辑器与参考 `shared-written.png` 不在同一画布坐标，这是因为文字锚点不同；相对关系（左侧避让、无裁切、五项样式可见）符合已批准空间规则，不应做像素级位置比较。

## 覆盖与结论

- 本次登记 4 个 ID，4/4 有同态截图结果；截图级视觉：D02 PASS、D08 PASS（滚动意图 NOT VERIFIED）、G06 PASS、P07 PASS。
- 本报告没有真实操作、浏览器、CSS/DPR、动画帧、状态链或持久化证据，不能把上述截图级 PASS 扩写为功能/端到端/整页验收。
- 受影响视觉范围未见 P1/P2 遮挡、错位、裁切或层级错误。唯一需要主控补证的是 D08 右栏深滚动时的首段裁切意图；补图前保留 `NOT VERIFIED`，不阻断本报告给出局部截图对照结论。

## 静态截图补验（本轮追加）

### 冻结条件与证据边界

- 补验范围只覆盖 D08、G06/R04、E09、D02 及保存/展示样本；不扩展为全功能、端到端、站点评分或交互验收。
- 主控提供的运行条件标记为 Chrome、100% 缩放、DPR 1；本补验仍只读取已落盘渲染图和 JSON，未启动服务、未操作浏览器、未写产品或 DB。
- 新增 1440×900：`price/base/{scrollTarget,scrollHead,checkk11,checkj13,reopenFirst,hideLate,choice2}.png`、`ink/base/{scale200,inkDock}.png`、`ink/beforeClip/{ink200,inkDock,scale200}.png`、`save/run1/s06-invalid-after-delete.png`、`showcase/P3Done{,List,Back}.png`；新增 1280×800：`ink/base/{compactClipped,clearDelete}.png`；新增 1080×800：`ink/base/narrowDock.png`。
- `scrollHead-geometry.json` 的右栏 pane y=0、h=2346；`scrollTarget-geometry.json` 的同一 pane y=1478、h=2346，窗口可见 h=786。两份几何记录与截图均固定了“顶部态 ↔ 深滚动态”的对照样本。

### 补验结论

| 范围 | 新增对照 | 结果 | 静态观察/边界 |
| --- | --- | --- | --- |
| D08 右栏滚动意图 | `scrollHead.png` ↔ `scrollTarget.png` + 两份 `-geometry.json` | PASS（静态意图已验；交互仍 NOT VERIFIED） | 顶部态完整显示右栏标题、阶段 tabs 和首段；深滚态标题/关闭键仍固定在 1120–1440 右栏顶部，内容在内部 pane 里滚动，未向价格轴或底栏溢出。pane y=1478 的几何值直接证明滚动位置差异；不能据此证明真实鼠标/触控滚动操作。 |
| G06/R04 阶段与记录归属 | `checkk11.png`、`checkj13.png`、`reopenFirst.png`、`hideLate.png` | PASS（截图级） | 交易列表/图上文字卡均留在各自 chart-stage 内；`reopenFirst` 的“持仓记录”右栏与图面分界清楚；`hideLate` 显示“目前未显示成交/所选记录晚于当前进度”，没有把未来成交画进当前阶段。1440 下右栏 x=1120–1440，轴带和右栏之间无重叠。 |
| E09 阶段选择 | `choice2.png` ↔ `notes1440.png` | PASS（截图级） | “事后复盘” tab 选中，阶段问题、成交卡、补记入口在右栏层级内可读；右栏内下方内容虽继续延伸，未见横向溢出或价格轴遮挡。 |
| D02 1440 缩放/左栏 | `scale200.png`、`inkDock.png` ↔ `ink/beforeClip/{scale200,inkDock}.png` | PASS（截图级） | 1440 收起 chart-stage x=44–1440；左栏开启后 x=284–1440，左栏 240px。注释线/文字卡/盈亏框在 stage 内裁切，未裁切成越过价格轴或右边界的浮层。当前与旧版在边界行为上未发现回归。 |
| D02 1280/1080 边界 | `compactClipped.png`、`clearDelete.png`、`narrowDock.png` | PASS（截图级） | 1280 选中编辑条约 x=720–1071，仍在 chart-stage 内；`clearDelete` 的价格水平线止于绘图区右界 x≈1196，轴标签在其右侧，未压到边界。1080 左栏仍 240px、chart-stage x=284–1080，右侧轴标签可读，底栏单行无截断。 |
| 保存后失效选择 | `s06-invalid-after-delete.png` | PASS（视觉状态；保存/撤销功能未验） | “原选择已失效/缺少已留存原图/所选快照已删除或被替换”与删除 toast 同时可读，右侧更多操作抽屉卡片没有被截断或压出视口；“保存中…”属于样本状态，不作功能结论。 |
| P3 展示三态 | `P3Done.png`、`P3DoneList.png`、`P3DoneBack.png` | PASS（截图级） | 收起、交易列表展开、底部交易列表焦点三态均保持 chart/左栏/底栏边界；焦点环完整，未遮挡成交标签或轴线。 |

### 局部差异、缺陷与未验证项

1. 上一轮 D08 的“滚动位置意图”从 `NOT VERIFIED` 收窄为：**静态意图 PASS**。`scrollHead`/`scrollTarget` 的 pane y=0/1478 配对、固定头部和内部内容裁切相互一致；**真实滚动输入、scrollTop 变化来源、键盘/触控行为仍 NOT VERIFIED**。
2. `compactClipped` 名称不改变结论：画面中的编辑条、对象控制点和价格轴均在边界内；没有发现名称所暗示的当前裁切缺陷。旧版 `beforeClip` 三图可作为同场景历史对照，未见当前版本新增轴线穿透或工具条溢出。
3. `clearDelete` 的“部分价格超出视野·适应全部”提示和保留的两张文字卡是状态样本；本补验只确认提示、卡片、轴线的视觉关系，不确认删除/适应全部动作是否真实生效。
4. 本轮未发现新增 P1/P2 视觉缺陷。仍不把任何 PASS 扩写为功能、持久化、交互或全页验收。

补验截图 SHA-256：`scrollTarget 95d9e2d1f8581245cd298aa5b7444dc7e9531ed01b53112bf6502c8b11532d55`、`scrollHead bec788b022793a21800b904e3b80d40a50783f41b94a2af8aec00b5755364ccb`、`checkk11 55edca0e459510cff0ac77eb446c98407bae3e1babb1e69751b78a4bfe1f5de5`、`checkj13 d06d7c72b9eb7376945de78e0ef210f51b0156e4f036ad6a20cd278b7a41101d`、`reopenFirst 3289f6ca941d1cfb82eed11280ea433a75168a0b7838f304269593164b80bc37`、`hideLate 46475f396ee60164dab85396d4e70b509f74412940fc62ddd2a80fa2d7fb22d1`、`choice2 d5d54753aec2e952e29aa53e27be273564cd2ac99e10649439479b54f62ea864`；`compactClipped 633c7d9595a57e377ab91ea443a178300aaaaec8008ef22dd30bda5840451eec`、`narrowDock 3ee1e1da06f97ea52804e09ac43b4d217c8e4fcc43acad9e80b3769cbd283d61`、`clearDelete cf6ea5ebd3bb650053917a4222a86333b402ed66966a096f99ee196a9b5fdbc2`、`s06-invalid-after-delete 6e17498374ad2935a0e2d4f833feed74b1ec6919a9e171fbc15042121fa8e100`、`P3Done 4f52873e997d1c96f02a3f4d4294356568b43eacd8ac3c666242dff8e459852c`、`P3DoneList d6fd07aa4c52fc262c97fc05fca95e5473bc9e4475472545e7df46945f1c91de`、`P3DoneBack 962c82d911cfdf8f59dbb5e76768fe3add8238f80d1d43dcb09e6a7385b07854`。

## E08 / E11 / S03 / C10 / G04 静态视觉复验（本轮追加）

### 冻结条件与对照范围

- 仅复查 `.data/b-impl/frozen.md` 绑定的 E08/E11、S03、C10、G04；保留前文 D02/D08/G06/P07 结论，不改写旧证据等级。
- 对照原型：`reference/notes1440.png`、`shared-written.png`、`shared-saved.png`、`freshBuy.png`。实图为 `price/base/{evOpen,evMiss,evChanged,dupManual,revLabel,manualTwo,evidenceMissing,evidenceBack,fixedTime,fixedPeek,splitTime,preLoaded,holdLoaded,readThree}.png`、`ink/base/emptyPair.png`、`showcase/P3End{,List,Back}.png`，以及后生成的 `price/base/evidenceNarrow.png`；全部静态读取，未启动服务、未操作浏览器、未写产品或 DB。
- 1440×900 为主样本；`evidenceNarrow.png` 为 1080×800。Chrome 100% / DPR1 是主控提供的冻结运行标记，不能替代本次静态样本的实时交互证据。

### 对照结果

| 范围 | 证据 | 结论 | 实际观察 |
| --- | --- | --- | --- |
| E08 关联入口/原引用 | `revLabel.png`、`manualTwo.png`、`evidenceMissing.png`、`evidenceBack.png` ↔ `notes1440.png`/`shared-saved.png` | PASS（现行人类标签态，截图级） | 现行样本以“图上文字·第 1/2 版”“留存快照·日期”呈现版本/证据，失效态明确“留存快照已失效，可另选证据，原引用仍保留”，撤销与返回焦点环可见；未把新版本默认替换旧引用。 |
| E08 失效历史态 | `evOpen.png`、`evMiss.png`、`evChanged.png` | **局部 FAIL / 待主控分类** | 这三张样本仍把 `Text r1` / `Text r2` 作为关联列表的首要显示名；`evMiss` 的失效快照提示本身清楚，但内部 ID 露出，违背 frozen.md 记载的“不可暴露内部编号作为首要信息”。后续 `revLabel` 等样本已改为人类标签，因此当前目录同时存在修复态与旧/回归态，不能把 E08 统一判 PASS；需主控确认这些截图是否为历史失败证据并确保最终态不再复现。
| E08 空态与窄屏 | `emptyPair.png`、`evidenceNarrow.png` | PASS（截图级） | 空态明确“暂无可关联的图上文字或留存快照”，没有伪造关联；1080×800 右栏约 x=780–1080、宽 300，长标签自然换行且未压住价格轴或底栏。 |
| E11 三阶段笔记/右栏层级 | `preLoaded.png`、`holdLoaded.png`、`readThree.png` ↔ `notes1440.png`/`shared-written.png` | PASS（截图级；滚动/读回功能未验） | 入场前、持仓、事后 tab 与标题分别可读；阶段笔记、最近可见成交、原计划/实际结果按层级落在右栏。`holdLoaded` 的 80 @ 158.9 与 `readThree` 的 40 @ 159.4 未穿透到错误阶段；面板底部内容可继续内部滚动，未见横向溢出。 |
| S03 快照层级/失效 | `fixedTime.png`、`fixedPeek.png`、`evMiss.png`、`evidenceMissing.png`, `evidenceBack.png` ↔ `shared-saved.png` | PASS（截图级） | 已存快照浮层、编辑快照态、删除 toast、已删除快照列表及撤销入口均有清晰层级；`fixedPeek` 的“更新此快照/返回工作图”落在底栏，未混成新快照入口。 |
| C10 时间边界 | `fixedTime.png`、`fixedPeek.png`、`splitTime.png` ↔ `shared-saved.png`/`freshBuy.png` | PASS（截图级） | 事实行分列显示“回放至 04-09 16:00 美东”和“成交至 04-10 09:51”；快照卡的“行情至 2018-04-09 16:00:00”与图面一致，拆分弹窗逐笔列出 10:05、12:15，不以收盘时间冒充成交时间。 |
| G04 拆分当前决策 | `splitTime.png` | PASS（截图级；校验/提交未验） | 居中对话框约 x=451–990，第一/第二组卡、逐笔复选框、取消/禁用确认均在视口内；漏分的第二组保持空，未出现按钮被裁切。组号输入显示 `futu:...` 原始键及 `-split-3`，属于用户可见内部标识，需主控确认是否为允许的组号显示（本报告不把它扩写成功能缺陷）。 |
| 展示三态 | `P3End.png`、`P3EndList.png`、`P3EndBack.png` | PASS（截图级） | 收起、左栏列表、焦点返回三态与前轮 P3Done 一致，成交标签、价格轴和底栏没有新遮挡。 |

### 偏差、缺陷与未验证项

1. **E08 需要保留一个明确的视觉缺陷记录**：`evOpen`/`evMiss`/`evChanged` 的 `Text r1`/`Text r2` 与 frozen.md 的禁止内部编号要求直接冲突；`revLabel`/`manualTwo`/`evidenceMissing`/`evidenceBack` 已展示人类标签修复态。该差异不能在截图之间静默平均，最终交付前主控应确认当前代码是否仍能生成旧标签；若能生成，应按 E08 回归处理。
2. `splitTime` 的 `futu:...` 分组键同样可见，但规格只明确首组只读/其余可编号，未提供专门原型文本；暂记 `NOT VERIFIED（组号是否允许原始键）`，不替代 G04 功能验收。
3. `evidenceNarrow.png` 现已生成并通过静态查看；在其之前不存在该文件的短暂窗口不构成缺失证据。窄屏当前未见关联文案、价格轴或底栏裁切。
4. 本轮除 E08 标签一致性外，未发现新增 P1/P2 遮挡、错位、溢出或层级缺陷；所有 PASS 仍仅是截图级，不包含真实删除、撤销、提交、读回、键盘/鼠标/触屏或持久化结论。

本轮截图 SHA-256：`evOpen 831cd28d9306d72b3c254b48f3f4a37c645709e1c55094d0553728b0b35f6cf5`、`evMiss 385f7960fe64bfce1b4daa1102b0757e26141b6457a574ecef6ae38280539e53`、`evChanged 21ab42333679a341b98b452edafa5dfe7cd82cf9115e35eb974bd5c1e531a81b`、`dupManual 4e66143be3513df0ec08af27ac85be02cab4d006335a998a340bf595cf6ebd1c`、`revLabel 2a9b63e3560c7c1d42ae4a213f9097a63c128ed58354cc75e3b81020a4df5ce5`、`manualTwo a09ba91cbff43d96d4aa15d7b29d16b19c4d22958fa8b9f2c605580149d7a4a7`、`evidenceMissing d01e0e35146e716b8d8782d785f98065d05c1dc16d21b7cb8a4618ed8ce1b70f`、`evidenceBack 2644264856887f667937bad6c55ec54dd69ac20742ef4eed723a2deb48cda948`、`fixedTime dacd68770e8f648446df349f7b173ad5d427bb03e72e43df097e3c622e47ecee`、`fixedPeek 6906077d97d75e3b7294a450c15596edb474d7c3526af9e6bebeaf14`、`splitTime bab6c953d56d961030c9b8a2cf1bd29b879f6e41908691c7d385204118c5fe58`、`preLoaded 97dae37e342193cd33b6ee6456ff33d707c456e81bfc0e731cfbf5a0889b3de8`、`holdLoaded 9c6d94f442655aa188aad77e874129904a988ddfc75f4446d2b712fd1c74ebc7`、`readThree 6bc620df3a0a25747af965a0b2f622a72a82f7d19cbced1e9220be28970c69d6`、`emptyPair be50d8ad7d87931758514e44d3d269671ce3112adc3cd5bd68a2b73e69bea3d5`、`P3End 4f52873e997d1c96f02a3f4d4294356568b43eacd8ac3c666242dff8e459852c`、`P3EndList d47d20c060be76a0a56800633d56f965e8169b83f166b68b4cb0d84325ec0e1d`、`P3EndBack 962c82d911cfdf8f59dbb5e76768fe3add8238f80d1d43dcb09e6a7385b07854`、`evidenceNarrow 2631c0cced39956a398019e4159b36956e7fb7ced02f96ae7d042707d0d464c7`。
