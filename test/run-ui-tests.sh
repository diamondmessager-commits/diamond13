#!/usr/bin/env bash
# UI test: React app rendered in jsdom against the live backend (needs the same env as run-tests.sh).
set -u
cd "$(dirname "$0")/.."
export NODE_ENV=development JWT_SECRET=test-secret-test-secret-test-secret-123 PORT=5055 LOCAL_UPLOAD_DIR=/tmp/dm_uploads_ui GLOBAL_RATE_MAX=100000
export LIVEKIT_URL=wss://lk.invalid.test LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=livekit-test-secret-livekit-test-secret
FERRET_PID=""
if [ -z "${MONGO_URI:-}" ]; then
command -v "${FERRETDB_BIN:-ferretdb}" >/dev/null || { echo "No database: set MONGO_URI to a throw-away MongoDB/Atlas database, or install FerretDB (https://docs.ferretdb.io) and set FERRETDB_BIN."; exit 2; }
  rm -rf /tmp/dm_ferret_ui && mkdir -p /tmp/dm_ferret_ui
  "${FERRETDB_BIN:-ferretdb}" --handler=sqlite --sqlite-url=file:/tmp/dm_ferret_ui/ --listen-addr=127.0.0.1:27017 --telemetry=disable --state-dir=/tmp >/tmp/ferret_ui.log 2>&1 & FERRET_PID=$!
  export MONGO_URI=mongodb://127.0.0.1:27017/dm_ui_$RANDOM; sleep 2
fi
node server/index.js >/tmp/server_ui.log 2>&1 & SRV=$!
for i in $(seq 1 40); do curl -sf http://127.0.0.1:5055/health >/dev/null && break; sleep 0.5; done
(cd client && npx vitest run 2>&1 | tail -60); R=${PIPESTATUS[0]}
kill -TERM $SRV 2>/dev/null; wait $SRV 2>/dev/null; [ -n "$FERRET_PID" ] && kill $FERRET_PID 2>/dev/null; exit $R
