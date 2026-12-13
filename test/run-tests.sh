#!/usr/bin/env bash
# Self-contained integration run: MongoDB-compatible DB -> server -> tests -> restart persistence check -> graceful shutdown.
# Uses FerretDB (MongoDB wire protocol) when no MONGO_URI is supplied. Point MONGO_URI at a real MongoDB/Atlas test DB to use that instead.
set -u
cd "$(dirname "$0")/.."
export NODE_ENV=development JWT_SECRET=test-secret-test-secret-test-secret-123 PORT=5055 LOCAL_UPLOAD_DIR=/tmp/dm_uploads MAX_IMAGE_MB=1
export GLOBAL_RATE_MAX=100000 JOB_INTERVAL_MS=800 CALL_RING_MS=1500 CALL_GRACE_MS=1200 VOICE_GRACE_MS=1000 VOICE_STALE_MS=5000
export LIVEKIT_URL=wss://lk.invalid.test LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=livekit-test-secret-livekit-test-secret
export TURN_URLS=turn:turn.invalid.test:3478 TURN_SECRET=turn-test-secret
FERRET_PID=""
if [ -z "${MONGO_URI:-}" ]; then
command -v "${FERRETDB_BIN:-ferretdb}" >/dev/null || { echo "No database: set MONGO_URI to a throw-away MongoDB/Atlas database, or install FerretDB (https://docs.ferretdb.io) and set FERRETDB_BIN."; exit 2; }
  rm -rf /tmp/dm_ferret && mkdir -p /tmp/dm_ferret
  "${FERRETDB_BIN:-ferretdb}" --handler=sqlite --sqlite-url=file:/tmp/dm_ferret/ --listen-addr=127.0.0.1:27017 --telemetry=disable --state-dir=/tmp >/tmp/ferret.log 2>&1 & FERRET_PID=$!
  export MONGO_URI=mongodb://127.0.0.1:27017/dm_test_$RANDOM
  sleep 2
fi
rm -rf /tmp/dm_uploads
wait_health() { for i in $(seq 1 40); do curl -sf http://127.0.0.1:$1/health >/dev/null && return 0; sleep 0.5; done; return 1; }
node server/index.js >/tmp/server1.log 2>&1 & SRV=$!
wait_health 5055 || { echo "SERVER FAILED TO START"; cat /tmp/server1.log; kill $FERRET_PID 2>/dev/null; exit 1; }
node --test --test-concurrency=1 --test-reporter=tap --test-timeout=120000 test/integration.test.js 2>&1 | tee /tmp/test-report.txt
RESULT=${PIPESTATUS[0]}
echo "---- graceful shutdown + persistence check ----"
kill -TERM $SRV; wait $SRV; echo "server exit code after SIGTERM: $?"
node server/index.js >/tmp/server2.log 2>&1 & SRV=$!
wait_health 5055 && echo "server restarted OK" && grep -h "schema" /tmp/server1.log /tmp/server2.log
node -e "
const m=require('mongoose');m.connect(process.env.MONGO_URI).then(async()=>{const M=require('./server/models');
console.log('persisted after restart -> users:',await M.User.countDocuments(),'rooms:',await M.Room.countDocuments(),'calls:',await M.CallHistory.countDocuments(),'notifications:',await M.Notification.countDocuments());process.exit(0)})"
kill -TERM $SRV; wait $SRV 2>/dev/null
[ -n "$FERRET_PID" ] && kill $FERRET_PID 2>/dev/null
exit $RESULT
