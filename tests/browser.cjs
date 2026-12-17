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
    const scripts = ['choices.js', 'matching.js', 'content.js', 'panel.js'].map((file) => readFileSync(resolve(root, file), 'utf8'));
    const inject = async (realm, count = scripts.length) => {
      for (const script of scripts.slice(0, count)) await realm.evaluate(script);
    };
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await inject(dom, 3);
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
    assert.equal(result.diagnostics.details.filter(({ shown }) => !shown).length, 9);
    assert.equal(result.diagnostics.skipped, 8);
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
    const selection = [
      { question: 'Выбери нарушения алгоритма.', answer: ['Определённость', 'Результативность'] },
      { question: 'Какая столица Франции?', answer: 'Париж' },
      { question: 'Выбери цвета', answer: ['Синий'] },
      { question: 'Какой чай?', answer: 'Чёрный' },
      { question: 'Выбери одинаковый вариант', answer: ['Дубль'] },
    ];
    const states = () => page.evaluate(() => ['determination', 'efficiency', 'mass', 'discrete', 'paris', 'rome', 'blue', 'green', 'black']
      .map((id) => { const el = document.getElementById(id); return el.checked ?? (el.getAttribute('aria-checked') === 'true'); }));
    const before = [false, false, true, false, false, true, false, true, false];
    const after = [true, true, false, false, true, false, true, false, true];
    const mixed = await scan([...selection, answers[3]], 'choices');
    assert.equal(mixed.ready, 5, JSON.stringify(mixed.rows));
    assert.equal(mixed.rows[0].options.length, 4);
    assert.equal(mixed.rows[1].options.length, 4);
    assert.equal(mixed.rows[4].confidence, 'Средняя');
    assert.deepEqual(await states(), before);
    const filled = await fill('choices');
    assert.equal(filled.filled, 5, JSON.stringify(filled.rows));
    assert.deepEqual(await states(), after);
    assert.equal((await scan([selection[1]], 'already')).ready, 1);
    await page.evaluate(() => document.getElementById('paris').addEventListener('change', () => { throw new Error('Already checked!'); }));
    assert.equal((await fill('already')).filled, 1);
    await scan([selection[0]], 'stale-choice');
    await page.$eval('#discrete', (field) => { field.checked = true; });
    assert.equal((await fill('stale-choice')).filled, 0);

    await page.evaluate(() => {
      const group = document.createElement('fieldset');
      group.innerHTML = '<legend>Динамический выбор</legend><label><input type="checkbox" id="dynamic-choice"> Да</label>';
      document.body.append(group);
    });
    assert.equal((await scan([{ question: 'Динамический выбор', answer: ['Да'] }], 'dynamic-choice')).ready, 1);
    assert.equal((await fill('dynamic-choice')).filled, 1);
    await page.evaluate(() => {
      const hiddenPeer = document.createElement('input');
      hiddenPeer.type = 'radio';
      hiddenPeer.name = 'france';
      hiddenPeer.hidden = true;
      document.body.append(hiddenPeer);
    });
    assert.equal((await scan([selection[1]], 'foreign-radio')).ready, 0);

    const carwash = {
      question: 'Автомойка. Инженер записал для автомойки такой алгоритм: 1. Намыль машину 2. Смывай пену, пока не станет более-менее чисто 3. Суши машину 4. Повторяй сушку снова и снова без остановки. Выбери вариант, в котором перечислены все нарушенные свойства алгоритма.',
      type: 'RADIO', answer: '  ОПРЕДЕЛЁННОСТЬ и\nрезультативность! ',
    };
    const washState = () => page.$$eval('#carwash input', (nodes) => nodes.map(({ checked }) => checked));
    const scanWash = await scan([carwash, answers[3]], 'wash');
    assert.equal(scanWash.ready, 2, JSON.stringify(scanWash.rows));
    assert.equal(scanWash.rows[0].type, 'CHECKBOX');
    assert.match(scanWash.rows[0].warning, /JSON: RADIO; DOM: CHECKBOX/);
    const washDetails = scanWash.diagnostics.details.filter(({ input }) => input?.id.startsWith('wash-'));
    assert.equal(washDetails.length, 4);
    assert.ok(washDetails.every(({ shown, reason, input }) => !shown && input.labels[0].shown && /через.*label/.test(reason)));
    assert.equal(washDetails[0].input.visual.hasRect, false);
    assert.equal(washDetails[2].input.visual.hasRect, true);
    assert.deepEqual(await washState(), [false, true, false, false]);
    assert.equal((await fill('wash')).filled, 2);
    assert.deepEqual(await washState(), [true, false, false, false]);
    assert.equal((await scan([{ ...carwash, answer: 'Такого текста нет' }], 'not-found')).ready, 0);
    assert.equal((await scan([{ ...carwash, question: 'Группа без признака одиночного выбора?', answer: 'Вариант A' }], 'mismatch')).ready, 0);
    const denied = await scan([{ question: 'Недоступный вариант?', answer: ['Отключён'] }], 'denied');
    assert.equal(denied.ready, 0);
    for (const id of ['hidden-unbound', 'hidden-both', 'hidden-disabled']) {
      const entry = denied.diagnostics.details.find(({ input }) => input?.id === id);
      assert.ok(entry && !entry.shown);
      assert.match(entry.reason, /нет|недоступен|отключён/);
    }
    assert.equal((await scan([{ question: 'Скрытый настоящий radio?', answer: 'Да' }], 'radio-label')).ready, 1);
    assert.equal((await fill('radio-label')).filled, 1);
    assert.equal(await page.$eval('#hidden-radio', (node) => node.checked), true);
    await scan([carwash], 'label-replaced');
    await page.$eval('label[for="wash-both"]', (node) => node.replaceWith(node.cloneNode(true)));
    assert.equal((await fill('label-replaced')).filled, 0);

    // Open the closed root only in the test realm, without altering production code.
    const exposePanel = (realm) => realm.evaluate(() => {
      const original = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) { return original.call(this, { ...options, mode: 'open' }); };
      document.documentElement.style.minHeight = '250vh';
    });
    const panels = () => page.evaluate(() => Array.from(document.documentElement.children)
      .filter((el) => el.shadowRoot?.querySelector('.panel')).length);
    const ui = (source) => page.evaluate(source);
    await exposePanel(dom);
    await inject(dom);
    await inject(dom);
    assert.equal(await panels(), 1);
    await ui(() => {
      scrollTo(0, 0);
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#answers').value = '{';
      root.querySelector('#scan').click();
      if (!root.querySelector('#status').textContent.includes('Некорректный JSON')) throw new Error('Missing JSON error');
      root.querySelector('#answers').value = JSON.stringify({ answers: [{ question: 'Столица Франции?', answer: 'Из панели' }] });
      root.querySelector('#diagnostic').checked = true;
      root.querySelector('#scan').click();
      if (root.querySelector('#confirm').disabled || !root.querySelector('.mark') || root.querySelector('#diagnostic-result').hidden) throw new Error('Missing preview: ' + root.querySelector('#status').textContent);
      if (document.getElementById('capital').value === 'Из панели') throw new Error('Filled before confirmation');
      root.querySelector('#confirm').click();
    });
    assert.equal((await values())[1], 'Из панели');
    await page.evaluate((answer) => {
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#answers').value = JSON.stringify({ answers: [answer] });
      root.querySelector('#scan').click();
      if (root.querySelector('#confirm').disabled || !root.querySelector('#results').textContent.includes('JSON: RADIO; DOM: CHECKBOX')) {
        throw new Error('Expected preserved RADIO hint and mismatch warning');
      }
    }, carwash);
    const rect = () => ui(() => {
      const panel = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot.querySelector('.panel');
      const { x, y } = panel.getBoundingClientRect();
      return { x, y };
    });
    const fixed = await rect();
    await ui(() => scrollTo(0, 350));
    assert.ok(await ui(() => scrollY > 0));
    assert.deepEqual(await rect(), fixed);
    await page.mouse.move(fixed.x + 35, fixed.y + 15);
    await page.mouse.down();
    await page.mouse.move(fixed.x - 75, fixed.y - 30, { steps: 5 });
    await page.mouse.up();
    assert.ok((await rect()).x < fixed.x - 50);
    await ui(() => {
      const host = Array.from(document.documentElement.children).find((el) => el.shadowRoot);
      const root = host.shadowRoot;
      root.querySelector('#minimize').click();
      if (!root.querySelector('.panel').hidden || root.querySelector('.compact').hidden) throw new Error('Not minimized');
      root.querySelector('.compact').click();
      if (root.querySelector('.panel').hidden) throw new Error('Not restored');
      host.remove();
    });
    assert.equal(await panels(), 1);
    await ui(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot.querySelector('#close').click());
    assert.equal(await panels(), 0);
    await inject(dom);
    assert.equal(await panels(), 1);
    await page.reload();
    assert.equal(await panels(), 0);
    // Exercise the same reinjection used by the service worker on completion.
    await exposePanel(dom);
    await inject(dom);
    assert.equal(await panels(), 1);
    // Regression: caption-only radiogroup, nested distant question, and identical labels in separate forms.
    const regression = await browser.newPage();
    regression.on('pageerror', (error) => errors.push(error.message));
    await regression.goto(pathToFileURL(resolve(root, 'matching-test.html')).href);
    const newDom = regression.mainFrame().isolatedRealm();
    await exposePanel(newDom);
    await newDom.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        async writeText(text) { globalThis.copiedPrompt = text; },
      } });
    });
    await inject(newDom);
    const radioQuestion = 'Выбери вариант, в котором перечислены все нарушенные свойства алгоритма.';
    const separated = [
      { question: radioQuestion, answer: 'Определённость и понятность' },
      { question: 'Какие свойства сохранены?', answer: 'ОПРЕДЕЛЁННОСТЬ и\nпонятность' },
      { question: 'Сколько учеников пришло?', answer: '21' },
      { question: 'Отметь подходящие свойства.', answer: ['Понятность', 'Определённость'] },
      { question: 'Повторяющийся вопрос?', answer: 'Да' },
    ];
    const separatedResult = await newDom.evaluate((data) => localFieldFiller.scan(data, 'regression', true), separated);
    assert.equal(separatedResult.ready, 4, JSON.stringify(separatedResult.rows));
    assert.equal(separatedResult.ambiguous, 1);
    assert.equal(separatedResult.rows[0].options.length, 4);
    assert.equal(separatedResult.rows[0].optionMatch, 'Точное');
    assert.deepEqual(await newDom.evaluate(() => localFieldFiller.targets('regression').slice(0, 2).map((node) => node.localName)), ['label', 'label']);
    await regression.evaluate((data) => {
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#answers').value = JSON.stringify({ answers: data });
      root.querySelector('#scan').click();
      if (!root.querySelector('#results').textContent.includes('Совпадение варианта: точное')) throw new Error('Missing exact option preview');
      root.querySelector('#help-tab').click();
      if (!root.querySelector('#fill').hidden || root.querySelector('#help').hidden) throw new Error('Help tab not active');
      root.querySelector('#copy-prompt').click();
    }, separated);
    await regression.waitForFunction(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot)
      .shadowRoot.querySelector('#copy-status').textContent === 'Промпт скопирован.');
    assert.match(await newDom.evaluate(() => globalThis.copiedPrompt), /Не добавляй "type"/);
    const selected = () => regression.evaluate(() => ['definition', 'both', 'second-no', 'second-yes', 'check-clarity', 'check-definition']
      .map((id) => document.getElementById(id).checked));
    assert.deepEqual(await selected(), [true, false, true, false, false, false]);
    await regression.evaluate(() => {
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#fill-tab').click();
      root.querySelector('#confirm').click();
    });
    await regression.waitForFunction(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot)
      .shadowRoot.querySelector('#status').textContent.includes('Заполнено заданий: 4'));
    assert.deepEqual(await selected(), [false, true, false, true, true, true]);
    assert.equal(await regression.$eval('#students', (field) => field.value), '21');
    const adjacent = await browser.newPage();
    adjacent.on('pageerror', (error) => errors.push(error.message));
    await adjacent.goto(pathToFileURL(resolve(root, 'adjacent-tasks-test.html')).href);
    const adjacentDom = adjacent.mainFrame().isolatedRealm();
    await inject(adjacentDom, 3);
    const scoped = [
      { question: 'Какие свойства нарушены в алгоритме автомойки?', answer: 'Определённость и понятность' },
      { question: 'Что должен сделать робот-озеленитель?', answer: ['Проверить влажность'] },
    ];
    const adjacentScan = (data) => adjacentDom.evaluate((answers) => localFieldFiller.scan(answers, 'adjacent', true), data);
    const scopedResult = await adjacentScan(scoped);
    assert.equal(scopedResult.ready, 2, JSON.stringify(scopedResult.rows));
    assert.equal(scopedResult.found, 8);
    assert.equal(scopedResult.diagnostics.inputs, 8);
    assert.equal(scopedResult.diagnostics.details.length, 8);
    assert.equal(scopedResult.diagnostics.skipped, 0);
    for (const row of scopedResult.rows) {
      assert.equal(row.options.length, 4);
      assert.equal(row.options.filter(({ target }) => target).length, 1);
      assert.equal(row.optionMatch, 'Точное');
    }
    assert.deepEqual(scopedResult.rows[0].options.map(({ label }) => label),
      ['Только определённость', 'Определённость и\u00a0понятность', 'Только понятность', 'Дискретность и результативность']);
    assert.deepEqual(scopedResult.rows[1].options.map(({ label }) => label),
      ['Полить растения', 'Проверить влажность', 'Убрать сухие листья', 'Выключить датчик']);
    for (const { input, context } of scopedResult.diagnostics.details) {
      assert.ok(!context.some((item) => (input.id.startsWith('wash-') ? /озеленитель/i : /автомойк/i).test(item)), context.join(' | '));
    }
    const checked = () => adjacent.$$eval('input:checked', (items) => items.map(({ id }) => id));
    assert.deepEqual(await checked(), ['wash-first']);
    const wrongTask = await adjacentScan([{ ...scoped[0], answer: 'Проверить влажность' }]);
    assert.equal(wrongTask.ready, 0);
    await adjacentScan(scoped);
    assert.equal((await adjacentDom.evaluate(() => localFieldFiller.fill('adjacent'))).filled, 2);
    assert.deepEqual(await checked(), ['wash-both', 'robot-second']);

    // A neighboring task can temporarily have only a heading and text (lazy-loaded controls).
    await adjacent.evaluate(() => {
      const robot = document.getElementById('robot-task');
      robot.querySelector('fieldset').remove();
      document.getElementById('tasks').prepend(robot);
    });
    assert.equal((await adjacentScan([scoped[0]])).ready, 1);
    assert.equal((await adjacentScan([{ ...scoped[0], question: scoped[1].question }])).ready, 0);
    // The site owns checked state for these nameless radios, and requires label activation.
    const activation = await browser.newPage();
    activation.on('pageerror', (error) => errors.push(error.message));
    await activation.goto(pathToFileURL(resolve(root, 'radio-activation-test.html')).href);
    const activationDom = activation.mainFrame().isolatedRealm();
    await exposePanel(activationDom);
    await inject(activationDom);
    const selectionAnswer = { question: 'Какие свойства алгоритма нужно указать?', answer: 'Массовость и понятность' };
    const stage = await activationDom.evaluate((answer) => localFieldFiller.scan([answer], 'activation', true), selectionAnswer);
    assert.equal(stage.diagnostics.inputs, 4);
    assert.equal(stage.diagnostics.uniqueOptions, 4);
    assert.deepEqual(stage.diagnostics.groups, [{ type: 'RADIO', options: 4, questions: [selectionAnswer.question], issues: [] }]);
    assert.equal(stage.rows[0].exactCount, 1);
    assert.equal(stage.ready, 1, JSON.stringify(stage.rows));
    assert.deepEqual(stage.rows[0].options.map(({ checked }) => checked), [true, false, false, false]);
    assert.ok(stage.diagnostics.details.every(({ context }) => !context.join(' ').includes('упаковщик')));
    const selectedRadio = () => activation.$$eval('input:checked', (nodes) => nodes.map(({ id }) => id));
    const scanInPanel = (answer) => activation.evaluate((data) => {
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#answers').value = JSON.stringify({ answers: [data] });
      root.querySelector('#diagnostic').checked = true;
      root.querySelector('#scan').click();
      if (root.querySelector('#confirm').disabled) throw new Error(root.querySelector('#results').textContent);
    }, answer);
    const confirmInPanel = () => activation.evaluate(() => Array.from(document.documentElement.children)
      .find((el) => el.shadowRoot).shadowRoot.querySelector('#confirm').click());
    const waitForFill = (count) => activation.waitForFunction((n) => Array.from(document.documentElement.children)
      .find((el) => el.shadowRoot).shadowRoot.querySelector('#status').textContent.includes(`Заполнено заданий: ${n}.`), {}, count);
    await scanInPanel(selectionAnswer);
    assert.deepEqual(await selectedRadio(), ['first']);
    assert.deepEqual(await activation.evaluate(() => window.activationLog), []);
    await confirmInPanel();
    await waitForFill(1);
    assert.deepEqual(await selectedRadio(), ['fourth']);
    assert.deepEqual(await activation.evaluate(() => window.activationLog), ['label:fourth', 'click:fourth', 'input:fourth', 'change:fourth']);
    await activation.$eval('label[for="second"]', (label) => label.addEventListener('click', (event) => event.preventDefault()));
    await scanInPanel({ ...selectionAnswer, answer: 'Результативность' });
    await confirmInPanel();
    await waitForFill(0);
    assert.deepEqual(await selectedRadio(), ['fourth']);
    await activation.$eval('#answers-group', (group) => group.setAttribute('role', 'group'));
    const blocked = await activationDom.evaluate((answer) => localFieldFiller.scan([answer], 'blocked', true), selectionAnswer);
    assert.equal(blocked.rows[0].exactCount, 1);
    assert.equal(blocked.ready, 0);
    assert.match(blocked.rows[0].status, /нет общего name/);
    const linePage = await browser.newPage();
    linePage.on('pageerror', (error) => errors.push(error.message));
    await linePage.goto(pathToFileURL(resolve(root, 'line-matching-test.html')).href);
    const lineDom = linePage.mainFrame().isolatedRealm();
    await exposePanel(lineDom);
    await inject(lineDom);
    const pairs = {
      question: 'Соедини блоки с соответствующими действиями', answer: [
        { left: 'Блок 4', right: 'Нагреть раствор и размешать соль' },
        { left: 'Блок 1', right: 'Достать выросший кристалл' },
      ],
    };
    const mixedLine = [pairs, { question: 'Сколько блоков в задании?', answer: '5' },
      { question: 'Какие вещества нужны?', answer: ['Соль'] }, { question: 'Что получится?', answer: 'Кристалл' }];
    const scanLines = (answers) => lineDom.evaluate((data) => localFieldFiller.scan(data, 'lines', true), answers);
    const fillLines = () => lineDom.evaluate(() => localFieldFiller.fill('lines'));
    const links = () => linePage.$$eval('svg line', (items) => items.map(({ dataset }) => [dataset.from, dataset.to]));
    const stageLines = await scanLines(mixedLine);
    assert.equal(stageLines.ready, 4, JSON.stringify(stageLines.rows));
    assert.equal(stageLines.rows[0].fieldLabel, '5 слева · 5 справа');
    assert.deepEqual(stageLines.rows[0].pairs.map(({ status }) => status), ['Найдено', 'Найдено']);
    assert.deepEqual(await lineDom.evaluate(() => localFieldFiller.targets('lines').slice(0, 4).map((el) => el.dataset.matchingPoint)),
      ['l4', 'r1', 'l1', 'r3']);
    assert.deepEqual(await links(), []);
    assert.equal((await scanLines([{ ...pairs, answer: [...pairs.answer, { left: 'Нет блока', right: 'Убрать стакан в тёплое место' }] }])).ready, 0);
    assert.equal((await scanLines([{ ...pairs, answer: [...pairs.answer, pairs.answer[0]] }])).ready, 0);
    assert.deepEqual(await links(), []);
    // Duplicate labels may differ by formatting; normalized matches must still be unique.
    await linePage.$eval('#action2', (el) => { el.dataset.original = el.textContent; el.textContent = 'Нагреть раствор и размешать соль'; });
    assert.equal((await scanLines([pairs])).ready, 0);
    await linePage.$eval('#action2', (el) => { el.textContent = el.dataset.original; });
    await scanLines([pairs]);
    await linePage.$eval('[data-matching-point="l4"]', (el) => el.replaceWith(el.cloneNode(true)));
    assert.equal((await fillLines()).filled, 0);
    assert.deepEqual(await linePage.evaluate(() => window.matchingClicks), []);
    await linePage.evaluate((answers) => {
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#answers').value = JSON.stringify({ answers });
      root.querySelector('#scan').click();
      if (root.querySelectorAll('table tbody tr').length !== 2) throw new Error('Missing matching preview');
      root.querySelector('#confirm').click();
    }, mixedLine);
    await linePage.waitForFunction(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot)
      .shadowRoot.querySelector('#status').textContent.includes('Заполнено заданий: 4'));
    assert.deepEqual(await links(), [['l4', 'r1'], ['l1', 'r3']]);
    assert.deepEqual(await linePage.evaluate(() => [document.getElementById('count').value,
      document.getElementById('salt').checked, document.getElementById('crystal').checked]), ['5', true, true]);
    await scanLines([pairs]);
    assert.equal((await fillLines()).filled, 1);
    assert.deepEqual(await linePage.evaluate(() => window.matchingClicks), ['l4', 'r1', 'l1', 'r3']);
    assert.equal((await scanLines([{ ...pairs, answer: [{ left: 'Блок 4', right: 'Опустить в раствор нить с грузиком' }] }])).ready, 0);
    await linePage.evaluate(() => { window.rejectLine = true; });
    await scanLines([{ ...pairs, answer: [{ left: 'Блок 5', right: 'Убрать стакан в тёплое место' },
      { left: 'Блок 3', right: 'Насыпать соль в стакан с водой' }] }]);
    const rejectedLines = await fillLines();
    assert.equal(rejectedLines.filled, 0);
    assert.match(rejectedLines.rows[0].status, /не подтвердил линию/);
    assert.deepEqual(await links(), [['l4', 'r1'], ['l1', 'r3']]);
    assert.deepEqual(await linePage.evaluate(() => window.matchingClicks), ['l4', 'r1', 'l1', 'r3', 'l5', 'r2']);
    const checkboxLine = await browser.newPage();
    checkboxLine.on('pageerror', (error) => errors.push(error.message));
    await checkboxLine.goto(pathToFileURL(resolve(root, 'checkbox-matching-test.html')).href);
    const checkboxDom = checkboxLine.mainFrame().isolatedRealm();
    await exposePanel(checkboxDom);
    await inject(checkboxDom);
    const fivePairs = {
      question: 'Соедини каждый шаг с номером блока, которому он соответствует.', answer: [
        { left: 'Блок 4', right: 'Убрать стакан в тёплое место' },
        { left: 'Блок 2', right: 'Нагреть раствор и размешать соль' },
        { left: 'Блок 1', right: 'Достать выросший кристалл' },
        { left: 'Блок 5', right: 'Насыпать соль в стакан с водой' },
        { left: 'Блок 3', right: 'Опустить в раствор нить с грузиком' },
      ],
    };
    const scanCheckboxMatching = (data) => checkboxDom.evaluate((answers) => localFieldFiller.scan(answers, 'checkbox-matching', true), data);
    const fillCheckboxMatching = () => checkboxDom.evaluate(() => localFieldFiller.fill('checkbox-matching'));
    const mixedCheckbox = [fivePairs, { question: 'Сколько блоков?', answer: '5' },
      { question: 'Что взять?', answer: ['Воду'] }, { question: 'Какой результат?', answer: 'Кристалл' }];
    const checkboxStage = await scanCheckboxMatching(mixedCheckbox);
    assert.equal(checkboxStage.ready, 4, JSON.stringify(checkboxStage.rows));
    assert.equal(checkboxStage.diagnostics.inputs, 15);
    assert.equal(checkboxStage.diagnostics.matchingPoints, 10);
    assert.equal(checkboxStage.found, 15);
    assert.equal(checkboxStage.diagnostics.uniqueOptions, 4);
    assert.equal(checkboxStage.diagnostics.groups.length, 2);
    assert.equal(checkboxStage.diagnostics.details.filter(({ reason }) => reason.includes('Точка Matching')).length, 10);
    assert.equal(checkboxStage.rows[0].fieldLabel, '5 слева · 5 справа');
    assert.deepEqual(checkboxStage.rows[0].pairs.map(({ status }) => status), Array(5).fill('Найдено'));

    // Every JSON example displayed in Help is passed through the real panel parser.
    await checkboxLine.evaluate(() => {
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      const examples = root.querySelector('#prompt').value.split('Примеры отдельных')[1].split('\n')
        .filter((line) => line.includes('{"answers"')).map((line) => line.slice(line.indexOf('{')));
      if (examples.length !== 4) throw new Error('Expected four prompt examples');
      for (const example of examples) {
        JSON.parse(example);
        root.querySelector('#answers').value = example;
        root.querySelector('#scan').click();
        if (!root.querySelector('#results').children.length) throw new Error('Parser rejected example: ' + example);
      }
      if (root.querySelectorAll('table tbody tr').length !== 2 || root.querySelector('#confirm').disabled) throw new Error('Prompt Matching example not ready');
    });
    assert.deepEqual(await checkboxLine.evaluate(() => window.pointEvents), []);
    await checkboxLine.$eval('#task', (el) => el.removeAttribute('aria-describedby'));
    const unverified = await scanCheckboxMatching([fivePairs]);
    assert.equal(unverified.ready, 0);
    assert.match(unverified.rows[0].status, /инструкция не подтверждает/);
    assert.equal(unverified.diagnostics.groups.length, 2);
    await checkboxLine.$eval('#task', (el) => el.setAttribute('aria-describedby', 'gesture'));
    const state = () => checkboxLine.$$eval('svg line', (edges) => edges.map((edge) => edge.getAttribute('aria-labelledby')));
    assert.deepEqual(await state(), []);
    await scanCheckboxMatching(mixedCheckbox);
    const connected = await fillCheckboxMatching();
    assert.equal(connected.filled, 4, JSON.stringify(connected.rows));
    assert.deepEqual(connected.rows[0].pairs.map(({ status }) => status), Array(5).fill('Соединено · подтверждено DOM'));
    assert.deepEqual(await state(), ['label-left-1 label-right-2', 'label-left-5 label-right-1',
      'label-left-2 label-right-3', 'label-left-3 label-right-4', 'label-left-4 label-right-5']);
    assert.deepEqual(await checkboxLine.evaluate(() => [document.getElementById('amount').value,
      document.getElementById('water').checked, document.getElementById('crystal').checked]), ['5', true, true]);
    await scanCheckboxMatching([fivePairs]);
    assert.equal((await fillCheckboxMatching()).filled, 1);
    assert.equal((await state()).length, 5);
    assert.equal((await checkboxLine.evaluate(() => window.pointEvents)).length, 10);
    await checkboxLine.$eval('svg', (el) => el.removeAttribute('aria-label'));
    const unknownState = await scanCheckboxMatching([fivePairs]);
    assert.equal(unknownState.ready, 0);
    assert.match(unknownState.rows[0].status, /ручной пример/);
    assert.equal(unknownState.diagnostics.groups.length, 2);
    await checkboxLine.evaluate(() => {
      const svg = document.querySelector('#task svg');
      svg.setAttribute('aria-label', 'Соединения');
      svg.replaceChildren();
      window.pointEvents.length = 0;
      window.rejectSemanticLink = true;
    });
    assert.equal((await scanCheckboxMatching([fivePairs])).ready, 1);
    const unregistered = await fillCheckboxMatching();
    assert.equal(unregistered.filled, 0);
    assert.match(unregistered.rows[0].status, /не подтвердил линию/);
    assert.deepEqual(await state(), []);
    assert.deepEqual(await checkboxLine.evaluate(() => window.pointEvents), ['left-1', 'right-2']);
    // Regression for a flat CHECKBOX group: plain paragraph and nested columns, no widget data attributes.
    const nested = await browser.newPage();
    nested.on('pageerror', (error) => errors.push(error.message));
    await nested.goto(pathToFileURL(resolve(root, 'nested-matching-test.html')).href);
    const nestedDom = nested.mainFrame().isolatedRealm();
    await inject(nestedDom, 3);
    const scanNested = () => nestedDom.evaluate((data) => localFieldFiller.scan(data, 'nested', true), [fivePairs]);
    await nested.evaluate(() => { window.detachedSurface = document.querySelector('#task svg'); window.detachedSurface.remove(); });
    const readOnly = await scanNested();
    assert.equal(readOnly.ready, 0);
    assert.equal(readOnly.diagnostics.matchingPoints, 10);
    assert.equal(readOnly.diagnostics.groups.length, 2);
    assert.deepEqual(readOnly.rows[0].matchingProgress, { matched: 5, prepared: 0, created: 0 });
    assert.equal(readOnly.diagnostics.matchingWidgets[0].links, null);
    assert.deepEqual(await nested.evaluate(() => window.pointEvents), []);
    await nested.evaluate(() => document.getElementById('board').append(window.detachedSurface));
    // Establish one line via real browser interactions, independent of the extension.
    await nested.click('#label-left-1');
    await nested.click('#label-right-2');
    const verifiedNested = await scanNested();
    assert.equal(verifiedNested.ready, 1, JSON.stringify(verifiedNested.rows));
    assert.equal(verifiedNested.diagnostics.matchingWidgets[0].links, 1);
    assert.equal(verifiedNested.diagnostics.matchingWidgets[0].labels, 10);
    assert.equal(verifiedNested.diagnostics.matchingWidgets[0].interaction, 'Два клика по связанным label');
    assert.deepEqual(verifiedNested.rows[0].matchingProgress, { matched: 5, prepared: 4, created: 0 });
    assert.equal(verifiedNested.rows[0].pairs[0].status, 'Уже соединено');
    const nestedFilled = await nestedDom.evaluate(() => localFieldFiller.fill('nested'));
    assert.equal(nestedFilled.filled, 1, JSON.stringify(nestedFilled.rows));
    assert.deepEqual(nestedFilled.rows[0].matchingProgress, { matched: 5, prepared: 4, created: 4 });
    assert.equal(await nested.$$eval('#task line', (edges) => edges.length), 5);
    assert.equal((await scanNested()).diagnostics.matchingWidgets[0].links, 5);
    assert.equal(await nested.evaluate(() => window.pointEvents.length), 10);
    await nested.$eval('#task line', (edge) => { edge.style.display = 'none'; });
    const invisible = await scanNested();
    assert.equal(invisible.ready, 0);
    assert.equal(invisible.diagnostics.matchingWidgets[0].links, null);
    // Moving unrelated controls into the same scope invalidates geometric inference.
    await nested.evaluate(() => document.getElementById('board').append(document.createElement('input')));
    assert.equal((await scanNested()).ready, 0);
    // Unannotated SVG: a read-only scan cannot infer the action. A real manual
    // pair teaches the gesture, then confirmation creates the rest through DOM activation.
    const learned = await browser.newPage();
    learned.on('pageerror', (error) => errors.push(error.message));
    await learned.setViewport({ width: 1200, height: 800 });
    await learned.goto(pathToFileURL(resolve(root, 'nested-matching-test.html')).href);
    const learnedDom = learned.mainFrame().isolatedRealm();
    await exposePanel(learnedDom);
    await inject(learnedDom);
    await learned.evaluate((data) => {
      const task = document.getElementById('task');
      task.removeAttribute('aria-describedby');
      const svg = task.querySelector('svg');
      svg.removeAttribute('aria-label');
      // The widget owns the connector gesture; its backing checkboxes start disabled.
      task.querySelectorAll('input').forEach((input) => { input.disabled = true; });
      task.addEventListener('click', (event) => {
        const label = event.target.closest('label');
        const input = label?.control;
        if (!event.isTrusted || !input?.disabled) return;
        event.preventDefault();
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if (svg.querySelector('line')) {
          task.querySelectorAll('input').forEach((item) => {
            if (!['left-1', 'right-2'].includes(item.id)) item.disabled = false;
          });
        }
      });
      new MutationObserver(() => svg.querySelectorAll('line[aria-labelledby]')
        .forEach((line) => line.removeAttribute('aria-labelledby'))).observe(svg, { childList: true });
      const root = Array.from(document.documentElement.children).find((el) => el.shadowRoot).shadowRoot;
      root.querySelector('#answers').value = JSON.stringify({ answers: [data] });
      root.querySelector('#scan').click();
      if (!root.querySelector('#confirm').disabled || root.querySelector('#teach').hidden) throw new Error('Expected read-only learning');
      if (!root.querySelector('#results').textContent.includes('Свободна для ручного примера')) throw new Error('Availability is not occupancy');
      root.querySelector('#teach').click();
    }, fivePairs);
    const waitForLesson = (message) => learned.waitForFunction((text) => Array.from(document.documentElement.children)
      .find((el) => el.shadowRoot).shadowRoot.querySelector('#status').textContent.includes(text), {}, message);
    await waitForLesson('Нажмите вручную слева');
    assert.equal(await learned.evaluate(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot)
      .shadowRoot.querySelectorAll('[data-lesson-point]').length), 2);
    assert.equal(await learned.$$eval('svg line', (nodes) => nodes.length), 0);
    // JS clicks must not qualify as the manual demonstration (the fixture ignores this injected event).
    await learned.$eval('#label-left-1', (label) => label.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    await learned.waitForFunction(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot)
      .shadowRoot.querySelector('#status').textContent.includes('Нажмите вручную слева'));
    // The untrusted label event can still activate browser defaults; clear only the fixture's pending checkbox if needed.
    if (await learned.$eval('#left-1', (el) => el.checked)) await learned.$eval('#left-1', (el) => el.click());
    await learned.click('#label-left-1');
    await waitForLesson('Теперь нажмите вручную справа');
    await learned.click('#label-right-2');
    await waitForLesson('Ручной пример проверен');
    assert.equal(await learned.evaluate(() => Array.from(document.documentElement.children).find((el) => el.shadowRoot)
      .shadowRoot.querySelector('#confirm').disabled), false);
    assert.equal(await learned.$$eval('svg line', (nodes) => nodes.length), 1);
    const learnedStage = await learnedDom.evaluate((data) => localFieldFiller.scan([data], 'learned', true), fivePairs);
    assert.equal(learnedStage.ready, 1, JSON.stringify(learnedStage.rows));
    assert.deepEqual(learnedStage.rows[0].matchingProgress, { matched: 5, prepared: 4, created: 0 });
    assert.equal(learnedStage.diagnostics.matchingWidgets[0].interaction, 'Два клика, подтверждённые ручным примером');
    const partial = await learnedDom.evaluate((data) => localFieldFiller.scan([{ ...data, answer: data.answer.slice(0, 2) }], 'partial', true), fivePairs);
    assert.equal(partial.ready, 1);
    assert.deepEqual(partial.rows[0].matchingProgress, { matched: 2, prepared: 1, created: 0 });
    await learnedDom.evaluate((data) => localFieldFiller.scan([data], 'learned', true), fivePairs);
    const learnedFill = await learnedDom.evaluate(() => localFieldFiller.fill('learned'));
    assert.equal(learnedFill.filled, 1, JSON.stringify(learnedFill.rows));
    assert.deepEqual(learnedFill.rows[0].matchingProgress, { matched: 5, prepared: 4, created: 4 });
    assert.equal(await learned.$$eval('svg line', (nodes) => nodes.length), 5);
    const repeat = await learnedDom.evaluate((data) => localFieldFiller.scan([data], 'repeat', true), fivePairs);
    assert.equal(repeat.rows[0].matchingProgress.prepared, 0);
    assert.equal((await learnedDom.evaluate(() => localFieldFiller.fill('repeat'))).filled, 1);
    assert.equal(await learned.$$eval('svg line', (nodes) => nodes.length), 5);
    assert.deepEqual(errors, []);
    console.log('Chromium DOM, choices and floating panel tests passed:', await browser.version());
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
