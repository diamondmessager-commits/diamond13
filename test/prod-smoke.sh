#!/usr/bin/env bash
# Clean-room production simulation: fresh copy, Railway-style install/build with NODE_ENV=production, boot, probe.
set -u
SRC="$(cd "$(dirname "$0")/.." && pwd)"; W=/tmp/dm_clean
rm -rf $W && mkdir -p $W && (cd "$SRC" && tar --exclude=node_modules --exclude=dist --exclude=.git -cf - .) | tar -xf - -C $W && cd $W
export NODE_ENV=production
echo "== npm install (production) + build =="; npm install --no-audit --no-fund 2>&1 | tail -1; npm run build 2>&1 | grep -E "built in|error|Error" 
[ -f client/dist/index.html ] || { echo "BUILD FAILED"; exit 1; }
export PORT=5077 JWT_SECRET=prod-secret-prod-secret-prod-secret-123456 LOCAL_UPLOAD_DIR=/tmp/dm_prod_up CLIENT_ORIGINS=
FP=""; if [ -z "${MONGO_URI:-}" ]; then command -v "${FERRETDB_BIN:-ferretdb}" >/dev/null || { echo "No database: set MONGO_URI to a throw-away MongoDB/Atlas database, or install FerretDB (https://docs.ferretdb.io) and set FERRETDB_BIN."; exit 2; }
rm -rf /tmp/dm_ferret_p && mkdir -p /tmp/dm_ferret_p; "${FERRETDB_BIN:-ferretdb}" --handler=sqlite --sqlite-url=file:/tmp/dm_ferret_p/ --listen-addr=127.0.0.1:27017 --telemetry=disable --state-dir=/tmp >/dev/null 2>&1 & FP=$!; export MONGO_URI=mongodb://127.0.0.1:27017/dm_prod; sleep 2; fi
node server/index.js >/tmp/prod.log 2>&1 & S=$!
for i in $(seq 1 40); do curl -sf http://127.0.0.1:5077/health >/dev/null && break; sleep 0.5; done
B=http://127.0.0.1:5077; ok(){ [ "$2" = "$3" ] && echo "PASS  $1" || { echo "FAIL  $1 (got '$2', want '$3')"; FAIL=1; }; }; FAIL=0
ok "health 200 + db true" "$(curl -s $B/health | grep -o '"db":true')" '"db":true'
ok "SPA index served at /" "$(curl -s -o /dev/null -w '%{http_code}' $B/)" 200
ok "SPA fallback for client route" "$(curl -s -o /dev/null -w '%{http_code}' $B/some/client/route)" 200
ok "unknown /api route is JSON 404" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/nope)" 404
ok "missing /media file is 404 (not SPA html)" "$(curl -s -o /dev/null -w '%{http_code}' $B/media/none.png)" 404
H=$(curl -sI $B/)
ok "CSP header present" "$(echo "$H" | grep -ci '^content-security-policy:.*script-src .self.')" 1
ok "Permissions-Policy allows mic/camera/display-capture" "$(echo "$H" | grep -ci 'permissions-policy:.*display-capture=(self)')" 1
ok "nosniff header" "$(echo "$H" | grep -ci 'x-content-type-options: nosniff')" 1
ok "X-Powered-By not leaked" "$(echo "$H" | grep -ci 'x-powered-by')" 0
ok "API requires auth" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/servers)" 401
ok "service worker served" "$(curl -s -o /dev/null -w '%{http_code}' $B/service-worker.js)" 200
cat > /tmp/ws.js <<JS
const { io } = require('$SRC/node_modules/socket.io-client');
const t = (origin) => new Promise((res) => { const s = io('http://127.0.0.1:5077', { transports: ['websocket'], extraHeaders: origin ? { Origin: origin } : {}, reconnection: false, auth: { token: 'x' } }); s.on('connect_error', (e) => { res(e.message); s.close(); }); s.on('connect', () => { res('connected'); s.close(); }); });
(async () => { console.log('evil:', await t('https://evil.example')); console.log('same:', await t('http://127.0.0.1:5077')); })();
JS
node /tmp/ws.js 2>&1 | sed 's/^/  socket origin check -> /'
cat > /tmp/unconf.js <<'JS'
const B='http://127.0.0.1:5077'; const j=async(m,p,t,b)=>{const r=await fetch(B+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});return {s:r.status,b:await r.json().catch(()=>({}))}};
(async()=>{const u=await j('POST','/auth/signup',null,{username:'unconf'+Date.now().toString(36),email:'u'+Date.now()+'@x.dev',password:'secret123',color:'#7c5cff'});const t=u.b.token;
const srv=(await j('POST','/servers',t,{name:'Unconfigured'})).b; const d=(await j('GET','/servers/'+srv._id,t)).b; const vc=d.channels.find(c=>c.type==='voice');
const v=await j('POST','/channels/'+vc._id+'/voice/token',t,{socketId:'x'}); const cap=(await j('GET','/capabilities',t)).b; const push=await j('POST','/push/subscribe',t,{subscription:{endpoint:'https://x',keys:{p256dh:'a',auth:'b'}}});
const ice=(await j('GET','/rtc/config',t)).b;
console.log('voice token without LiveKit ->',v.s,v.b.code,'|',v.b.error);
console.log('capabilities ->',JSON.stringify(cap));
console.log('push subscribe without VAPID ->',push.s);
console.log('ICE servers without TURN ->',JSON.stringify(ice.iceServers.map(x=>x.urls)), 'turnConfigured:',ice.turnConfigured);
})();
JS
node /tmp/unconf.js 2>&1 | sed 's/^/  honest-degradation: /'
kill -TERM $S; wait $S; echo "graceful exit code: $?"; grep -c '"level"' /tmp/prod.log | sed 's/^/structured JSON log lines: /'
[ -n "$FP" ] && kill $FP 2>/dev/null; exit $FAIL
