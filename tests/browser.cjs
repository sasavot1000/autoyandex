// Run with NODE_PATH pointing to puppeteer-core and CHROME_BIN to a Chromium binary.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require('puppeteer-core');

(async () => {
  const root = resolve(__dirname, '..');
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN,
    headless: process.env.CHROME_HEADLESS_SHELL ? 'shell' : true });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(resolve(root, 'test-page.html')).href);
    const dom = page.mainFrame().isolatedRealm();
    const script = readFileSync(resolve(root, 'content.js'), 'utf8');
    await dom.evaluate(script);
    const questions = [
      ['Сколько будет 5 умножить на 5?', '25'], ['Столица Франции?', 'Париж'],
      ['Назовите любое время года.', 'Весна'],
      ['Сколько участников покажет система после выполнения алгоритма? Введи число.', '21'],
      ['Какой город ищем?', 'Москва'], ['Как зовут героя?', 'Анна'],
      ['Как заполнить пару?', 'нет'], ['Дублированный вопрос?', 'нет'],
      ['Какой ответ появился позже?', 'да'], ['Несуществующий вопрос?', 'нет'],
      ['defaultType', 'нет'],
    ].map(([question, answer]) => ({ question, answer }));
    // Test a machine-only identifier separately so it cannot compete with a label.
    const answers = questions.slice(0, -1);
    const scan = (data, token) => dom.evaluate((answers, id) => localFieldFiller.scan(answers, id, true), data, token);
    const fill = (token) => dom.evaluate((id) => localFieldFiller.fill(id), token);
    const values = () => page.evaluate(() => ['math', 'capital', 'season', 'tournament', 'lookup', 'defaultType', 'left', 'right', 'unlabeled']
      .map((id) => document.getElementById(id).value));
    const result = await scan(answers, 'first');
    assert.equal(result.ready, 6, JSON.stringify(result.rows));
    assert.equal(result.ambiguous, 2);
    assert.equal(result.diagnostics.details.filter(({ shown }) => !shown).length, 1);
    assert.equal(result.diagnostics.skipped, 5);
    assert.deepEqual(await values(), Array(9).fill(''));
    await page.evaluate(() => {
      window.events = [];
      const field = document.getElementById('tournament');
      Object.defineProperty(field, 'value', {
        get: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get,
        set() { throw new Error('Must use native setter'); },
      });
      for (const type of ['input', 'change']) {
        document.addEventListener(type, (event) => {
          if (event.target === field) window.events.push([type, field.value]);
        });
      }
    });
    assert.equal(await fill('wrong'), null);
    assert.equal((await fill('first')).filled, 6);
    assert.deepEqual(await values(), ['25', 'Париж', 'Весна', '21', 'Москва', 'Анна', '', '', '']);
    assert.deepEqual(await page.evaluate(() => window.events), [['input', '21'], ['change', '21']]);
    assert.equal(await fill('first'), null);
    assert.equal((await scan(questions.slice(-1), 'id')).rows[0].confidence, 'Средняя');
    assert.equal((await scan([{ ...answers[3], answer: 'abc' }], 'invalid')).ready, 0);
    await page.click('#add');
    assert.equal((await scan([answers[8]], 'late')).ready, 1);
    await page.$eval('#late', (field) => { field.value = 'вручную'; });
    assert.equal((await fill('late')).filled, 0);
    assert.equal((await scan([answers[8]], 'removed')).ready, 1);
    await page.$eval('#late', (field) => field.replaceWith(field.cloneNode()));
    assert.equal((await fill('removed')).filled, 0);
    assert.equal((await scan([answers[0], answers[0]], 'duplicate')).ambiguous, 2);
    // Exercise the actual popup in Chromium with a mocked Chrome API bridge.
    // executeScript still runs the real scripts against the fixture's isolated world.
    const popup = await browser.newPage();
    await popup.exposeFunction('runFixtureScript', async ({ target, files, source, args }) => {
      assert.equal(target.tabId, 12);
      if (files) {
        assert.deepEqual(files, ['content.js']);
        await dom.evaluate(script);
        return [{ documentId: 'fixture-document' }];
      }
      assert.deepEqual(target.documentIds, ['fixture-document']);
      return [{ result: await dom.evaluate(`(${source})(...${JSON.stringify(args)})`) }];
    });
    await popup.evaluateOnNewDocument(() => {
      globalThis.chrome ??= {};
      chrome.tabs = { query: async () => [{ id: 12 }] };
      chrome.scripting = { executeScript: ({ func, ...request }) =>
        window.runFixtureScript({ ...request, source: func?.toString() }) };
    });
    await popup.goto(pathToFileURL(resolve(root, 'popup.html')).href);
    await popup.type('#answers', '{');
    await popup.click('#scan');
    assert.match(await popup.$eval('#status', (node) => node.textContent), /Некорректный JSON/);
    await popup.$eval('#answers', (node, source) => { node.value = source; },
      JSON.stringify({ answers: [{ ...answers[3], answer: '22' }] }));
    await popup.click('#diagnostic');
    await popup.click('#scan');
    await popup.waitForSelector('#confirm:enabled', { timeout: 2000 }).catch(async (error) => { throw new Error(await popup.$eval('#status', (node) => node.textContent), { cause: error }); });
    assert.match(await popup.$eval('#diagnostic-result', (node) => node.textContent), /input\/number/);
    assert.equal((await values())[3], '21');
    await popup.click('#confirm');
    await popup.waitForFunction(() => document.getElementById('status').textContent.includes('Заполнено: 1'), { timeout: 2000 });
    assert.equal((await values())[3], '22');
    console.log('Chromium DOM and popup bridge tests passed:', await browser.version());
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
