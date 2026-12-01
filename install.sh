#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

# Finder and LaunchServices often start with a minimal PATH.
export PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null 2>&1; then
  echo "需要 Node.js 22.4 或更新版本。请从 https://nodejs.org/ 安装后重试。" >&2
  exit 1
fi
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 4)) { console.error("需要 Node.js 22.4 或更新版本。"); process.exit(1); }'

command=install
if [ "$(uname -s)" = "Darwin" ]; then
  command=watch
  for argument in "$@"; do
    if [ "$argument" = "--force-mac-asar" ]; then
      command=install
    fi
  done
  if [ "$command" = "watch" ]; then
    echo "macOS 使用 watch 模式启动看板。请保持此终端窗口打开。"
    echo "若 Antigravity 已运行且未开启调试端口，请先保存任务并正常退出，再运行此入口。"
  fi
fi
exec node cli.js "$command" "$@"
