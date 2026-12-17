(() => {
  if (globalThis.localFieldPanel) { globalThis.localFieldPanel.open(); return; }
  const engine = globalThis.localFieldFiller;
  const host = document.createElement('div');
  for (const [property, value] of Object.entries({ all: 'initial', position: 'fixed', inset: '0',
    'z-index': '2147483647', 'pointer-events': 'none', display: 'block' })) host.style.setProperty(property, value, 'important');
  const root = host.attachShadow({ mode: 'closed' });
  const style = new CSSStyleSheet();
  style.replaceSync(`
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .panel { position: absolute; right: 16px; bottom: 16px; width: 440px; max-width: calc(100vw - 16px);
      max-height: calc(100vh - 16px); min-width: min(280px, calc(100vw - 16px)); resize: both; overflow: auto;
      pointer-events: auto; color: #192334; background: #f6f8fc; border: 1px solid #788599; border-radius: 9px;
      box-shadow: 0 4px 18px #0004; font: 14px/1.45 system-ui, sans-serif; }
    header { position: sticky; top: 0; background: #edf2fa; display: flex; gap: 6px; align-items: center;
      padding: 8px; border-bottom: 1px solid #c8d1de; }
    h1 { font: 600 17px/1.3 system-ui; margin: 0; flex: 1; cursor: grab; touch-action: none; user-select: none; }
    main { padding: 10px; }
    label { display: block; margin-bottom: 4px; font-weight: 600; }
    textarea { width: 100%; padding: 8px; resize: vertical; border: 1px solid #788599; border-radius: 6px; }
    .tabs { display: flex; gap: 6px; padding: 8px 10px 0; }
    .tabs [aria-selected="false"] { background: #e4edfb; color: #192334; }
    #help p { margin: 0 0 8px; }
    table { width: 100%; border-collapse: collapse; white-space: normal; }
    th, td { text-align: left; border-bottom: 1px solid #c8d1de; padding: 4px; }
    .actions { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 7px; }
    button { padding: 6px 9px; border: 0; border-radius: 6px; background: #164ca6; color: white; font: inherit; cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    #status, li { overflow-wrap: anywhere; white-space: pre-wrap; }
    #results, #diagnostic-result { max-height: 200px; overflow: auto; }
    ol, ul { padding-left: 22px; }
    li { margin-bottom: 6px; }
    .compact { position: absolute; bottom: 16px; right: 16px; pointer-events: auto; }
    .mark { position: absolute; border: 2px solid #1965dc; box-shadow: 0 0 0 2px #fff; border-radius: 4px; pointer-events: none; }
  `);
  root.adoptedStyleSheets = [style];
  function make(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }
  const button = (attrs, label) => make('button', { type: 'button', ...attrs }, label);
  const prompt = `Проанализируй только задания, видимые в присланном тексте или на скриншотах. Сначала определи, что требуется в каждом задании: написать ответ, выбрать один вариант, отметить несколько вариантов или соединить две колонки. Если данных не хватает или ответ неясен, пропусти задание: ничего не выдумывай.

Верни только валидный JSON: один объект с массивом "answers". У каждой записи ровно два поля: "question" и "answer". Не добавляй "type", объяснения, Markdown или комментарии. Используй двойные кавычки; экранируй кавычки и переносы внутри строк по правилам JSON. Если надёжных ответов нет, верни {"answers":[]}.

В "question" дословно перепиши формулировку вопроса или императивную инструкцию, которая относится именно к ответу. Не добавляй текст соседних заданий, номер задания или вводный абзац, если они не входят в формулировку. Для соединения двух колонок используй точный заголовок-вопрос или инструкцию самого блока. Не переводи, не перефразируй и не заменяй подписи синонимами. Можно заменить неразрывные пробелы и переносы обычными пробелами, не меняя слова и порядок.

1. Свободный ввод: "answer" — строка, даже для числа. Пиши только значение для поля, без пояснений.
2. Выбор одного варианта: "answer" — строка с полной подписью одного варианта, не с его порядковым номером или буквой, если они не являются самой подписью.
3. CHECKBOX: "answer" — массив строк с полными подписями всех вариантов, которые должны остаться отмеченными. Даже один флажок — массив из одной строки. Пустой массив означает снять все отметки, а не «ответ неизвестен».
4. MATCHING: "answer" — непустой массив объектов {"left":"Текст левого элемента","right":"Текст правого элемента"}. Используй ровно видимые подписи обеих колонок. Сохрани порядок левых элементов на экране. Не повторяй ни одну точку слева или справа: расширение проверяет связи один к одному. Не выдавай угадываемые пары. JSON описывает пары, но сам по себе не подтверждает, что виджет поддерживает автоматическое соединение.

Примеры отдельных допустимых ответов (если заданий несколько, объедини записи в одном массиве):
Текст: {"answers":[{"question":"Сколько участников?","answer":"21"}]}
Один вариант: {"answers":[{"question":"Выбери столицу Франции","answer":"Париж"}]}
CHECKBOX: {"answers":[{"question":"Отметь нужные вещества","answer":["Соль","Вода"]}]}
MATCHING: {"answers":[{"question":"Соедини каждый шаг с номером блока, которому он соответствует.","answer":[{"left":"Блок 4","right":"Убрать стакан в тёплое место"},{"left":"Блок 2","right":"Нагреть раствор и размешать соль"}]}]}`;
  root.append(
    make('div', { id: 'marks', 'aria-hidden': 'true' }),
    button({ class: 'compact', hidden: '' }, 'Заполнение полей'),
    make('section', { class: 'panel', 'aria-labelledby': 'heading' },
      make('header', {}, make('h1', { id: 'heading', title: 'Перетащите за заголовок' }, 'Заполнение полей'),
        button({ id: 'minimize', 'aria-label': 'Свернуть' }, '−'), button({ id: 'close', 'aria-label': 'Закрыть' }, '×')),
      make('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Разделы' },
        button({ id: 'fill-tab', role: 'tab', 'aria-selected': 'true', 'aria-controls': 'fill' }, 'Заполнение'),
        button({ id: 'help-tab', role: 'tab', 'aria-selected': 'false', 'aria-controls': 'help', tabindex: '-1' }, 'Помощь')),
      make('main', { id: 'fill', role: 'tabpanel', 'aria-labelledby': 'fill-tab' }, make('label', { for: 'answers' }, 'Ответы в формате JSON'),
        make('textarea', { id: 'answers', rows: '7', spellcheck: 'false', autocomplete: 'off',
          placeholder: '{"answers":[{"question":"Столица Франции?","answer":"Париж"}]}' }),
        make('label', {}, make('input', { type: 'checkbox', id: 'diagnostic' }), ' Диагностика при поиске'),
        make('div', { class: 'actions' }, button({ id: 'scan' }, 'Найти поля'),
          button({ id: 'confirm', disabled: '' }, 'Подтвердить заполнение'),
          button({ id: 'teach', hidden: '' }, 'Показать ручной пример')),
        make('p', { id: 'status', role: 'status', 'aria-live': 'polite' }),
        make('ol', { id: 'results', 'aria-label': 'Соответствия' }),
        make('section', { id: 'diagnostic-result', 'aria-label': 'Диагностика DOM', hidden: '' })),
      make('main', { id: 'help', role: 'tabpanel', 'aria-labelledby': 'help-tab', hidden: '' },
        make('p', {}, 'Вставьте JSON во вкладку «Заполнение», нажмите «Найти поля», проверьте подсвеченные совпадения и подтвердите изменения.'),
        make('p', {}, 'TEXT и RADIO: ответ строкой. CHECKBOX: ответ массивом строк. Массив строк задаёт весь набор отметок. Matching: массив объектов left/right.'),
        button({ id: 'copy-prompt' }, 'Скопировать промпт'),
        make('p', { id: 'copy-status', role: 'status', 'aria-live': 'polite' }),
        make('label', { for: 'prompt' }, 'Готовый промпт'),
        make('textarea', { id: 'prompt', rows: '9', readonly: '', spellcheck: 'false' }, prompt))));
  const get = (id) => root.getElementById(id);
  for (const type of ['keydown', 'keyup', 'input', 'change', 'click', 'pointerdown', 'pointerup']) {
    root.addEventListener(type, (event) => event.stopPropagation());
  }
  const box = root.querySelector('.panel');
  const compact = root.querySelector('.compact');
  const input = get('answers');
  const confirm = get('confirm');
  let token;
  let teachToken;
  let lesson;
  let lessonPoints = [];
  let activeLessonPoint;
  let previewDiagnostics;
  let opened = false;
  let drag;

  function selectTab(help) {
    get('fill').hidden = help;
    get('help').hidden = !help;
    for (const [id, selected] of [['fill-tab', !help], ['help-tab', help]]) {
      const tab = get(id);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    highlights();
  }
  for (const id of ['fill-tab', 'help-tab']) {
    get(id).addEventListener('click', () => selectTab(id === 'help-tab'));
    get(id).addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const help = event.key === 'End' || (event.key !== 'Home' && id === 'fill-tab');
      selectTab(help);
      get(help ? 'help-tab' : 'fill-tab').focus();
    });
  }
  get('copy-prompt').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      get('copy-status').textContent = 'Промпт скопирован.';
    } catch {
      const field = get('prompt');
      field.focus();
      field.select();
      get('copy-status').textContent = 'Автокопирование недоступно. Скопируйте выделенный текст (Ctrl+C / ⌘C).';
    }
  });

  function parseAnswers(source) {
    let json;
    try { json = JSON.parse(source); }
    catch { throw new Error('Некорректный JSON. Проверьте кавычки, запятые и скобки.'); }
    if (!Array.isArray(json?.answers)) throw new Error('Укажите массив answers.');
    if (!json.answers.length) throw new Error('В JSON нет ответов для поиска.');
    return json.answers.map((item, index) => {
      const { question, answer } = item ?? {};
      if (typeof question !== 'string' || !question.trim() || !(typeof answer === 'string' ||
          (Array.isArray(answer) && answer.every((item) => typeof item === 'string' && item.trim())) ||
          globalThis.localFieldMatching?.isAnswer(answer))) {
        throw new Error(`Запись №${index + 1}: нужен непустой question и answer в виде строки, массива непустых строк или массива пар left/right.`);
      }
      const type = typeof item.type === 'string' ? item.type.trim().toUpperCase() : item.type;
      if (type !== undefined && !['TEXT', 'CHECKBOX', 'RADIO', 'MATCHING'].includes(type)) {
        throw new Error(`Запись №${index + 1}: необязательный type должен быть TEXT, CHECKBOX, RADIO или MATCHING.`);
      }
      return { question, answer, type };
    });
  }

  function render({ rows }) {
    get('results').replaceChildren(...rows.map(({ question, answer, fieldLabel, status, confidence, type, options, warning, optionMatch, execution, pairs }) => {
      const item = document.createElement('li');
      item.textContent = `Вопрос: ${question}\nОтвет: ${JSON.stringify(answer)}\n${type ?? '—'} · ${fieldLabel ?? 'Поле не определено'}\nУверенность: ${confidence}${optionMatch ? `\nСовпадение варианта: ${optionMatch.toLowerCase()}.` : ''}\n${status}${warning ? `\nПредупреждение: ${warning}` : ''}`;
      if (pairs) {
        const header = make('tr', {}, ...['Левый элемент', 'Правый элемент', 'Статус'].map((label) => make('th', { scope: 'col' }, label)));
        const body = make('tbody', {}, ...pairs.map(({ left, right, status, calibrationStatus }) =>
          make('tr', {}, make('td', {}, left ?? '—'), make('td', {}, right ?? '—'), make('td', {}, calibrationStatus ? `${status}. Калибровка: ${calibrationStatus}` : status))));
        item.append(make('table', {}, make('thead', {}, header), body));
      }
      if (options) {
        const list = document.createElement('ul');
        for (const { label, checked, target, safe } of options) {
          const option = document.createElement('li');
          option.textContent = `${label || '(нет подписи)'} — ${checked == null ? 'состояние не подтверждено' : checked ? 'выбран' : 'не выбран'}` +
            (!execution && confidence === 'Высокая' ? ` → ${target ? 'выбрать / оставить выбранным' : 'не выбирать / снять'}` : '') +
            (safe ? '' : ' (недоступен)');
          list.append(option);
        }
        item.append(list);
      }
      return item;
    }));
  }

  function diagnostics(data, result) {
    const section = get('diagnostic-result');
    section.hidden = !data;
    section.replaceChildren();
    if (!data) return;
    const heading = document.createElement('p');
    heading.textContent = `DOM: input — ${data.inputs}, textarea — ${data.textareas}, пропущено — ${data.skipped}. Не видно: ${data.details.filter(({ shown }) => !shown).length}. iframe/frame: ${data.frames}, открытые Shadow DOM: ${data.openShadowHosts} (не сканируются).`;
    const reading = make('h3', {}, '1. Обнаружение и чтение');
    heading.textContent = `Найдено input: ${data.inputs}. Уникальных вариантов выбора: ${data.uniqueOptions}. Точек Matching: ${data.matchingPoints}. Групп выбора: ${data.groups.length}. ` + heading.textContent;
    const groups = make('ul');
    data.groups.forEach(({ type, options, questions, issues }, index) => {
      groups.append(make('li', {}, `Группа ${index + 1}: ${type}, вариантов: ${options}. Вопрос из JSON: ${questions.join(' / ') || 'не найден'}.` +
        (issues.length ? ` Проверка группы: ${issues.join('; ')}.` : '')));
    });
    for (const { question, left, right, labels, links, interaction, error } of data.matchingWidgets) {
      groups.append(make('li', {}, `Matching: ${question || 'вопрос не определён'}. Точек слева: ${left}, справа: ${right}, подписей: ${labels}. Существующих соединений: ${links ?? 'не удалось проверить'}. Способ взаимодействия: ${interaction ?? 'не подтверждён'}. ${error ?? ''}`));
    }
    const preparation = make('h3', {}, '2. Подготовка действия');
    const actions = make('ul');
    for (const row of result.rows) {
      actions.append(make('li', {}, `${row.question} — ${row.exactCount == null ? '' : `точных вариантов: ${row.exactCount}. `}` +
        `Можно выполнить: ${row.prepared ? 'да' : 'нет'}. ${row.matchingProgress ? `Сопоставлено пар: ${row.matchingProgress.matched}. Подготовлено новых соединений: ${row.matchingProgress.prepared}. ` : ''}${row.execution ? '' : row.status}`));
    }
    const execution = make('h3', {}, '3. Выполнение');
    const outcomes = make('ul');
    for (const row of result.rows) outcomes.append(make('li', {}, `${row.question} — ${row.execution ?? (result.filled == null && row.prepared ? 'ожидает подтверждения' : 'действие не выполнялось')}.${row.matchingProgress ? ` Создано и подтверждено соединений: ${row.matchingProgress.created}.` : ''}`));
    const list = document.createElement('ul');
    for (const { index, type, declaredType, placeholder, ariaLabel, context, reason, input } of data.details) {
      const item = document.createElement('li');
      item.textContent = `№${index} ${type}${type.startsWith('input/') && declaredType === null ? ' (без type)' : ''}: ${reason}\nplaceholder: ${placeholder ?? '—'} · aria-label: ${ariaLabel ?? '—'}\nКонтекст: ${context.join(' | ') || '—'}`;
      if (input) {
        const yn = (value) => value ? 'да' : 'нет';
        const visual = (v) => `видим: ${yn(v.shown)}, прямоугольник: ${yn(v.hasRect)} (${Math.round(v.width)}×${Math.round(v.height)}), display=${v.display}, visibility=${v.visibility}, opacity=${v.opacity}, clip=${v.clip}, clip-path=${v.clipPath}, position=${v.position}, offsetParent: ${yn(v.offsetParent)}, pointer-events=${v.pointerEvents}`;
        item.textContent += `\nname=${JSON.stringify(input.name)}, id=${JSON.stringify(input.id)}, checked: ${yn(input.checked)}, disabled: ${yn(input.disabled)} (эффективно: ${yn(input.effectivelyDisabled)})`;
        if (input.point) {
          const rect = (value) => value ? [value.x, value.y, value.width, value.height].map(Math.round).join(', ') : '—';
          const { side, parents, label, inputRect, labelRect, inlineHandlers } = input.point;
          item.textContent += `\nMatching: ${side === 'left' ? 'слева' : 'справа'}, value=${JSON.stringify(input.value)}, подпись: ${label}. ` +
            `Предки: ${parents.join(' → ')}. Input (x, y, ширина, высота): ${rect(inputRect)}. Label: ${rect(labelRect)}. ` +
            `Обработчики в HTML-атрибутах: ${inlineHandlers.join(', ') || 'не видны'} (это не проверка JS-подписок).`;
        }
        if (input.visual) item.textContent += `\nInput ${visual(input.visual)}`;
        item.textContent += `\nLabel найден: ${yn(input.labels.length)}`;
        for (const label of input.labels) item.textContent += `\nLabel «${label.text}»: ${visual(label)}`;
      }
      list.append(item);
    }
    section.append(reading, heading, groups, preparation, actions, execution, outcomes,
      make('details', {}, make('summary', {}, 'Подробности DOM'), list));
  }

  function highlights() {
    const marks = get('marks');
    marks.replaceChildren();
    if (!opened || box.hidden || get('fill').hidden || (token == null && !lessonPoints.length)) return;
    for (const el of lessonPoints.length ? lessonPoints : engine.targets(token)) {
      if (!el.isConnected) continue;
      const { x, y, width, height } = el.getBoundingClientRect();
      if (!width || !height || x + width < 0 || y + height < 0 || x > innerWidth || y > innerHeight) continue;
      const mark = document.createElement('div');
      mark.className = 'mark';
      if (lessonPoints.length) {
        mark.dataset.lessonPoint = el === activeLessonPoint ? 'current' : 'next';
        mark.style.borderColor = el === activeLessonPoint ? '#dd5800' : '#197d55';
      }
      Object.assign(mark.style, { left: `${x - 3}px`, top: `${y - 3}px`, width: `${width + 6}px`, height: `${height + 6}px` });
      marks.append(mark);
    }
  }
  let raf;
  function scheduleHighlights() {
    if (!raf) raf = requestAnimationFrame(() => { raf = null; highlights(); });
  }
  function clear() {
    lesson?.abort();
    teachToken = undefined;
    get('teach').hidden = !lesson;
    engine.clear();
    token = undefined;
    confirm.disabled = true;
    get('results').replaceChildren();
    get('status').textContent = '';
    previewDiagnostics = undefined;
    diagnostics(null);
    highlights();
  }
  input.addEventListener('input', clear);
  get('scan').addEventListener('click', () => {
    clear();
    try {
      const answers = parseAnswers(input.value);
      const scanToken = crypto.randomUUID();
      const result = engine.scan(answers, scanToken, get('diagnostic').checked);
      render(result);
      previewDiagnostics = result.diagnostics;
      diagnostics(previewDiagnostics, result);
      get('status').textContent = `Доступных элементов: ${result.found}. Сопоставлено: ${result.matched}. Неоднозначно: ${result.ambiguous}. Готово: ${result.ready}.`;
      teachToken = result.teachable ? scanToken : undefined;
      get('teach').hidden = !teachToken;
      if (result.ready) token = scanToken;
      else get('status').textContent += ' Если задание загружается, повторите поиск.';
      confirm.disabled = !token;
      highlights();
    } catch (error) { get('status').textContent = error.message || 'Ошибка поиска'; }
  });
  get('teach').addEventListener('click', async () => {
    if (lesson) { lesson.abort(); return; }
    if (!teachToken) return;
    const controller = new AbortController();
    lesson = controller;
    const id = teachToken;
    teachToken = token = undefined;
    confirm.disabled = true;
    input.disabled = get('scan').disabled = true;
    get('teach').textContent = 'Отменить ручной пример';
    highlights();
    let passed = false;
    const show = (message, points = [], active) => {
      get('status').textContent = message;
      lessonPoints = points; activeLessonPoint = active;
      highlights();
    };
    try {
      const error = await engine.teach(id, { abort: controller.signal, show });
      passed = !error && !controller.signal.aborted;
      if (opened && !passed) show(error || 'Ручной пример отменён.');
    } catch {
      if (opened) show('Не удалось проверить ручной пример. Автоматизация не включена.');
    } finally {
      lesson = undefined;
      get('teach').hidden = true;
      get('teach').textContent = 'Показать ручной пример';
      input.disabled = get('scan').disabled = false;
      lessonPoints = []; activeLessonPoint = undefined;
      highlights();
      if (passed && opened) {
        get('scan').click();
        get('status').textContent = `Ручной пример проверен. ${get('status').textContent}`;
      }
    }
  });
  confirm.addEventListener('click', async () => {
    if (!token) return;
    const id = token;
    token = undefined;
    confirm.disabled = true;
    highlights();
    input.disabled = get('scan').disabled = true;
    get('status').textContent = 'Выполняется выбор и проверка состояния…';
    try {
      const result = await engine.fill(id);
      if (!opened) return;
      if (!result) throw new Error('Предпросмотр устарел. Повторите поиск.');
      render(result);
      diagnostics(previewDiagnostics, result);
      get('status').textContent = `Заполнено заданий: ${result.filled}. Не заполнено: ${result.rows.length - result.filled}.`;
    } catch {
      if (opened) get('status').textContent = 'Не удалось завершить заполнение. Проверьте страницу и повторите поиск.';
    } finally {
      input.disabled = get('scan').disabled = false;
    }
  });

  function position(x, y) {
    const { width, height } = box.getBoundingClientRect();
    Object.assign(box.style, { left: `${Math.max(0, Math.min(x, innerWidth - width))}px`,
      top: `${Math.max(0, Math.min(y, innerHeight - height))}px`, right: 'auto', bottom: 'auto' });
  }
  function fit() {
    if (!box.hidden && box.style.left) {
      const rect = box.getBoundingClientRect();
      position(rect.x, rect.y);
    }
    scheduleHighlights();
  }
  const handle = get('heading');
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const { x, y } = box.getBoundingClientRect();
    drag = { id: event.pointerId, dx: event.clientX - x, dy: event.clientY - y };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (event.pointerId === drag?.id) position(event.clientX - drag.dx, event.clientY - drag.dy);
  });
  handle.addEventListener('lostpointercapture', () => { drag = undefined; });
  get('minimize').addEventListener('click', () => {
    box.hidden = true;
    compact.hidden = false;
    compact.focus();
    highlights();
  });
  compact.addEventListener('click', () => { open(); (get('fill').hidden ? get('help-tab') : input).focus(); });

  function ensureAttached() {
    if (opened && document.documentElement && host.parentNode !== document.documentElement) {
      document.documentElement.append(host);
      observer.disconnect();
      observer.observe(document, { childList: true });
      observer.observe(document.documentElement, { childList: true });
    }
  }
  const observer = new MutationObserver(ensureAttached);
  const sizeObserver = new ResizeObserver(fit);
  function open() {
    box.hidden = false;
    compact.hidden = true;
    if (!opened) {
      opened = true;
      ensureAttached();
      sizeObserver.observe(box);
      window.addEventListener('resize', fit);
      window.addEventListener('scroll', scheduleHighlights, true);
    }
    fit();
  }
  get('close').addEventListener('click', () => {
    opened = false;
    observer.disconnect();
    sizeObserver.disconnect();
    window.removeEventListener('resize', fit);
    window.removeEventListener('scroll', scheduleHighlights, true);
    clear();
    input.value = '';
    get('copy-status').textContent = '';
    selectTab(false);
    host.remove();
    globalThis.chrome?.runtime?.sendMessage({ action: 'local-field-filler-close' })?.catch(() => {});
  });
  globalThis.localFieldPanel = { open };
  open();
})();
