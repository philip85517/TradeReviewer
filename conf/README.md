# 运行时配置

**2026-11-23 命名与流程：公共目录下称“部署版本数据库”，各 worktree 下称“测试版本数据库”。测试版本首次从部署版本同步，后续持续保留；有已确认的数据库迭代差异时，提交远端前先同步并切换部署版本，通过一致性验收后再推送。** 完整要求、当前地址、配置职责和实施差距见 [数据库管理约定](DATABASE-POLICY.md)。2026-11-26 已落实标准调试持久副本与通用解析默认隔离，见默认解析验收；受管生产 Web/worker 隔离链也已接受，容器与实际部署仍未验收。显式声明工具的本批接受记录与[迭代声明使用说明](database-iterations/README.md)区分工具验收和当前分支待评审；实际部署同步/切换及完整推送门槛仍开放，未安装自动推送拦截器。

`runtime.json` 当前记录部署版本数据库 B 的绝对路径、3022 端口和主机名。[debug-runtime.json](debug-runtime.json) 独立固定标准调试的测试角色、worktree 相对路径、3333端口/主机及初始化来源；实际绝对路径、复制时间、来源、迁移版本和最近动作记录在 `.data/tradereview-test.sqlite.metadata.json`。私有元信息、数据库和恢复备份不进入 Git。通用解析器默认选择当前 worktree 的测试版本，部署目标须显式指定；不会因目录中存在部署配置而默认连接 B。已有旧 worktree 不会自动获得本分支的新规范。

`native-environment.json` 与项目 `.node-version` 固定 Node.js `26.0.0`、加载的 SQLite `3.53.0`。标准调试和发布入口通过 `scripts/native-node.sh`（部署侧 `ops/native-node.sh`）读取配置的绝对执行文件路径；文件缺失会失败。原生发布及标准调试在产生副作用前查询 `sqlite_version()` 校验实际引擎，不使用 `process.versions.sqlite` 代替。数据库结构版本仍由迁移管理。独立运行时来源和安装说明见 [固定原生环境](NATIVE-RUNTIME.md)。

标准 worktree 调试入口 `make dev` / `npm run dev` 固定监听 `127.0.0.1:3333`，已有有效 `.data/tradereview-test.sqlite` 时校验后复用，保留本地写入，不打开部署库或执行 backup。目标缺失时才只读打开 `runtime.json` 指向的部署版本，用 SQLite backup API 初始化包含 WAL 的一致性副本。显式 `npm run dev -- --refresh-test-database` 会提示本地数据将被替换，先将旧库备份并校验到 `.data/debug-backups/test-*.sqlite`，再生成并验证候选后替换。普通重启不刷新；缺失模板沿用固定安全默认，非法模板停止。端口或目标占用、危险路径、损坏目标、孤立 sidecar、锁冲突及备份失败均退出，不回退部署库。发布后失败会说明阶段和恢复材料，需处理后再启动。

解析优先级：显式非空 `TRADEREVIEW_DB_PATH` → 显式非空 `TRADEREVIEW_RUNTIME_CONFIG` → 当前 cwd 的 `conf/debug-runtime.json` / 固定测试默认。各运行模式均隐式选择 `<cwd>/.data/tradereview-test.sqlite` 与 `127.0.0.1:3333`；缺失测试模板使用固定默认，存在但非法则停止。不再隐式读取项目部署配置或本机 `~/.config/tradereview/runtime.json`。显式 DB/config 沿用默认端口3022；相对的显式配置文件按 cwd 定位，配置内 DB 仍要求安全绝对地址。测试写入仍必须显式设置自有隔离的 `TRADEREVIEW_DB_PATH`。`NODE_ENV=production` 本身不触发部署版本选择；推送前的数据库同步/切换按上述约定执行，worktree 普通运行仍连接测试版本。

通过显式配置选择的数据库及隐式测试库必须已存在，启动器与默认 SQLite 连接会在创建目录、打开库或启动子进程前检查；默认测试库缺失提示先经标准 dev 初始化；显式配置目标缺失则提示核对该目标并单独初始化或恢复。底层解析本身不复制/备份数据库。显式 DB 环境变量或函数路径仍允许调用者创建自有隔离库；这不是维护库缺失时的回退方式。存在性检查不防外部并发删除/替换，手工创建的路径别名亦不由通用解析器消除。开发使用各自测试版本；浏览器写入验收和并行测试任务另建一致性备份，再通过 `TRADEREVIEW_DB_PATH` 指向其自有隔离数据库。

自动化或特殊浏览器验收可绕过标准调试入口，调用底层启动器并自建隔离库：

```bash
TRADEREVIEW_DB_PATH=/absolute/path/to/isolated.sqlite \
  TRADEREVIEW_DB_ROLE=test \
  PATH="$PWD/node_modules/.bin:$PATH" \
  node scripts/start-local.mjs --dev --hostname 127.0.0.1 --port 3031
```

3031 仅为特殊验收示例。底层启动器不自动备份，调用方须准备、校验和清理自己拥有的数据库，不能将外部业务库当作测试清理目标。

## 受管启动的数据库身份记录

2026-11-26 已完成本入口的独立验收，不代表全部入口或实际部署已通过。

`scripts/start-local.mjs` 在启动 Web/worker 前输出一次 `[TradeReview database]` JSON 记录，包含 `role`、`pathSource`、`path`、`migrationVersion` 与 `migrationState`。环境、启动参数和身份检查使用同一次解析结果；已有数据库的记录路径经过 `realpath`，两个子进程获得同一绝对目标。探测仅只读查询迁移元数据，不执行业务初始化或迁移。日志是启动前观察值，不能作为随后迁移成功或部署一致性的证明。

隐式 worktree 目标的角色为 `test`；显式环境路径可通过 `TRADEREVIEW_DB_ROLE=test|deployment|unknown` 声明，显式配置可用 `role` 字段声明。旧显式目标未声明时记为 `unknown`，不能凭路径来源或 production 模式推断为部署版本。非法角色停止启动；没有环境路径的孤立 `TRADEREVIEW_DB_ROLE` 也会报错。标准调试入口明确传递 `test`，覆盖继承的外部角色。

已初始化目标输出观察到的迁移版本，状态为 `observed-before-start`；空库、缺迁移表，或调用者明确指定的尚不存在的新隔离路径，输出 `migrationVersion: null`、`migrationState: uninitialized`。探测不会创建这个新库；应用后续可以初始化它。配置/默认目标缺失、已有目标损坏或非普通文件均在启动子进程前停止。`--help` 保持参数/配置校验，跳过身份探测和 worker。直接 production 或容器入口的身份输出不在本批验收范围。

## 首页和交易库后台进程

受管启动器默认设置 `TRADEREVIEW_LIBRARY_WORKER=1`，由 `scripts/library-worker.mjs` 执行交易库投影任务。Web、首页和交易库后台进程共享同一个已解析数据库。单独关闭首页后台不影响交易库后台。需要同时关闭两者时显式设置 `TRADEREVIEW_HOME_WORKER=0 TRADEREVIEW_LIBRARY_WORKER=0 HOME_SOURCE_SYNC=0`，写入测试仍须使用独立数据库。

`scripts/start-local.mjs` 默认设置 `TRADEREVIEW_HOME_WORKER=1`，Web 和首页后台进程使用同一个最终解析出的绝对数据库路径。后台异步生成完整首页快照；页面读取和重试接口不在请求中同步重建。后台意外退出（包括退出码为0）会使启动器停止本次拥有的 Web 和进程后代，并以非零状态退出；正常停止会清理同一组进程。参数、路径和开关在启动子进程前校验。

`HOME_SOURCE_SYNC` 默认 `0`，只有显式设置为 `1` 才启动首页外部数据补齐调度；单独运行 `home-worker.mjs` 同样遵循此默认值，并要求显式绝对 `TRADEREVIEW_DB_PATH`。即使不补齐外部来源，后台仍会写入任务状态、派生快照并清理旧结果，因此开发与验收必须使用隔离库。

固定快照预览可设置 `TRADEREVIEW_HOME_WORKER=0 HOME_SOURCE_SYNC=0`。关闭后台后，缺少快照时不会自动恢复；它也不是应用只读开关。两个开关仅接受 `0` 或 `1`。直接调用 `scripts/start-production.mjs` 只启动 Web；通常应使用管理 Web 和两个后台进程的 `start-local.mjs` 入口。

## 直接生产入口补充（2026-11-26）

本次入口验证确认：直接 node scripts/start-production.mjs 先严格验证CLI，help不加载dotenv/数据库/dist；dotenv后单次解析并冻结库路径/角色，主机/端口顺序为CLI > PORT/HOSTNAME > resolver。默认/config库缺失或已有坏库在业务导入前停止；显式env的新隔离路径仍可创建。direct输出同一身份JSON；managed父子只去重日志、子进程仍探测坏库。内部 TRADEREVIEW_MANAGED_DATABASE 只是日志去重标记，不是认证/跳检查开关，不需要用户配置。

native和compose显式设置deployment，覆盖继承的错误角色；本次未修改数据库目标/挂载/部署版本。31项Vitest、15项Node及真实隔离HTTP/SQL/重启通过。Docker已启动但官方Node镜像拉取超时，容器仍未实测通过；Dockerfile Node22和原生Node26差距保留。实际部署、最新B同步和整分支发布门槛仍开放。
