const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

(async () => {
  const routes = {};
  const event = (name) => ({ addListener(fn) { routes[name] = fn; } });
  const storage = {};
  const injected = [];
  let blocked = false;
  const chrome = {
    action: { onClicked: event('click'), setBadgeText() {}, setTitle() {} },
    tabs: { onUpdated: event('update'), onRemoved: event('remove') },
    runtime: { onMessage: event('message') },
    scripting: { async executeScript(request) {
      if (blocked) throw Error('Permission revoked');
      injected.push(JSON.parse(JSON.stringify(request)));
    } },
    storage: { session: { async get(key) { return { [key]: storage[key] }; },
      async set(data) { Object.assign(storage, data); }, async remove(key) { delete storage[key]; } } },
  };
  const worker = readFileSync(resolve(__dirname, '../background.js'), 'utf8');
  runInNewContext(worker, { chrome });
  await routes.update(5, { status: 'complete' });
  assert.equal(injected.length, 0);
  await routes.click({ id: 5 });
  assert.deepEqual(injected[0], { target: { tabId: 5 }, files: ['choices.js', 'matching.js', 'content.js', 'panel.js'] });
  runInNewContext(worker, { chrome }); // worker restart, session state survives
  await routes.update(5, { status: 'loading' });
  await routes.update(7, { status: 'complete' });
  await routes.update(5, { status: 'complete' });
  assert.equal(injected.length, 2);
  routes.message({ action: 'local-field-filler-close' }, { tab: { id: 5 }, frameId: 0 });
  await routes.update(5, { status: 'complete' });
  assert.equal(injected.length, 2);
  await routes.click({ id: 5 });
  blocked = true;
  await routes.update(5, { status: 'complete' });
  assert.equal(storage['panel:5'], undefined);
  blocked = false;
  await routes.click({ id: 5 });
  routes.remove(5);
  assert.equal(storage['panel:5'], undefined);
  console.log('Service worker lifecycle checks passed (mock Chrome APIs)');
})().catch((error) => { console.error(error); process.exitCode = 1; });
