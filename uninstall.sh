#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
export PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin"
exec node cli.js restore "$@"
