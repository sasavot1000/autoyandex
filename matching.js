(() => {
  if (globalThis.localFieldMatching) return;
  // Explicit widget contract: HTML buttons drive the site, and the site publishes
  // its actual links as DOM/SVG edges. Never infer a gesture from coordinates or draw links ourselves.
  const selector = '[data-matching]';
  const semanticRoot = 'section[aria-labelledby], article[aria-labelledby], [role="group"][aria-labelledby]';
  const checkbox = 'input[type="checkbox" i]';
  const refs = (el, attr) => (el.getAttribute(attr) ?? '').trim().split(/\s+/).filter(Boolean);
  const resolveText = (ids) => ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? '').filter(Boolean).join(' ');
  const isPair = (value) => value && typeof value === 'object' && !Array.isArray(value) &&
    ['left', 'right'].every((key) => typeof value[key] === 'string' && value[key].trim());
  const isAnswer = (value) => Array.isArray(value) && value.length > 0 && value.every(isPair);
  const accessibleName = (el) => (el.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/)
    .filter(Boolean).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').filter(Boolean).join(' ') ||
    el.getAttribute('aria-label')?.trim() || (el.innerText ?? el.textContent).trim();
  const taught = new WeakMap();
  const wait = () => new Promise((resolve) => setTimeout(resolve, 25));

  const scopeBoundary = 'article, section, form, [role="region"], [role="article"]';
  const pageBoundary = 'html, body, main, [role="main"]';
  const namedStore = (el) => el.matches('svg[role="group"], svg[role="img"]') &&
    /^(?:линии(?: соединения)?|соединения|connections|matching lines)$/iu.test(resolveText(refs(el, 'aria-labelledby')) || el.getAttribute('aria-label')?.trim() || '');

  function checkboxPoint(el, visible) {
    const labels = [...el.labels].filter((label) => label.control === el && visible(label));
    const labelNode = labels.length === 1 ? labels[0] : null;
    const activator = labelNode && !labelNode.closest('a, button, [role="button"], [inert], [aria-disabled="true"]') &&
      getComputedStyle(labelNode).pointerEvents !== 'none' ? labelNode : null;
    return { el, activator, labelNode, id: el.id, label: labelNode ? accessibleName(labelNode) : '', labelId: labelNode?.id,
      enabled: Boolean(activator && !el.matches(':disabled, [readonly]') && !el.closest('[inert], [aria-disabled="true"]')) };
  }

  function readCheckboxWidget(root, visible, passiveQuestion = '') {
    if (!root.isConnected || (!passiveQuestion && !root.matches(semanticRoot)) || root.closest(selector)) return null;
    const columns = [...root.children].filter((el) => (passiveQuestion || el.matches('fieldset, [role="group"]')) && el.querySelector(checkbox));
    if (columns.length !== 2) return null;
    if (columns.some((col) => col.querySelector('article, [role="region"], input:not([type="checkbox"]), select, textarea'))) return null;
    const inputs = columns.flatMap((col) => [...col.querySelectorAll(checkbox)]);
    if (inputs.length !== root.querySelectorAll(checkbox).length) return null;
    // Geometry identifies the columns only. It is never used as a click destination.
    const columnRects = columns.map((el) => el.getBoundingClientRect());
    if (columnRects.some(({ width, height }) => !width || !height)) return null;
    const order = columnRects[0].right < columnRects[1].left ? [0, 1] :
      columnRects[1].right < columnRects[0].left ? [1, 0] : null;
    if (!order || Math.max(...columnRects.map(({ top }) => top)) >= Math.min(...columnRects.map(({ bottom }) => bottom))) return null;
    const stores = [...root.children].filter(namedStore);
    const surfaces = [...root.children].filter((el) => el.matches('svg, canvas'));
    if (stores.length !== 1 && (!passiveQuestion || surfaces.length !== 1)) return null;
    const question = passiveQuestion || resolveText(refs(root, 'aria-labelledby'));
    if (!question) return null;
    const store = stores[0] ?? surfaces[0];
    const [left, right] = order.map((index) => [...columns[index].querySelectorAll(checkbox)].map((el) => checkboxPoint(el, visible)));
    const widget = { root, question, left, right, store, mode: 'checkbox-labels' };
    if (passiveQuestion) return { ...widget, error: 'Найдены колонки с точками, но способ взаимодействия или состояние линий не подтверждены; нужен адаптер для этой разметки' };
    return readCheckboxState(widget, visible);
  }

  function readCheckboxState(widget, visible) {
    const { root, left, right, store } = widget;
    const fail = (error) => ({ ...widget, error });
    const points = [...left, ...right];
    if (points.some(({ id, label, labelId, el, activator }) => !id || !label || !labelId ||
      document.getElementById(id) !== el || document.getElementById(labelId) !== activator) ||
      new Set(points.map(({ labelId }) => labelId)).size !== points.length ||
      new Set(points.map(({ id }) => id)).size !== points.length) {
      return fail('Границы колонок найдены, но нельзя однозначно связать точки с видимыми label и концами линий');
    }
    const instructions = resolveText(refs(root, 'aria-describedby')).normalize('NFKC').replace(/\s+/gu, ' ').trim();
    if (!/^(?:сначала )?(?:нажмите|нажми) (?:на )?(?:точку|элемент) слева,? затем (?:нажмите |нажми )?(?:на )?(?:точку|элемент) справа[.!]?$/iu.test(instructions) &&
        !/^click (?:the )?left (?:point|item),? then (?:click )?(?:the )?right (?:point|item)[.!]?$/iu.test(instructions)) {
      return fail('Колонки найдены, но инструкция не подтверждает взаимодействие двумя кликами; автоматические жесты отключены');
    }
    widget.interaction = 'Два клика по связанным label';
    const links = [...store.children].filter((edge) => !edge.matches('title, desc, defs')).map((edge) => {
      const ids = refs(edge, 'aria-labelledby');
      const rect = edge.getBoundingClientRect();
      const drawn = edge.matches('line, path') && visible(edge) && (rect.width > 0 || rect.height > 0);
      return {
        left: drawn && ids.length === 2 ? left.find(({ labelId }) => labelId === ids[0])?.id : null,
        right: drawn && ids.length === 2 ? right.find(({ labelId }) => labelId === ids[1])?.id : null,
      };
    });
    if (links.some(({ left, right }) => !left || !right) || new Set(links.map(({ left }) => left)).size !== links.length ||
        new Set(links.map(({ right }) => right)).size !== links.length) return fail('Линии SVG не указывают однозначно на подписи своих концов');
    if (points.some(({ el }) => el.indeterminate)) return fail('Состояние одной из точек не определено');
    return { ...widget, links, busy: points.filter(({ el }) => el.checked).map(({ id }) => id) };
  }

  // Bounded discovery for unmarked layouts. Geometry can verify an observed line, but cannot establish a gesture by itself.
  function readGeometry(root, anchor, visible, answer, normalize) {
    if (!root.isConnected || !root.contains(anchor) || root.matches(pageBoundary) ||
        root.querySelector('input:not([type="checkbox" i]), select, textarea, button, article, section, form, [role="region"]')) return null;
    const leftKeys = new Set(answer.map(({ left }) => normalize(left)));
    const rightKeys = new Set(answer.map(({ right }) => normalize(right)));
    if (answer.length < 2 || leftKeys.size !== answer.length || rightKeys.size !== answer.length ||
        leftKeys.has('') || rightKeys.has('')) return null;
    const points = [...root.querySelectorAll(checkbox)].map((el) => checkboxPoint(el, visible));
    if (points.length < answer.length * 2 || points.length % 2 || points.some(({ labelNode }) => !labelNode || !root.contains(labelNode))) return null;
    const ordered = [...points].sort((a, b) => a.labelNode.getBoundingClientRect().left - b.labelNode.getBoundingClientRect().left);
    const leftSet = new Set(ordered.slice(0, points.length / 2));
    const left = points.filter((point) => leftSet.has(point));
    const right = points.filter((point) => !leftSet.has(point));
    const covers = (side, keys) => {
      const values = new Set(side.map(({ label }) => normalize(label)));
      return values.size === side.length && !values.has('') && [...keys].every((key) => values.has(key));
    };
    if (!covers(left, leftKeys) || !covers(right, rightKeys)) return null;
    const bounds = (items) => items.map(({ labelNode }) => labelNode.getBoundingClientRect());
    const l = bounds(left);
    const r = bounds(right);
    if ([...l, ...r].some(({ width, height }) => !width || !height) ||
        Math.max(...l.map(({ right }) => right)) >= Math.min(...r.map(({ left }) => left)) ||
        Math.max(Math.min(...l.map(({ top }) => top)), Math.min(...r.map(({ top }) => top))) >=
          Math.min(Math.max(...l.map(({ bottom }) => bottom)), Math.max(...r.map(({ bottom }) => bottom)))) return null;
    const stores = [...root.querySelectorAll('svg')].filter(namedStore);
    const widget = { root, question: accessibleName(anchor), anchor, left, right, mode: 'geometry-labels', answer, normalize,
      store: stores.length === 1 ? stores[0] : null };
    const standard = widget.store ? readCheckboxState(widget, visible) : { ...widget,
      error: 'Найдены обе колонки, но нет однозначного DOM-подтверждения линий; автоматическое соединение отключено' };
    if (!standard.error) return standard;
    const storesInGap = [...root.querySelectorAll('svg')].filter((svg) => {
      const box = svg.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.left < Math.max(...l.map(({ right }) => right)) &&
        box.right > Math.min(...r.map(({ left }) => left));
    });
    if (storesInGap.length !== 1 || [...left, ...right].some(({ activator }) => !activator)) return standard;
    const measured = readMeasured({ ...widget, store: storesInGap[0] }, visible);
    if (!measured) return standard;
    const learned = taught.get(root);
    if (learned && samePoints(learned, measured)) return { ...measured, firstObservable: learned.firstObservable, interaction: 'Два клика, подтверждённые ручным примером' };
    return { ...measured, teachable: true, error: 'Точки и SVG найдены. Покажите один ручной пример из JSON, чтобы подтвердить два клика.' };
  }

  function samePoints(a, b) {
    return a.store === b.store && a.question === b.question && ['left', 'right'].every((side) =>
      a[side].length === b[side].length && a[side].every(({ el, activator, label }, i) => {
        const other = b[side][i];
        return el === other.el && activator === other.activator && label === other.label;
      }));
  }

  function readMeasured(widget, visible) {
    const { store } = widget;
    const sides = ['left', 'right'];
    const [left, right] = sides.map((side) => widget[side].map((point, i) => ({ ...point, id: `${side}-${i}` })));
    const points = [...left, ...right];
    if (points.some(({ el }) => el.indeterminate)) return null;
    const nearest = (pos, options) => {
      const close = options.filter(({ activator }) => {
        const box = activator.getBoundingClientRect();
        return pos.x >= box.left - 9 && pos.x <= box.right + 9 && pos.y >= box.top - 9 && pos.y <= box.bottom + 9;
      });
      return close.length === 1 ? close[0].id : null;
    };
    const links = [];
    for (const edge of store.querySelectorAll('line, path')) {
      if (edge.closest('defs, marker, clipPath, mask')) continue;
      if (!visible(edge) || getComputedStyle(edge).stroke === 'none') return null;
      const matrix = edge.getScreenCTM();
      const length = edge.getTotalLength();
      if (!matrix || !(length > 0)) return null;
      const ends = [edge.getPointAtLength(0).matrixTransform(matrix), edge.getPointAtLength(length).matrixTransform(matrix)];
      const forward = { left: nearest(ends[0], left), right: nearest(ends[1], right) };
      const reverse = { left: nearest(ends[1], left), right: nearest(ends[0], right) };
      const matches = [forward, reverse].filter((link) => link.left && link.right);
      if (matches.length !== 1) return null;
      links.push(matches[0]);
    }
    if (store.querySelector('polyline, polygon, use') || new Set(links.map(({ left }) => left)).size !== links.length ||
        new Set(links.map(({ right }) => right)).size !== links.length) return null;
    return { ...widget, left, right, links, busy: points.filter(({ el }) => el.checked).map(({ id }) => id) };
  }

  function calibrationPairs(widget, answer, normalize) {
    const byLabel = (side, value) => widget[side].filter(({ label }) => normalize(label) === normalize(value));
    return answer.map(({ left, right }, index) => {
      const ls = byLabel('left', left), rs = byLabel('right', right);
      const [l] = ls, [r] = rs;
      const occupied = widget.links.filter((link) => link.left === l?.id || link.right === r?.id);
      let reason = '';
      if (ls.length !== 1 || rs.length !== 1) reason = 'Подпись не найдена или повторяется';
      else if (answer.some((other, i) => i !== index && (normalize(left) === normalize(other.left) || normalize(right) === normalize(other.right)))) {
        reason = 'Точка повторяется в JSON';
      } else if (occupied.some((link) => link.left === l.id && link.right === r.id)) reason = 'Пара уже соединена';
      else if (occupied.length) reason = occupied.some((link) => link.left === l.id) ? 'Левая точка уже занята другой линией' : 'Правая точка уже занята другой линией';
      else if (!l.activator?.isConnected || !r.activator?.isConnected) reason = 'Нет доступного пользователю связанного label';
      const auto = Boolean(l?.enabled && r?.enabled);
      return { left, right, l, r, reason, auto, calibrationStatus: reason || (auto ? 'Свободна' :
        'Свободна для ручного примера; программный клик по этой паре заблокирован состоянием input') };
    });
  }

  // A gesture is learned from two trusted user clicks plus the exact change in
  // page-rendered SVG. Merely detecting SVG (or receiving .click()) proves nothing.
  async function learn(widget, visible, signal) {
    const fresh = () => readGeometry(widget.root, widget.anchor, visible, widget.answer, widget.normalize);
    const initial = fresh();
    if (!initial?.teachable || !samePoints(widget, initial) || initial.busy.length) return 'Состояние изменилось. Повторите поиск.';
    const candidates = calibrationPairs(initial, widget.answer, widget.normalize);
    const match = candidates.find(({ reason }) => !reason);
    if (!match) return `Ручной пример недоступен: ${[...new Set(candidates.map(({ reason }) => reason))].join('; ')}.`;
    const keys = initial.links.map(linkKey);
    const equalEdges = (state, expected) => state && samePoints(initial, state) && state.links?.length === expected.length &&
      state.links.every((edge) => expected.includes(linkKey(edge)));
    const click = (point, prompt) => new Promise((resolve) => {
      signal.show(prompt, [match.l.activator, match.r.activator], point.activator);
      const capture = (event) => {
        if (!event.isTrusted || event.target === point.el || !point.activator.contains(event.target)) return;
        finish(true);
      };
      let pointerStart;
      const pointDown = (event) => {
        if (event.isTrusted && event.isPrimary && point.activator.contains(event.target)) pointerStart = event.pointerId;
      };
      const pointUp = (event) => {
        if (point === match.l && event.isTrusted && event.pointerId === pointerStart && match.r.activator.contains(event.target)) {
          finish('drag');
        }
        pointerStart = undefined;
      };
      const finish = (ok) => {
        clearTimeout(timeout);
        widget.root.removeEventListener('pointerdown', pointDown, true);
        widget.root.removeEventListener('pointerup', pointUp, true);
        widget.root.removeEventListener('click', capture, true);
        signal.abort.removeEventListener('abort', stop);
        resolve(ok);
      };
      const stop = () => finish(false);
      const timeout = setTimeout(stop, 45000);
      widget.root.addEventListener('click', capture, true);
      widget.root.addEventListener('pointerdown', pointDown, true);
      widget.root.addEventListener('pointerup', pointUp, true);
      signal.abort.addEventListener('abort', stop, { once: true });
      if (signal.abort.aborted) stop();
    });
    const pairTitle = `Пара: «${match.l.label}» → «${match.r.label}».`;
    const first = await click(match.l, `Нажмите вручную слева: «${match.l.label}». ${pairTitle}`);
    if (first === 'drag') return 'Обнаружено перетаскивание, а не два клика. Этот жест не автоматизируется.';
    if (!first) return 'Ручной пример отменён или не получен. Для этого режима нужны два отдельных клика.';
    await wait();
    const selected = fresh();
    const firstObservable = selected?.busy?.length === 1 && selected.busy[0] === match.l.id;
    if (!equalEdges(selected, keys) || (!firstObservable && selected.busy.length !== 0)) {
      return 'Первый клик не привёл к проверяемому выбору левой точки.';
    }
    if (!await click(match.r, `Теперь нажмите вручную справа: «${match.r.label}». ${pairTitle}`)) return 'Ручной пример отменён или не получен.';
    const expected = [...keys, linkKey({ left: match.l.id, right: match.r.id })];
    for (let attempt = 0; attempt < 12 && !signal.abort.aborted; attempt++) {
      await wait();
      const result = fresh();
      if (equalEdges(result, expected) && !result.busy.length) {
        taught.set(widget.root, { ...initial, firstObservable });
        return null;
      }
    }
    return 'После второго клика нужная SVG-линия не подтверждена. Автоматизация отключена.';
  }

  function discover(visible, answers, normalize) {
    const explicit = [...document.querySelectorAll(selector)].map((el) => read(el, visible));
    const semantic = [...document.querySelectorAll(semanticRoot)].map((el) => readCheckboxWidget(el, visible)).filter(Boolean);
    const known = new Set([...explicit, ...semantic].map(({ root }) => root));
    const passive = [];
    for (const root of document.querySelectorAll('article, section, [role="group"]')) {
      if (known.has(root) || [...known].some((other) => root.contains(other) || other.contains(root))) continue;
      const question = resolveText(refs(root, 'aria-labelledby')) || root.querySelector(':scope > :is(h1,h2,h3,h4,h5,h6)')?.textContent?.trim();
      const rows = answers.filter(({ question: key, answer }) => isAnswer(answer) && question && normalize(key) === normalize(question));
      if (!rows.length) continue;
      const candidate = readCheckboxWidget(root, visible, question);
      if (candidate && rows.some(({ answer }) => answer.every(({ left, right }) =>
        candidate.left.some(({ label }) => normalize(label) === normalize(left)) &&
        candidate.right.some(({ label }) => normalize(label) === normalize(right))))) passive.push(candidate);
    }
    for (const { question, answer } of answers.filter(({ answer }) => isAnswer(answer))) {
      const key = normalize(question);
      if (!key) continue;
      const anchors = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,legend,[role="heading"],span,div')].filter((el) =>
        el.textContent.length <= 1200 && normalize(el.textContent) === key && !el.querySelector('input, button, label') && visible(el) &&
        ![...el.children].some((child) => normalize(child.textContent) === key && visible(child)));
      for (const anchor of anchors) {
        if ([...known].some((root) => root.contains(anchor))) continue;
        for (let root = anchor.parentElement, depth = 0; root && depth < 8 && !root.matches(pageBoundary); root = root.parentElement, depth++) {
          if ([...known].some((other) => root.contains(other))) break;
          const candidate = readGeometry(root, anchor, visible, answer, normalize);
          if (candidate) {
            const overlap = passive.findIndex(({ root: other }) => other.contains(root) || root.contains(other));
            if (overlap < 0) passive.push(candidate);
            else if (passive[overlap].root === root && passive[overlap].question === candidate.question &&
                     (candidate.teachable || !candidate.error)) passive[overlap] = candidate;
            break;
          }
          if (root.matches(scopeBoundary)) break;
        }
      }
    }
    return [...explicit, ...semantic, ...passive];
  }

  function read(root, visible) {
    const questionNode = root.querySelector(':scope > [data-matching-question]');
    const question = questionNode ? accessibleName(questionNode) :
      (root.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '').filter(Boolean).join(' ') ||
      root.getAttribute('aria-label')?.trim() || '';
    const fail = (error) => ({ root, question, error });
    if (!root.isConnected || root.dataset.matching !== 'click' || root.querySelector(selector) ||
        !question) {
      return fail('Не подтверждены границы или способ активации Matching');
    }
    const columns = ['left', 'right'].map((side) => [...root.querySelectorAll(`:scope > [data-matching-column="${side}"]`)]);
    const stores = root.querySelectorAll(':scope > [data-matching-links]');
    if (columns.some((col) => col.length !== 1) || stores.length !== 1) return fail('Не найдены две отдельные колонки или DOM-состояние линий');
    const [left, right] = columns.map(([column]) => [...column.querySelectorAll('[data-matching-point]')].map((el) => ({
      el, id: el.dataset.matchingPoint, label: accessibleName(el), pressed: el.getAttribute('aria-pressed'),
      enabled: el.matches('button[type="button"]:not(:disabled)') &&
        !el.closest('a, [aria-disabled="true"], [inert]') && visible(el) && getComputedStyle(el).pointerEvents !== 'none',
    })));
    const points = [...left, ...right];
    if (!left.length || !right.length || points.some(({ id, label, el }) => !id || !label ||
        !el.matches('button[type="button"]')) || new Set(points.map(({ id }) => id)).size !== points.length ||
        left.some(({ pressed }) => !['true', 'false'].includes(pressed))) return fail('Некорректные или неоднозначные точки соединения');
    const links = [...stores[0].children].map((el) => ({ left: el.getAttribute('data-from'), right: el.getAttribute('data-to') }));
    const busy = left.filter(({ pressed }) => pressed === 'true').map(({ id }) => id);
    if (links.some((link) => !left.some(({ id }) => id === link.left) || !right.some(({ id }) => id === link.right)) ||
        new Set(links.map((link) => link.left)).size !== links.length || new Set(links.map((link) => link.right)).size !== links.length) {
      return fail('Нельзя однозначно прочитать существующие линии');
    }
    return { root, question, left, right, links, busy, store: stores[0], interaction: 'Два клика по кнопкам' };
  }

  function prepare(widget, answer, normalize) {
    const candidates = widget.teachable ? calibrationPairs(widget, answer, normalize) : [];
    if (widget.error) return { error: widget.error, canTeach: candidates.some(({ reason }) => !reason) && !widget.busy?.length, pairs: answer.map((pair, index) => {
      const found = ['left', 'right'].every((side) => widget[side]?.filter(({ label }) => normalize(label) === normalize(pair[side])).length === 1);
      return { ...pair, found, calibrationStatus: candidates[index]?.calibrationStatus, status: found ? 'Точки найдены; действие не подтверждено' : 'Не найдено однозначно' };
    }) };
    const pairs = answer.map(({ left, right }) => {
      const l = widget.left.filter(({ label }) => normalize(label) === normalize(left));
      const r = widget.right.filter(({ label }) => normalize(label) === normalize(right));
      const pair = { left, right, l: l[0], r: r[0], found: l.length === 1 && r.length === 1, status: 'Найдено' };
      if (!normalize(left) || !normalize(right) || l.length !== 1 || r.length !== 1) pair.status = 'Нет точного или однозначного совпадения';
      else {
        const related = widget.links.filter((link) => link.left === pair.l.id || link.right === pair.r.id);
        if (related.some((link) => link.left === pair.l.id && link.right === pair.r.id)) pair.status = 'Уже соединено';
        else if (related.length) pair.status = 'Точка уже занята другой линией';
        else if (!pair.l.enabled || !pair.r.enabled) pair.status = 'Точка недоступна';
      }
      return pair;
    });
    for (const pair of pairs) {
      if (pairs.some((other) => other !== pair && (normalize(other.left) === normalize(pair.left) || normalize(other.right) === normalize(pair.right)))) {
        pair.status = 'Точка повторяется в JSON';
      }
    }
    const error = widget.busy.length ? 'В задании уже начато незавершённое соединение' :
      pairs.some(({ status }) => !['Найдено', 'Уже соединено'].includes(status)) ? 'Не все пары однозначны и доступны. Задание пропущено целиком.' : '';
    return { ...widget, pairs, error, workCount: error ? 0 : pairs.filter(({ status }) => status === 'Найдено').length };
  }

  const linkKey = ({ left, right }) => JSON.stringify([left, right]);
  async function apply(plan, visible) {
    let expected = plan.links.map(linkKey);
    const same = (state, links, active = []) => !state.error && state.question === plan.question && state.store === plan.store &&
      ['left', 'right'].every((side) => state[side].length === plan[side].length && state[side].every((point, i) => {
        const original = plan[side][i];
        const linked = state.links.some((link) => link[side] === point.id);
        return point.el === original.el && point.activator === original.activator && point.id === original.id && point.label === original.label &&
          (linked || point.enabled === original.enabled);
      })) && state.links.length === links.length && state.links.every((link) => links.includes(linkKey(link))) &&
      state.busy.length === active.length && state.busy.every((id) => active.includes(id));
    const current = () => (plan.mode === 'geometry-labels' ? readGeometry(plan.root, plan.anchor, visible, plan.answer, plan.normalize) :
      plan.mode === 'checkbox-labels' ? readCheckboxWidget(plan.root, visible) : read(plan.root, visible)) ?? { error: 'Виджет изменился' };
    const click = (point) => HTMLElement.prototype.click.call(point.activator ?? point.el);
    for (const pair of plan.pairs) {
      if (!same(current(), expected)) return 'Задание или его линии изменились. Повторите поиск.';
      if (pair.status === 'Уже соединено') continue;
      click(pair.l);
      await wait();
      if (!same(current(), expected, plan.firstObservable === false ? [] : [pair.l.id])) {
        pair.status = 'Активация первой точки не подтверждена';
        return 'Сайт не подтвердил выбор первой точки; дальнейшие клики отменены.';
      }
      click(pair.r);
      const next = [...expected, linkKey({ left: pair.l.id, right: pair.r.id })];
      let verified = false;
      for (let attempt = 0; attempt < 6 && !verified; attempt++) {
        await wait();
        verified = same(current(), next);
      }
      if (!verified) {
        pair.status = 'Линия не подтверждена';
        return 'Сайт не подтвердил линию. Возможно, он отклоняет программные события; продолжение отменено.';
      }
      expected = next;
      pair.status = 'Соединено · подтверждено DOM';
    }
    return null;
  }

  globalThis.localFieldMatching = { isAnswer, discover, prepare, apply, learn };
})();
