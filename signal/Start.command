#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
 echo "Установите Node.js LTS с https://nodejs.org/ и снова откройте Start.command"
 exit 1
fi
if ! node -e "require('ws');require('qrcode-terminal/vendor/QRCode')" 2>/dev/null; then
 npm ci --ignore-scripts --no-audit --no-fund || exit 1
fi
iface=$(/sbin/route -n get default 2>/dev/null | awk '/interface:/{print $2}')
if [ -n "$iface" ]; then export LAN_IP="$(/usr/sbin/ipconfig getifaddr "$iface" 2>/dev/null)"; fi
node server.cjs &
pid=$!
trap 'kill "$pid" 2>/dev/null' EXIT
for i in {1..30}; do
 sleep .2
 kill -0 "$pid" 2>/dev/null || exit 1
 if curl --noproxy '*' -fs http://127.0.0.1:2027/setup >/dev/null; then
  open http://127.0.0.1:2027/setup
  break
 fi
done
echo "Оставьте окно открытым. Для остановки нажмите Ctrl+C."
wait "$pid"
