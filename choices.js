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

  function safe(el, visible) {
    if (!el.isConnected || !visible(el) || el.matches(':disabled, [readonly]') ||
        el.closest('[inert], [aria-disabled="true"], [aria-readonly="true"]') ||
        getComputedStyle(el).pointerEvents === 'none' || state(el) == null) return false;
    if (native(el)) return true;
    // Only activate a focusable widget with an explicit, binary ARIA state.
    if (!el.matches('button[type="button" i], div[tabindex], span[tabindex]')) return false;
    return !el.isContentEditable && !el.closest('a, label, [contenteditable="true"]') &&
      !el.querySelector('input, button, select, textarea, a, [role="checkbox"], [role="radio"], [contenteditable]') &&
      !el.parentElement?.closest('button, [role="checkbox"], [role="radio"]');
  }

  function prompts(group, visible) {
    const legend = Array.from(group.children).find((el) => el.localName === 'legend' && visible(el));
    const options = Array.from(group.querySelectorAll(selector));
    const first = options[0];
    const nearby = first ? Array.from(group.children).filter((el) =>
      !el.matches(`${selector}, label, button, script, style`) && !el.querySelector(`${selector}, label, input, button`) &&
      !el.closest('[hidden], [aria-hidden="true"]') && visible(el) &&
      Boolean(el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) : [];
    const explicit = references(group) || group.getAttribute('aria-label')?.trim() || text(legend);
    return explicit ? [explicit] : nearby.slice(-1).map(text).filter(Boolean);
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
      const options = members.map((el) => ({ el, label: optionLabel(el, visible), checked: state(el), safe: safe(el, visible) }));
      const homogeneous = members.every((el) => kind(el) === type && native(el) === native(members[0]));
      const first = members[0];
      const radioGroup = type !== 'RADIO' || (native(first)
        ? Boolean(first.name) && members.every((el) => el.form === first.form && el.name === first.name) &&
          all.every((el) => !native(el) || el.type !== 'radio' || el.name !== first.name || el.form !== first.form || members.includes(el))
        : root.matches('[role="radiogroup"]'));
      const labels = options.map(({ label }) => normalize(label));
      const valid = homogeneous && radioGroup && labels.every(Boolean) && new Set(labels).size === labels.length &&
        options.every(({ checked }) => checked !== null) && (type !== 'RADIO' || options.filter(({ checked }) => checked).length <= 1);
      return { root, type, options, valid, prompts: prompts(root, visible) };
    });
  }

  function prepare(group, answer, normalize) {
    const keys = (Array.isArray(answer) ? answer : [answer]).map(normalize);
    const options = group.options.map((option) => ({ ...option, target: keys.includes(normalize(option.label)) }));
    if (!group.valid) return { options, error: 'Не удалось однозначно проверить подписи, состояние или границы группы' };
    if ((group.type === 'CHECKBOX') !== Array.isArray(answer)) {
      return { options, error: group.type === 'CHECKBOX' ? 'Для CHECKBOX нужен массив строк' : 'Для RADIO нужна строка' };
    }
    if (keys.some((key) => !key) || new Set(keys).size !== keys.length ||
        keys.length !== options.filter(({ target }) => target).length) {
      return { options, error: 'Варианты из JSON не найдены точно или повторяются' };
    }
    if (options.some(({ safe, checked, target }) => !safe && (checked !== target || target))) {
      return { options, error: 'Нужный вариант скрыт, отключён или не является проверенным интерактивным элементом' };
    }
    return { options };
  }

  function apply(snapshot, refreshed) {
    const same = (current, expected) => current && !current.error && current.root === snapshot.root &&
      current.type === snapshot.type && current.options.length === snapshot.options.length &&
      current.options.every((item, i) => item.el === snapshot.options[i].el && item.label === snapshot.options[i].label &&
        item.target === snapshot.options[i].target && item.checked === expected[i] && item.safe === snapshot.options[i].safe);
    const expected = snapshot.options.map(({ checked }) => checked);
    if (!same(refreshed(), expected)) return 'Пропущено: группа или состояния вариантов изменились';
    for (const [i, { el, checked, target }] of snapshot.options.entries()) {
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

  globalThis.localAnswerChoices = { selector, groups, prepare, apply };
})();
