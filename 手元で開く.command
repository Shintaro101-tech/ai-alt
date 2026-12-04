#!/bin/bash
# このフォルダの AI-ALT を、このMacの Chrome で開きます（http://localhost:8765）。
# 閉じるときは、このウィンドウを閉じてください。
cd "$(dirname "$0")"
if ! lsof -iTCP:8765 -sTCP:LISTEN >/dev/null 2>&1; then
  python3 -m http.server 8765 >/dev/null 2>&1 &
  sleep 1
fi
open -a "Google Chrome" "http://localhost:8765" 2>/dev/null || open "http://localhost:8765"
echo "AI-ALT を開きました（http://localhost:8765）。使い終わったら、このウィンドウを閉じてください。"
wait
