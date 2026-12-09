#!/bin/bash
cd "$(dirname "$0")"

echo "============================================================"
echo "  SOLACE SLEEP — Mac Bedroom Hub Launcher"
echo "============================================================"

if [ ! -d ".venv" ]; then
  echo "First-time setup — installing lightweight Solace Hub packages..."
  python3 -m venv .venv
  source .venv/bin/activate
  pip install --upgrade pip >/dev/null 2>&1
  pip install -r requirements.txt
else
  source .venv/bin/activate
fi

if [ ! -f "hub_config.json" ]; then
  echo ""
  echo "Optional Cloud Sync (lets iPhone / Android / Surface Pro stay synced):"
  read -r -p "Paste your Solace website URL (or press Enter to skip): " CLOUD_URL
  if [ -n "$CLOUD_URL" ]; then
    read -r -p "Paste your Bedroom Hub Pairing Key (solace_hub_...): " HUB_TOKEN
    cat > hub_config.json <<EOF
{
  "port": 8765,
  "cloud_url": "$CLOUD_URL",
  "hub_token": "$HUB_TOKEN"
}
EOF
    echo "Saved Cloud Sync settings!"
  fi
fi

APP_URL="https://solace-sleep.bacchus1.workers.dev"
if [ -f "hub_config.json" ]; then
  CFG_URL=$(python3 -c 'import json; print(json.load(open("hub_config.json")).get("cloud_url",""))' 2>/dev/null)
  if [ -n "$CFG_URL" ]; then
    APP_URL="$CFG_URL"
  fi
fi

echo "Opening Solace at $APP_URL ..."
(sleep 2 && open "$APP_URL") &
python3 solace_hub.py
