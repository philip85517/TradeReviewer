#!/bin/zsh
set -eu

app_root='/Users/zhoulin/projects/交易空间/TradingReview'
start_script="$app_root/ops/start-native.command"
release_link="$app_root/app/current"
url='http://127.0.0.1:3022/'
port=3022
startup_timeout=60

fail() {
  print -u2 -- "TradeReview 启动失败：$1"
}

for utility in lsof open; do
  if ! command -v "$utility" >/dev/null 2>&1; then
    fail "找不到系统命令 $utility。"
    exit 1
  fi
done

# The HTTP status route opens SQLite. Never probe a listener on port alone.
if [[ ! -x "$app_root/ops/native-node.sh" || ! -f "$app_root/ops/deploy-writer.mjs" ]]; then
  fail "缺少数据库写入保护工具。请先核对已安装的版本。"
  exit 1
fi

guarded_health() {
  "$app_root/ops/native-node.sh" --input-type=module -e '
    import { pathToFileURL } from "node:url";
    const targetDir = process.argv[1];
    const { nativeStatus, verifyNativeShortcut } = await import(pathToFileURL(targetDir + "/ops/deploy-native.mjs"));
    if (typeof verifyNativeShortcut !== "function") process.exit(1);
    const status = await nativeStatus({ targetDir });
    if (!status.consistent || status.port !== Number(process.argv[2])) process.exit(1);
  ' "$app_root" "$port"
}

if [[ ! -x "$start_script" ]]; then
  fail "正式启动脚本不存在或不可执行：$start_script"
  exit 1
fi

if [[ ! -d "$release_link" ]]; then
  fail "正式应用目录不存在：$release_link"
  exit 1
fi

if listener_pids="$(lsof -nP -t -iTCP:$port -sTCP:LISTEN 2>&1)"; then
  :
elif [[ -n "$listener_pids" ]]; then
  fail "无法检查端口 $port：$listener_pids"
  exit 1
fi

if [[ -n "$listener_pids" ]]; then
  if guarded_health; then
    print -- "TradeReview 已在运行，正在打开 $url"
    open "$url"
    exit 0
  fi

  fail "端口 $port 已被占用，但无法确认它属于正式 TradeReview 服务。未停止该进程。"
  exit 1
fi

print -- "正在启动 TradeReview，服务就绪后会自动打开 $url"
(
  attempt=0
  while (( attempt < startup_timeout )); do
    if guarded_health; then
      if open "$url"; then
        print -- "TradeReview 已就绪：$url"
      else
        fail "服务已就绪，但无法自动打开浏览器。请手动访问 $url"
      fi
      exit 0
    fi
    (( attempt += 1 ))
    sleep 1
  done

  fail "等待 ${startup_timeout} 秒后仍未通过健康检查。请查看正式部署日志。"
) &
readiness_pid=$!

if "$start_script"; then
  startup_status=0
else
  startup_status=$?
fi

kill "$readiness_pid" 2>/dev/null || true
wait "$readiness_pid" 2>/dev/null || true

if (( startup_status != 0 )); then
  fail "正式服务进程已退出（状态码 $startup_status）。"
fi

exit "$startup_status"
