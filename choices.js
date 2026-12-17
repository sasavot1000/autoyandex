(() => {
  if (globalThis.localAnswerChoices) return;
  const selector = 'input[type="checkbox" i], input[type="radio" i], [role="checkbox"], [role="radio"]';
  const semantic = 'fieldset, [role="group"], [role="radiogroup"]';
  const native = (el) => el.matches('input[type="checkbox" i], input[type="radio" i]');
  const kind = (el) => (native(el) ? el.type : el.getAttribute('role')).toUpperCase();
  function state(el) {
    if (native(el)) return el.indeterminate ? null : el.checked;
    const value = el.getAttribute('aria-checked');
    return value === 'true' ? true : value === 'false' ? false : null;
  }
  const text = (el) => (el?.innerText ?? el?.textContent ?? '').trim();
  const references = (el) => (el.getAttribute('aria-labelledby') ?? '').split(/\s+/)
    .filter(Boolean).map((id) => text(document.getElementById(id))).filter(Boolean).join(' ');

  function optionLabel(el, visible) {
    const explicit = references(el) || el.getAttribute('aria-label')?.trim() ||
      Array.from(el.labels ?? [], text).filter(Boolean).join(' ');
    if (explicit) return explicit;
    if (!native(el)) return text(el);
    const adjacent = [el.previousElementSibling, el.nextElementSibling].filter((item) =>
      item?.matches('label:not([for])') && !item.querySelector('input, button, [role]') && visible(item) &&
      [item.previousElementSibling, item.nextElementSibling].filter((node) => node?.matches(selector)).length === 1);
    return adjacent.length === 1 ? text(adjacent[0]) : '';
  }

  function visual(el, visible) {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const hasRect = el.getClientRects().length > 0 && rect.width > 0 && rect.height > 0;
    const clipEdges = /^rect\(([^)]+)\)$/.exec(style.clip)?.[1].split(/[,\s]+/).map(parseFloat);
    const clipped = (clipEdges?.length === 4 && (clipEdges[1] <= clipEdges[3] || clipEdges[2] <= clipEdges[0])) ||
      /^inset\((?:50%|100%)\)$/.test(style.clipPath);
    const shown = hasRect && !clipped && visible(el);
    return { shown, hasRect, width: rect.width, height: rect.height, display: style.display,
      visibility: style.visibility, opacity: style.opacity, clip: style.clip, clipPath: style.clipPath,
      position: style.position, offsetParent: el.offsetParent !== null, pointerEvents: style.pointerEvents };
  }

  const blocked = (el) => el.matches(':disabled, [readonly]') ||
    el.closest('[inert], [aria-disabled="true"], [aria-readonly="true"]');

  function inspect(el, visible) {
    const inputVisual = visual(el, visible);
    // HTMLLabelElement.control is the browser's association, including implicit wrapping labels.
    // A nearby unbound label can supply text, but cannot make a hidden input actionable.
    const labels = Array.from(el.labels ?? []).filter((label) => label.control === el).map((el) => ({
      el, text: text(el), ...visual(el, visible), blocked: Boolean(blocked(el)),
    }));
    const usableLabels = labels.filter(({ shown, blocked, pointerEvents, text }) =>
      shown && !blocked && pointerEvents !== 'none' && text);
    const proxy = usableLabels[0]?.el;
    const self = inputVisual.shown && inputVisual.pointerEvents !== 'none';
    let reason = '';
    if (!el.isConnected) reason = 'Элемент больше не в DOM';
    else if (blocked(el)) reason = 'Элемент или предок отключён, только для чтения или inert';
    else if (state(el) == null) reason = 'Состояние не двоичное (mixed или неизвестно)';
    else if (native(el)) {
      if (!self && !proxy) reason = labels.length ? 'Input скрыт или неинтерактивен; связанный label тоже недоступен' :
        'Input скрыт или неинтерактивен; связанного HTML label нет';
      else if (!self && new Set(usableLabels.map(({ text }) => text)).size > 1) reason = 'У видимых label разные подписи';
    } else if (!self || !el.matches('button[type="button" i], div[tabindex], span[tabindex]') ||
        el.isContentEditable || el.closest('a, label, [contenteditable="true"]') ||
        el.querySelector('input, button, select, textarea, a, [role="checkbox"], [role="radio"], [contenteditable]') ||
        el.parentElement?.closest('button, [role="checkbox"], [role="radio"]')) {
      reason = 'ARIA-виджет скрыт или не подтверждена его интерактивность';
    }
    const label = !self && proxy ? text(proxy) : optionLabel(el, visible);
    return { el, label, checked: state(el), safe: !reason, viaLabel: !self && Boolean(proxy),
      targetElement: !self && proxy ? proxy : el, reason, inputVisual, labels };
  }

  function prompts(group, visible) {
    const legend = Array.from(group.children).find((el) => el.localName === 'legend' && visible(el));
    const options = Array.from(group.querySelectorAll(selector));
    const first = options[0];
    const clean = (el) => !el.matches(`${selector}, label, button, script, style`) &&
      !el.querySelector(`${selector}, label, input, button`) && visible(el);
    const explicit = references(group) || group.getAttribute('aria-label')?.trim() || text(legend);
    if (explicit) return [explicit];
    let branch = first;
    let nearby = [];
    while (branch && branch !== group) {
      let sibling = branch.previousElementSibling;
      const blocks = [];
      while (sibling && blocks.length < 6 && clean(sibling)) {
        const value = text(sibling);
        if (value) blocks.unshift(value);
        sibling = sibling.previousElementSibling;
      }
      if (blocks.length) nearby = [...blocks, ...nearby];
      branch = branch.parentElement;
    }
    if (!nearby.length && group.matches(semantic) && group.parentElement &&
        !group.parentElement.matches('main, body, html, form') &&
        group.parentElement.querySelectorAll(semantic).length === 1) {
      for (let el = group.previousElementSibling; el && nearby.length < 6 && clean(el); el = el.previousElementSibling) {
        if (text(el)) nearby.unshift(text(el));
      }
    }
    // Exact normalized suffixes allow a separate heading, description and final question.
    return nearby.slice(-6).map((_, i, blocks) => blocks.slice(i).join(' '));
  }

  function groups(normalize, visible) {
    const all = Array.from(document.querySelectorAll(selector));
    const map = new Map();
    for (const el of all) {
      let root = el.closest(semantic);
      if (!root) {
        let parent = el.parentElement;
        for (let depth = 0; parent && depth < 7; depth++, parent = parent.parentElement) {
          if (parent.matches('main, body, html, form') || parent.querySelector(semantic)) break;
          if (prompts(parent, visible).length) { root = parent; break; }
        }
      }
      if (root) {
        if (!map.has(root)) map.set(root, []);
        map.get(root).push(el);
      }
    }
    return Array.from(map, ([root, members]) => {
      const type = kind(members[0]);
      const options = members.map((el) => inspect(el, visible));
      const homogeneous = members.every((el) => kind(el) === type && native(el) === native(members[0]));
      const first = members[0];
      const radioGroup = type !== 'RADIO' || (native(first)
        ? Boolean(first.name) && members.every((el) => el.form === first.form && el.name === first.name) &&
          all.every((el) => !native(el) || el.type !== 'radio' || el.name !== first.name || el.form !== first.form || members.includes(el))
        : root.matches('[role="radiogroup"]'));
      const labels = options.map(({ label }) => normalize(label));
      const valid = homogeneous && radioGroup && labels.every(Boolean) && new Set(labels).size === labels.length &&
        options.every(({ checked }) => checked !== null) && (type !== 'RADIO' || options.filter(({ checked }) => checked).length <= 1);
      const declaredSingle = type === 'CHECKBOX' && native(first) && root.matches('[role="radiogroup"]') &&
        root.querySelectorAll(selector).length === members.length && options.filter(({ checked }) => checked).length <= 1;
      return { root, type, options, valid, declaredSingle, prompts: prompts(root, visible) };
    });
  }

  function prepare(group, answer, normalize, requestedType) {
    const keys = (Array.isArray(answer) ? answer : [answer]).map(normalize);
    const options = group.options.map((option) => ({ ...option, target: keys.includes(normalize(option.label)) }));
    if (!group.valid) return { options, error: 'Не удалось однозначно проверить подписи, состояние или границы группы' };
    const singleCheckbox = requestedType === 'RADIO' && group.type === 'CHECKBOX' && group.declaredSingle;
    const warning = requestedType && requestedType !== group.type ? `JSON: ${requestedType}; DOM: ${group.type}.` : '';
    if (warning && !singleCheckbox) return { options, warning, error:
      'Заполнение отключено: DOM не подтверждает запрошенный режим выбора' };
    if (!singleCheckbox && (group.type === 'CHECKBOX') !== Array.isArray(answer)) {
      return { options, error: group.type === 'CHECKBOX' ? 'Для CHECKBOX нужен массив строк' : 'Для RADIO нужна строка' };
    }
    if (keys.some((key) => !key) || new Set(keys).size !== keys.length ||
        keys.length !== options.filter(({ target }) => target).length) {
      return { options, error: 'Варианты из JSON не найдены точно или повторяются' };
    }
    if (options.some(({ safe, checked, target }) => !safe && (checked !== target || target))) {
      return { options, error: 'Нужный вариант скрыт, отключён или не является проверенным интерактивным элементом' };
    }
    if ((singleCheckbox && Array.isArray(answer)) || (group.declaredSingle && keys.length > 1)) {
      return { options, warning, error: 'В radiogroup нельзя выбрать несколько вариантов; для RADIO нужна строка' };
    }
    return { options, warning: singleCheckbox ? `${warning} Явный radiogroup: будет выбран ровно один вариант.` : '' };
  }

  function apply(snapshot, refreshed) {
    const same = (current, expected) => current && !current.error && current.root === snapshot.root &&
      current.type === snapshot.type && current.options.length === snapshot.options.length &&
      current.options.every((item, i) => item.el === snapshot.options[i].el && item.label === snapshot.options[i].label &&
        item.targetElement === snapshot.options[i].targetElement && item.target === snapshot.options[i].target && item.checked === expected[i] && item.safe === snapshot.options[i].safe);
    const expected = snapshot.options.map(({ checked }) => checked);
    if (!same(refreshed(), expected)) return 'Пропущено: группа или состояния вариантов изменились';
    const ordered = Array.from(snapshot.options.entries());
    if (snapshot.declaredSingle) ordered.sort((a, b) => Number(a[1].target) - Number(b[1].target));
    for (const [i, { el, checked, target }] of ordered) {
      if (checked === target || (snapshot.type === 'RADIO' && !target)) continue;
      if (!same(refreshed(), expected)) return 'Остановлено: страница изменила группу во время заполнения';
      if (native(el)) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set.call(el, target);
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        if (el.isConnected && state(el) === target) el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        HTMLElement.prototype.click.call(el);
      }
      expected[i] = target;
      if (snapshot.type === 'RADIO') {
        expected.fill(false);
        expected[i] = true;
      }
    }
    return same(refreshed(), expected) ? null : 'Группа не сохранила выбранные состояния';
  }

  globalThis.localAnswerChoices = { selector, groups, prepare, apply, inspect, visual };
})();
