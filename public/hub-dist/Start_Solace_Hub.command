#!/bin/bash
cd "$(dirname "$0")"

echo "============================================================"
echo "  SOLACE SLEEP - Mac Bedroom Hub Launcher"
echo "============================================================"

if [ ! -d ".venv" ]; then
  echo "First-time setup: installing lightweight Solace Hub packages..."
  python3 -m venv .venv
fi

source .venv/bin/activate
python3 -c "import aiohttp, bleak, broadlink, kasa" >/dev/null 2>&1 || {
  echo "Updating Solace Hub packages..."
  pip install --upgrade pip >/dev/null 2>&1
  pip install -r requirements.txt
}

# Stop any older Solace Hub process already listening on 8765
OLD_PID=$(lsof -ti tcp:8765 2>/dev/null)
if [ -n "$OLD_PID" ]; then
  kill "$OLD_PID" 2>/dev/null
  sleep 0.5
fi

if [ ! -f "hub_config.json" ]; then
  cat > hub_config.json <<EOF
{
  "port": 8765,
  "cloud_url": "https://solace-sleep.bacchus1.workers.dev",
  "hub_token": ""
}
EOF
fi

APP_URL="https://solace-sleep.bacchus1.workers.dev"
CFG_URL=$(python3 -c 'import json; print(json.load(open("hub_config.json")).get("cloud_url",""))' 2>/dev/null)
if [ -n "$CFG_URL" ]; then
  APP_URL="$CFG_URL"
fi

echo "Opening Solace at $APP_URL (auto-pairs automatically once signed in)..."
(sleep 2 && open "$APP_URL") &
python3 solace_hub.py
