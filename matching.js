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
  const wait = () => new Promise((resolve) => setTimeout(resolve, 25));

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
    const stores = [...root.children].filter((el) => el.matches('svg[role="group"], svg[role="img"]') &&
      /^(?:линии(?: соединения)?|соединения|connections|matching lines)$/iu.test(resolveText(refs(el, 'aria-labelledby')) || el.getAttribute('aria-label')?.trim() || ''));
    const surfaces = [...root.children].filter((el) => el.matches('svg, canvas'));
    if (stores.length !== 1 && (!passiveQuestion || surfaces.length !== 1)) return null;
    const question = passiveQuestion || resolveText(refs(root, 'aria-labelledby'));
    if (!question) return null;
    const store = stores[0] ?? surfaces[0];
    const toPoint = (el) => {
      const labels = [...el.labels].filter((label) => label.control === el && visible(label) &&
        !label.closest('a, button, [role="button"], [inert], [aria-disabled="true"]') && getComputedStyle(label).pointerEvents !== 'none');
      const activator = labels.length === 1 ? labels[0] : null;
      const label = activator ? accessibleName(activator) : '';
      return { el, activator, id: el.id, label, labelId: activator?.id,
        enabled: Boolean(activator && !el.matches(':disabled, [readonly]') && !el.closest('[inert], [aria-disabled="true"]')) };
    };
    const [left, right] = order.map((index) => [...columns[index].querySelectorAll(checkbox)].map(toPoint));
    const widget = { root, question, left, right, store, mode: 'checkbox-labels' };
    const fail = (error) => ({ ...widget, error });
    if (passiveQuestion) return fail('Найдены колонки с точками, но способ взаимодействия или состояние линий не подтверждены; нужен адаптер для этой разметки');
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
    const links = [...store.children].filter((edge) => !edge.matches('title, desc, defs')).map((edge) => {
      const ids = refs(edge, 'aria-labelledby');
      return {
        left: edge.matches('line, path') && ids.length === 2 ? left.find(({ labelId }) => labelId === ids[0])?.id : null,
        right: edge.matches('line, path') && ids.length === 2 ? right.find(({ labelId }) => labelId === ids[1])?.id : null,
      };
    });
    if (links.some(({ left, right }) => !left || !right) || new Set(links.map(({ left }) => left)).size !== links.length ||
        new Set(links.map(({ right }) => right)).size !== links.length) return fail('Линии SVG не указывают однозначно на подписи своих концов');
    if (points.some(({ el }) => el.indeterminate)) return fail('Состояние одной из точек не определено');
    return { ...widget, links, busy: points.filter(({ el }) => el.checked).map(({ id }) => id) };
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
      if (candidate && rows.some(({ answer }) => answer.some(({ left, right }) =>
        candidate.left.some(({ label }) => normalize(label) === normalize(left)) &&
        candidate.right.some(({ label }) => normalize(label) === normalize(right))))) passive.push(candidate);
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
    return { root, question, left, right, links, busy, store: stores[0] };
  }

  function prepare(widget, answer, normalize) {
    if (widget.error) return { error: widget.error, pairs: answer.map((pair) => ({ ...pair, status: 'Не проверено' })) };
    const pairs = answer.map(({ left, right }) => {
      const l = widget.left.filter(({ label }) => normalize(label) === normalize(left));
      const r = widget.right.filter(({ label }) => normalize(label) === normalize(right));
      const pair = { left, right, l: l[0], r: r[0], status: 'Найдено' };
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
    return { ...widget, pairs, error };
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
    const current = () => plan.mode === 'checkbox-labels' ?
      readCheckboxWidget(plan.root, visible) ?? { error: 'Виджет изменился' } : read(plan.root, visible);
    const click = (point) => HTMLElement.prototype.click.call(point.activator ?? point.el);
    for (const pair of plan.pairs) {
      if (!same(current(), expected)) return 'Задание или его линии изменились. Повторите поиск.';
      if (pair.status === 'Уже соединено') continue;
      click(pair.l);
      await wait();
      if (!same(current(), expected, [pair.l.id])) {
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

  globalThis.localFieldMatching = { isAnswer, discover, prepare, apply };
})();
