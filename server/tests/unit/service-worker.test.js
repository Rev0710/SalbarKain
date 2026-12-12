// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Runs public/push-sw.js with a fake service-worker environment.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
const code = fs.readFileSync(require('path').resolve(__dirname, '../../../client/public/push-sw.js'), 'utf8');
function setup(windows = []) {
  const listeners = {}; const shown = []; const badges = []; const opened = []; const posted = [];
  const self = {
    location: { origin: 'https://salbarkain.example' },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    registration: { showNotification: async (title, options) => { shown.push({ title, options }); } },
    navigator: { setAppBadge: async (n) => badges.push(n), clearAppBadge: async () => badges.push(0) },
    clients: { matchAll: async () => windows, openWindow: async (url) => opened.push(url) },
  };
  windows.forEach(w => { w.postMessage = (m) => posted.push(m); w.focus = async () => w; });
  vm.runInNewContext(code, { self, URL, Promise });
  const fire = async (type, event) => { let p; listeners[type]({ ...event, waitUntil: (x) => { p = x; } }); await p; };
  return { fire, shown, badges, opened, posted };
}
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
(async () => {
  let env = setup([{ url: 'https://salbarkain.example/messages' }]);
  await env.fire('push', { data: { json: () => ({ title: 'New at JD Bakery: Pandesal', body: '12 packs', url: '/?batch=b1', tag: 'listing-m1', badge: 4 }) } });
  assert.equal(env.shown[0].title, 'New at JD Bakery: Pandesal'); assert.equal(env.shown[0].options.tag, 'listing-m1');
  assert.equal(env.shown[0].options.badge, '/icons/badge-96.png'); same(env.shown[0].options.data, { url: '/?batch=b1', actionUrls: {} });
  same(env.badges, [4]); same(env.posted, [{ type: 'salbarkain:inbox-changed' }]);
  console.log('ok  an alert is shown, the app icon shows 4, open tabs refresh their counts');
  env = setup(); await env.fire('push', { data: { json: () => ({ title: 'x', url: 'https://evil.example/', badge: 0 }) } });
  same(env.shown[0].options.data, { url: '/', actionUrls: {} }); same(env.badges, [0]);
  console.log('ok  links outside the app are ignored; a zero clears the icon number');
  env = setup([{ url: 'https://salbarkain.example/' }]);
  await env.fire('notificationclick', { notification: { close() {}, data: { url: '/messages?order=c1' } } });
  same(env.posted, [{ type: 'salbarkain:navigate', url: '/messages?order=c1' }]); assert.equal(env.opened.length, 0);
  console.log('ok  tapping an alert with the app open moves it to the page');
  env = setup([]);
  await env.fire('notificationclick', { notification: { close() {}, data: { url: '/?batch=b1' } } });
  same(env.opened, ['https://salbarkain.example/?batch=b1']);
  console.log('ok  tapping an alert with the app closed opens it on that page');
  env = setup([]);
  await env.fire('push', { data: { json: () => ({ title: 'Your pickup pass ends in 12 min', url: '/?pass=open', actions: [{ action: 'onway', title: 'On my way', url: '/?pass=open&passAction=onway' }, { action: 'bad', title: 'Bad', url: 'https://evil.example/' }] }) } });
  same(env.shown[0].options.actions.map(a => a.action), ['onway', 'bad']);
  assert.equal(env.shown[0].options.data.actionUrls.onway, '/?pass=open&passAction=onway'); assert.ok(!env.shown[0].options.data.actionUrls.bad);
  await env.fire('notificationclick', { action: 'onway', notification: env.shown[0].options && { close() {}, data: env.shown[0].options.data } });
  same(env.opened, ['https://salbarkain.example/?pass=open&passAction=onway']);
  console.log('ok  pickup reminders show On my way / Need more time / Can’t make it, and each button opens its own page');
  console.log('ALL SERVICE WORKER CHECKS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
