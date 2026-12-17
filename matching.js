(() => {
  if (globalThis.localFieldMatching) return;
  // Explicit widget contract: HTML buttons drive the site, and the site publishes
  // its actual links as DOM/SVG edges. Never infer a gesture from coordinates or draw links ourselves.
  const selector = '[data-matching]';
  const isPair = (value) => value && typeof value === 'object' && !Array.isArray(value) &&
    ['left', 'right'].every((key) => typeof value[key] === 'string' && value[key].trim());
  const isAnswer = (value) => Array.isArray(value) && value.length > 0 && value.every(isPair);
  const accessibleName = (el) => (el.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/)
    .filter(Boolean).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').filter(Boolean).join(' ') ||
    el.getAttribute('aria-label')?.trim() || (el.innerText ?? el.textContent).trim();
  const wait = () => new Promise((resolve) => setTimeout(resolve, 25));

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
        return point.el === original.el && point.id === original.id && point.label === original.label &&
          (linked || point.enabled === original.enabled);
      })) && state.links.length === links.length && state.links.every((link) => links.includes(linkKey(link))) &&
      state.busy.length === active.length && state.busy.every((id) => active.includes(id));
    const current = () => read(plan.root, visible);
    const click = (point) => HTMLElement.prototype.click.call(point.el);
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

  globalThis.localFieldMatching = { selector, isAnswer, read, prepare, apply };
})();
