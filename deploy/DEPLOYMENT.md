# 本机发布指南

正式部署目录是 本机应用安装目录，入口为
`http://127.0.0.1:3022/`。仓库 `conf/runtime.json` 指定的部署版本数据库为
`conf/runtime.json` 中指定的部署版本数据库。
已安装的原生入口优先使用部署侧 `config/runtime.json`。两处可能不同，切换前还需核对进程实际打开的文件。
本机默认采用原生 Node 生产服务。发布命令统一选择已提交的 Git 快照，并保存提交号。
`package.json` 的版本号不能单独证明两份代码一致。

原生环境固定为 Node.js `26.0.0`、加载的 SQLite `3.53.0`，依据项目
`conf/native-environment.json` 和 `.node-version` 校验。安装、构建和启动使用同一 Node
执行文件及 lockfile 的 `npm ci`；版本不符时在发布产生副作用前退出。SQLite 引擎版本
与数据库迁移结构版本分别核对。

源码侧 `scripts/native-node.sh` 和部署侧 `ops/native-node.sh` 从各自的环境配置读取
绝对 Node 路径；配置文件或执行文件缺失会失败。校验在内存库中查询 `sqlite_version()`，
不将编译元数据当作实际引擎版本。本机使用独立的 Node/SQLite 副本，来源和复建步骤见
[固定原生环境](../conf/NATIVE-RUNTIME.md)。更新源码不会自动替换已安装的运维工具或重启服务。

## 发布命令

在任意 TradeReview Git 工作副本执行：

```bash
make deploy                              # 当前 worktree 已提交 HEAD；支持 detached HEAD
make deploy REF=master                   # 刷新并部署 origin/master
make deploy REF=codex/example             # 指定本地分支
make deploy REF=<commit-sha>              # 指定已存在的提交
make deploy REF=master DRY_RUN=1          # 预览来源和目标，不起停服务或修改部署目录
make deploy-status                       # 检查发布元数据、实际进程、HTTP 和一致性
make deploy-rollback                     # 恢复上一个成功发布版本
make deploy-down                         # 停止已确认属于此目标的服务
make deploy-test                         # 发布工具的隔离自动化测试
```

`REF=current` 是默认值，表示执行命令所在工作副本的 HEAD。
当前源码有未提交改动时发布拒绝执行，先提交需要发布的修改再执行；未跟踪的应用源码
同样不能静默遗漏，构建产物、依赖、任务记录和业务数据不作为发布来源。
显式分支或提交部署其已提交快照，不受另一个工作副本的未提交改动影响。
`REF=master` 始终获取最新 `origin/master`，获取失败即失败，不回退到旧本地 master。
发布不切换开发分支，不快进或合并本地 master，也不执行 Git push。

`deploy-code` 是原生 `deploy` 的兼容别名。参数使用 Make 变量形式，例如
`REF=master`，不是 `make deploy master`。部署前本机需要固定版本 Node.js、npm、Git、tar、lsof
和 ps；依赖安装需要能访问 npm registry。

## 配置与目录

```text
TradingReview/
├── app/
│   ├── releases/<release-id>/   # 不可变源码快照、独立 node_modules、dist、release.json
│   └── current -> releases/<active-release>
├── config/runtime.json         # 已存在配置优先，发布保留
├── data/backups/               # 独立持久目录
├── logs/                       # 构建/服务日志
├── ops/                        # 发布工具与 start-native.command
├── Makefile
└── DEPLOYMENT.md
```

`DEPLOY_ROOT=/absolute/path` 可选择另一个部署目标，`DEPLOY_SOURCE=/absolute/git/worktree`
可选择源码仓库。目标根不能是源码仓库或普通子目录；配置、release、操作目录中的危险
符号链接会被拒绝。配置的数据库必须已经存在，不会创建空白业务库。初次部署可以读取项目
`conf/runtime.json` 作为路径模板。仓库模板不含写入许可，单靠模板会被拒绝。
在获准的维护窗口内预先准备私有的 `config/runtime.json`。发布不会覆盖已有配置。

发布使用目标 runtime 配置。调用 shell 设置了 `TRADEREVIEW_DB_PATH` 或
`TRADEREVIEW_RUNTIME_CONFIG` 时，发布、回滚和停止命令会拒绝执行；请先清除它们。配置监听地址
限回环地址；端口被无关进程占用时失败，不停止该进程、不自动更换正式端口。

部署目标的 `make deploy-status`、`make deploy-rollback`、`make deploy-down` 可直接执行。
在目标侧再次发布，需要显式指定 Git 工作副本，因为 release 是不含 `.git` 的快照：

```bash
make -C $HOME/projects/交易空间/TradingReview deploy \
  DEPLOY_SOURCE=/absolute/path/to/TradeReview REF=master
```

## 原生发布的数据库写入许可

升级前按[数据库政策](../conf/DATABASE-POLICY.md)备份、演练和核对业务数据。若部署目录内没有源码文档，
请在对应的源码提交查阅 `conf/DATABASE-POLICY.md`。先停写并隔离旧程序、后台和容器，确认迁移及恢复方案，
再为实际目标核准可写版本。不得直接复制测试库，不得从现有目录名或一次成功启动推断兼容性。

在部署侧配置中保留 `databasePath`、`hostname`、`port`，添加 `role` 值 `deployment`。
`databaseWriter` 对象须正好包含以下四个字段。真实许可留在部署侧，不写入仓库模板。

|字段|取值和复核方法|
|---|---|
|`device`、`inode`|对核准的绝对物理路径调用 Node `lstatSync(path, { bigint: true })`，取 `dev` 和 `ino` 的十进制字符串。恢复备份或替换文件后重新核准。|
|`commits`|逐一验证过能安全写入目标库的 Git 提交数组，非空、去重，每项为 40 位小写十六进制。回退版本也要单独验证。|
|`migrationsSha256`|按 `version` 升序取 `schema_migrations` 的全部 `[version, checksum]`。版本从 1 连续递增，校验和为 64 位小写十六进制。对整个二维数组的 `JSON.stringify` 结果按 UTF-8 计算 SHA-256，取小写十六进制。与已核准的迁移序列比对。|

候选的 `release.json` 必须为 `schema=1`、`accepted=false` 且提交与本次选择一致。
已发布版本需有 `accepted=true`。两者都必须在许可内。主库、已存在的侧文件和版本记录拒绝文件别名。
非空回滚日志或有内容的 WAL 缺少有效 SHM 时停止。检查迁移记录使用只读连接，有 WAL 时由 SQLite 协调共享内存。
启动前还要检查端口和本机可见的主库、WAL、SHM、回滚日志占用。配置中途变化会中止启动或验收。

以上检查只覆盖新版受管入口。许可依赖可信配置与版本目录，不能防止同一系统用户直接运行旧程序、改写许可或并发替换文件。

### 一次性升级并停用旧版

适用于允许维护停机、确认旧版退役且能控制所有写入方的安装。以下是人工操作顺序，发布命令不会自动清理旧入口、备份或迁移数据库。
先用最终代码、控制工具及近期备份在隔离目录验证全过程。确认无法停用的写入方仍有访问权时，保持停写，先解决访问隔离。

1. 核对安装端实际生效的外部配置、当前版本、进程和文件。暂停新请求、计划任务、容器重启及故障自启，撤下所有旧快捷方式。等在途操作结束，再停止旧服务、导入任务和后台进程。复查进程、端口以及主库、WAL、SHM 和回滚日志的持有者。归属不明或仍有人持库时停止升级。
2. 对旧入口实际使用的库和目标部署库分别做包含已提交 WAL 的一致性备份。核对完整性、外键、迁移记录和业务明细。两库有独有数据或同键差异时先保留两边并复核来源。将原配置、版本、依赖、控制工具、启动项和链接与备份成套离线保管，撤出可启动目录。
3. 仅在目标部署库执行已演练的增量迁移。核对每一步的实际落库版本、已有业务行和重入结果。使用独立的新安装目录或已移走旧版的空目录，先核准外部配置和新版写入许可。首次发布不挂接旧版作为可回退版本，不把旧提交加入许可。
4. 在维护窗口内通过新控制器启动。核对网页和后台进程实际打开的文件、版本及角色，再复核成交、导入、业务汇总、派生索引和重启后的读数。隔离演练中验证样例写入及异常退出恢复。现场不得写入测试样例。通过后只恢复新版入口和必要的自动任务，确认旧版仍已停用。

**失败时先保持停写。** 迁移中断可能已提交前几步。确认没有新增业务写入时，隔离失败库及其侧文件，用配套备份恢复原库、配置和程序，重新核准文件身份并核对业务数据。若已有新写入或无法排除，保留最新一致性备份与现场，先在副本验证向前修复。禁止用旧库覆盖新写入，禁止用旧程序打开升级后的库。

## 发布事务与版本核对

每个新 release 来自准确的 Git 提交，排除依赖、构建产物、业务库、任务目录和私密配置。
发布先独立执行 `npm ci`、`npm run build`，此时旧服务继续运行。构建成功后，工具重新
核对正式端口上的进程归属，停止旧服务并在同一端口启动新 release；该阶段有短暂停机。
控制器核对生产网页进程、启动父进程、物理工作目录及网页进程持有的目标库文件。
若网页进程没有保持该连接，控制器无法确认归属。首页和 `/api/storage/status` 探测可能初始化数据库，
须先完成身份核查。通过健康检查后才原子切换 `app/current`。日志位于目标 `logs/`。

`release.json` 记录完整 Git 提交号、来源 ref/分支、应用版本、构建时间及前一成功 release。
`make deploy-status` 将指针/版本记录与真实运行目录、PID 和健康状态对照。
新发布记录还包含实际 Node/SQLite 引擎版本和 Node 执行文件路径；历史记录缺少这些字段时显示未知，不补造历史运行信息。
缺少元数据的历史 release 显示版本未知，不能只从目录名字猜测完整提交号。
构建失败保持旧服务。停机后的健康检查失败以及切换链接后的收尾失败，均先停止能确认归属的候选进程。
只在原来有服务、已确认停止且前版仍有写入许可时自动重启前版。原来空闲则保持空闲。
无法核实前版时撤下确认仍指向该前版的 `app/current`，保留版本目录和数据。
进程归属不明或停止失败时不启动替代进程，需人工核对残留进程和链接。
恢复失败时同时报告发布错误与恢复错误。发布锁覆盖构建、切换、控制文件更新和恢复，
活动部署不能并发执行。保留策略沿用现有 `RELEASES_TO_KEEP`（默认 5，至少 2），
始终保留当前和直接前一 release，只清理名称与路径经过核对的托管目录。

`deploy-rollback` 在停机前要求当前和前一版本均已验收并具备写入许可，失败时遵循上述恢复条件。
代码回退不恢复数据库内容。只有已验证能写入当前数据库的版本才可作为回退目标。一次性升级中退役的版本仅用于配套恢复。
发布不覆盖数据库、已有 runtime 配置、备份或历史日志，也不共享旧 release 的依赖目录。

## 桌面启动与隔离验收

标准 worktree 调试执行 `make dev` 或 `npm run dev`，固定使用 `127.0.0.1:3333` 和
`.data/tradereview-test.sqlite`。仅缺失时从部署版本初始化，重启保留已有测试修改。
显式执行 `npm run dev -- --refresh-test-database` 先在 `.data/debug-backups` 制作可恢复备份。
端口、测试库占用或备份失败时直接退出，不自动换端口或连接部署库。
自动化测试自建隔离库、使用独立端口时调用底层 `scripts/start-local.mjs`，见源码
[运行配置](../conf/README.md)。

桌面 `tradeReview.command` 使用统一目录的 `ops/start-native.command`。需要分别核对已安装工具和每个桌面副本。
旧副本可能绕过检查。新版桌面入口通过受管状态检查确认已运行的服务，直接启动也先核对实际目录与写入许可。
若正式服务已健康运行，双击只打开页面。若服务未运行，启动器在 Terminal 前台启动它；
这种手工启动的服务关闭窗口时停止。`make deploy` 启动的后台服务不依赖该窗口，使用
`make deploy-down` 停止。更新桌面副本：

```bash
install -m 755 deploy/ops/tradeReview.command "$HOME/Desktop/tradeReview.command"
```

发布验收使用唯一临时部署目录、独立 runtime 配置、独立数据库和空闲端口。应用测试
必须显式设置 `TRADEREVIEW_DB_PATH`；需要真实样本时通过 SQLite backup API 制作一致性
备份，不能直接复制活跃 `.sqlite` 文件而遗漏 WAL。发布工具的测试只清理自己创建的资源。

原生数据库备份应使用 SQLite backup API 或 SQLite CLI 的 `.backup`，备份后执行
`PRAGMA quick_check`。数据恢复前需要停止所有使用该数据库的进程。Docker 的备份/恢复
脚本依赖容器生命周期，不能用来恢复正在由原生 Node 使用的正式数据库。

## 显式 Docker 运维

原 Docker 实现继续保留，源工作副本通过 `make deploy-docker` 和
`make deploy-docker-*` 使用。仅未带原生配置、CLI 或启动器的旧 Docker 目标自动使用
Docker 后端；原生目标缺少控制文件时会失败。原生目标的无后端备份、恢复、配置命令会明确拒绝，避免误用。
新版工具发现原生运行配置、原生发布模块、Node 启动脚本或原生入口时，拒绝 Docker 发布、回退和恢复。
单独运行旧脚本、直接调用 Compose 或容器自动重启仍可能绕过检查。核对实际挂载和重启策略，
禁止多个版本同时写同一库。以下规则仅适用于独立 Docker 目标。

# Docker Compose 后端

默认部署根目录是 本机应用安装目录；可在源代码工作副本中通过
`DEPLOY_ROOT=/绝对路径` 覆盖。目标目录不能是源仓库或其普通子目录。完整部署完成后，
目标根目录也包含独立的 `Makefile` 和 `ops/deploy.sh`，因此状态、备份、恢复、回滚、
停止以及基于当前 release 的再次部署可以直接在目标根目录执行。

### 目标目录

```text
$HOME/projects/交易空间/TradingReview/
├── app/
│   ├── releases/<release-id>/
│   └── current -> releases/<active-release>
├── config/
│   ├── .env
│   └── .env.example
├── data/
│   ├── backups/
├── logs/
├── ops/
│   ├── deploy.sh
│   ├── deploy.mjs
│   ├── backup-db.sh
│   ├── restore-db.sh
│   ├── healthcheck.sh
│   ├── status.sh
│   └── run-command.mjs
├── compose.yaml
├── Makefile
└── DEPLOYMENT.md
```

### 首次部署与重复部署

在源代码工作副本执行：

```bash
make deploy-docker
make deploy-docker-status
```

第一次 `make deploy-docker` 会自动创建完整目录、`config/.env.example`、权限为 `0600`
的 `config/.env`、SQLite/备份/日志目录以及初始 SQLite 文件，然后才调用 Compose。
若部署前需要修改端口等配置，可先执行：

```bash
make deploy-docker-config
$EDITOR $HOME/projects/交易空间/TradingReview/config/.env
make deploy-docker
```

`deploy-config` 和重复的完整部署都不会覆盖已有 `config/.env`。完整部署也不会覆盖
外置 `SQLITE_HOST_DIR` 中的 SQLite、备份或日志。未配置 `SQLITE_HOST_DIR` 的旧部署继续使用
`./data/sqlite`。默认只监听 `127.0.0.1:3022`；公网域名、HTTPS、反向代理及
`APP_BIND=0.0.0.0` 均需明确配置。

Docker runtime 镜像默认使用 `mirrors.aliyun.com` 安装 SQLite CLI，以适配当前网络对
`deb.debian.org` 的访问限制；可在目标 `config/.env` 中将 `DEBIAN_MIRROR` 改为可访问的
Debian 镜像主机名后重新部署。镜像地址只接受主机名，不接受路径、协议或命令字符。

直接使用 Compose 首次部署时，只在确认外置卷挂载正确且从未有业务数据后执行以下命令。
该命令要求目标角色为 `deployment` 并拒绝覆盖已有文件。在包含 compose.yaml 的发布根目录执行，使用与正式启动相同的环境文件。

```bash
docker compose --env-file config/.env run --rm app node scripts/start-local.mjs --init-deployment-database
```

该命令以原子方式创建 SQLite 文件。随后用 `docker compose --env-file config/.env up -d` 启动并执行迁移。
如果部署库路径已配置但文件意外丢失，普通启动不会静默创建空库，而会直接失败，必须先
检查挂载并恢复已有数据库。不可用初始化命令替代恢复。生产镜像中的 `procps` 提供进程组回收所需的
`/bin/ps`；在精简 Linux 环境没有该命令时，启动器也会读取 `/proc`。

### 日常操作

可从源工作副本运行下列命令；完整部署后，也可在目标根目录运行相同目标：

```bash
make deploy-docker-code
make deploy-docker-status
make deploy-docker-backup
make deploy-docker-restore BACKUP=/absolute/path/to/backup.sqlite
make deploy-docker-rollback
make deploy-docker-down
make deploy-docker
```

目标根目录的 `deploy`/`deploy-code` 以 `app/current` 为源创建一个新 release；
源工作副本中的命令以当前工作副本为源。所有脚本路径和自定义部署根目录都会按独立参数
引用，不依赖调用者的当前相对路径。

### 发布、失败恢复与保留

每次发布先创建 `app/releases/<release-id>`，再构建、启动并等待服务健康；成功后才
原子替换 `app/current`。完整部署的 Compose、Makefile、文档、配置示例和 `ops/`
控制面会先保存恢复快照。构建、启动、健康检查、指针发布或保留清理失败时，工具会恢复
旧控制面，重新构建并启动原 active release，并再次执行健康检查。恢复本身失败不会被
隐藏；错误会同时报告原失败与恢复失败。

失败输出包含经过配置值脱敏的 Compose 日志、active release 和可执行的回滚命令。
Compose 子命令、运维子进程、服务健康轮询和 HTTP 请求都有有限超时。

`RELEASES_TO_KEEP` 默认是 5，且必须至少为 2。每次成功发布后只删除经过名称、类型和
路径验证的非 active release；符号链接、未知目录和 active/直接前一 release 不会被清理。
部署锁保存 PID、主机、时间和随机所有权令牌；同机 owner 进程已经退出的锁可安全回收，
活动锁、无效锁和尚未达到跨主机超时的锁不会被抢占。

### 配置和凭据边界

源同步与 Docker 构建上下文会排除 `.env`/`.env.*`（保留示例）、`.npmrc`、
常见私钥/证书密钥容器以及根运行时数据目录。完整部署只发布明确允许的控制面文件，不会
复制本地 `deploy/config/.env`。不要在代码目录、release 或镜像中保存真实凭据。

`make deploy-docker-code` 只创建应用 release 和执行健康门禁，不写入或删除
`config/.env`、`data/sqlite/`、`data/backups/` 或 `logs/`。
所有 release 都复用同一个 `SQLITE_HOST_DIR` 目录；发布应用代码不会创建另一套业务数据库。

### SQLite 备份与恢复

`make deploy-docker-backup` 使用 SQLite 原生在线备份写入 `0600` 临时文件，执行
`PRAGMA quick_check`，计算 SHA-256，并在通过完整性检查后生成同名的
`.metadata.json`（schema 版本、浏览器数据迁移版本/状态和各业务表记录数），再以原子重命名
发布元数据、校验文件和备份。默认保留天数
从目标 `config/.env` 的 `BACKUP_RETENTION_DAYS` 读取；也可直接运行
`ops/backup-db.sh --retention-days N` 覆盖。清理只处理格式正确、非符号链接的备份及其
checksum/metadata sidecar。
一次性 SQLite 容器使用当前运维用户的 UID/GID，避免在主机备份目录中留下不可管理的
root 所有文件。

`deploy-restore` 只接受绝对路径的普通非符号链接文件；存在 `.sha256` 时必须先通过
校验。工具先创建当前数据库的一致性备份，在同目录临时数据库中恢复并检查完整性，然后
停止应用并原子交换数据库。启动或健康检查失败会换回原数据库、重新启动原应用并再次
检查健康；恢复失败和恢复过程的错误都会保留并报告。恢复前必须停止所有使用该 SQLite
文件、WAL 或 SHM 的数据库消费者；脚本会在停止 Compose 应用后检查仍打开的文件，无法
检查或仍有消费者时拒绝交换并保持原库不变。

### 数据边界

SQLite 通过 `${SQLITE_HOST_DIR:-./data/sqlite}:/var/lib/tradereview` 与镜像层隔离，是交易、导入历史、复盘、
行情、设置等业务数据的唯一持久化来源。升级后的浏览器会将旧
`localStorage`/`IndexedDB` 数据一次性迁移到 SQLite；旧浏览器数据仅保留为短期只读回滚副本，
正常运行不再读取或写入它。`make deploy-docker-status` 会显示 active release、监听地址、数据库大小、
schema/data migration 状态、各业务表记录数以及最新备份的校验状态。

Docker Compose 必须已安装并可用。部署前可用
`docker compose --env-file deploy/config/.env.example -f deploy/compose.yaml config --no-env-resolution`
验证模板；生产操作使用目标根目录的 `compose.yaml` 和 `config/.env`。
