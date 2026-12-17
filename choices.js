(() => {
  if (globalThis.localAnswerChoices) return;
  const nativeSelector = 'input[type="checkbox" i], input[type="radio" i]';
  const roleSelector = '[role="checkbox"], [role="radio"]';
  const selector = `${nativeSelector}, ${roleSelector}`;
  const semantic = 'fieldset, [role="group"], [role="radiogroup"]';
  const boundary = 'body, html, main, [role="main"]';
  const task = 'article, section, fieldset, [role="group"], [role="radiogroup"]';
  const ignored = 'script, style, template, nav, footer, [hidden], [aria-hidden="true"]';
  const native = (el) => el.matches(nativeSelector);
  // A visual ARIA facade around a native option is not a second stateful control.
  function alias(el) {
    if (native(el) || !el.matches(roleSelector)) return false;
    const label = el.closest('label');
    if (label?.control && native(label.control)) return true;
    if (el.querySelector(nativeSelector)) return true;
    // A wrapper can contain a label whose actual input is elsewhere (HTML for/id).
    return Array.from(el.querySelectorAll('label')).some(({ control }) => control && native(control));
  }
  const controls = (root, query) => Array.from(root.querySelectorAll(query)).filter((el) => !alias(el));
  const taskBoundary = 'article, form, [role="region"], [role="article"], section[aria-label], section[aria-labelledby], section:has(> :is(h1,h2,h3,h4,h5,h6))';
  const foreignTask = `${taskBoundary}, fieldset, [role="group"], [role="radiogroup"], [role="listitem"]`;
  const heading = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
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
    const usableLabels = labels.filter(({ el, shown, blocked, pointerEvents, text }) =>
      shown && !blocked && !el.closest('a, button, [role="button"]') && pointerEvents !== 'none' && text);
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

  // Search preceding branches, including text nested inside a separate instruction block.
  // A previous control/task is a barrier; never borrow text from another task or the page root.
  function context(first, members, visible, control, limit) {
    const sources = [];
    const memberSet = new Set(members);
    // Use the nearest task ancestor shared by all options, not the surrounding assignment list.
    let scope = first.closest(taskBoundary);
    while (scope && !members.every((el) => scope.contains(el))) scope = scope.parentElement?.closest(taskBoundary);
    if (scope === first) return sources;
    let branch = first;
    for (let depth = 0; depth < 10; depth++, branch = branch.parentElement) {
      const parent = branch.parentElement;
      if (!parent || parent.matches(boundary)) break;
      if (parent.closest('label')) {
        if (parent === limit) break;
        continue;
      }
      const shared = controls(parent, control).some((el) => !memberSet.has(el));
      const isolatedRadioBranch = members.length > 1 && members.every((el) => native(el) && el.type === 'radio' && branch.contains(el)) &&
        controls(branch, control).every((el) => memberSet.has(el));
      const collected = [];
      for (let node = branch.previousSibling, distance = 0; node && distance < 6; node = node.previousSibling) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (!node.textContent.trim()) continue;
          collected.unshift(node.textContent.trim());
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.matches(ignored) || !visible(node)) continue;
          if ((node.matches(control) && !alias(node)) || controls(node, control).length ||
              node.matches(foreignTask) || node.querySelector(foreignTask) ||
              node.querySelectorAll(heading).length > 1) break;
          const labels = node.matches('label') ? [node] : Array.from(node.querySelectorAll('label'));
          if (labels.some(({ control: input }) => input && !memberSet.has(input))) break;
          if (labels.length || alias(node)) continue;
          const value = text(node);
          if (!value) continue;
          collected.unshift(value);
          // A heading can introduce the local question, but earlier siblings precede that task.
          if (node.matches(heading)) break;
          const blocks = Array.from(node.querySelectorAll('p, li, legend, h1, h2, h3, h4, div')).slice(-30);
          for (const block of blocks) {
            if (!block.closest(ignored) && visible(block)) sources.push({ text: text(block), shared: shared && !isolatedRadioBranch });
          }
        } else continue;
        distance++;
      }
      for (let i = 0; i < collected.length; i++) {
        sources.push({ text: collected[i], shared: shared && !isolatedRadioBranch },
          { text: collected.slice(i).join('\n'), shared: shared && !isolatedRadioBranch });
      }
      const localChoiceContext = scope == null && members.every((el) => el.matches(selector) && parent.contains(el)) &&
        !parent.matches(semantic) && collected.some((value) => !/^(?:варианты ответа|ответ|options|answer)\s*[:.]?$/iu.test(value));
      if (shared || parent === limit || parent === scope || localChoiceContext) break;
    }
    return sources.filter(({ text }) => text && text.length <= 2400);
  }

  function explicitPrompt(group, visible) {
    const legend = Array.from(group.children).find((el) => el.localName === 'legend' && visible(el));
    return references(group) || group.getAttribute('aria-label')?.trim() || text(legend);
  }

  function groups(normalize, visible, control, excluded = new Set()) {
    const all = controls(document, selector).filter((el) => !excluded.has(el));
    const radiosByForm = new Map();
    const map = new Map();
    for (const el of all) {
      if (native(el) && el.type === 'radio' && el.name) {
        if (!radiosByForm.has(el.form)) radiosByForm.set(el.form, new Map());
        const names = radiosByForm.get(el.form);
        if (!names.has(el.name)) names.set(el.name, []);
        names.get(el.name).push(el);
        continue;
      }
      let root = el.closest(semantic);
      if (!root) {
        for (let parent = el.parentElement, depth = 0; parent && depth < 9; parent = parent.parentElement, depth++) {
          if (parent.matches(boundary) || parent.querySelector(semantic)) break;
          const peers = controls(parent, selector);
          if (context(peers[0], peers, visible, control, parent).some(({ shared }) => !shared)) {
            root = parent;
            break;
          }
          if (parent.matches(task)) break;
        }
      }
      if (!root) continue;
      if (!map.has(root)) map.set(root, []);
      map.get(root).push(el);
    }
    const entries = Array.from(map);
    for (const names of radiosByForm.values()) {
      for (const members of names.values()) {
        const first = members[0];
        const scope = first.closest(`${taskBoundary}, fieldset, [role="radiogroup"]`);
        if (members.some((el) => el.closest(`${taskBoundary}, fieldset, [role="radiogroup"]`) !== scope)) continue;
        let root = first.parentElement;
        while (root && !members.every((el) => root.contains(el))) root = root.parentElement;
        if (!root || root.matches(boundary)) continue;
        entries.push([root, members]);
      }
    }
    return entries.map(([root, members]) => {
      const first = members[0];
      const type = kind(first);
      const options = members.map((el) => inspect(el, visible));
      const homogeneous = members.every((el) => kind(el) === type && native(el) === native(first));
      const explicitRadio = root.matches('[role="radiogroup"]');
      const namedRadio = native(first) && Boolean(first.name);
      const radioGroup = type !== 'RADIO' || namedRadio || explicitRadio;
      const labels = options.map(({ label }) => normalize(label));
      const complete = native(first) && type === 'RADIO' ||
        controls(root, selector).every((el) => members.includes(el));
      const issues = [];
      if (!homogeneous) issues.push('в группе смешаны разные типы элементов');
      if (!radioGroup) issues.push('у RADIO нет общего name или явного role="radiogroup"');
      if (!complete) issues.push('контейнер включает варианты другой группы');
      if (!labels.every(Boolean)) issues.push('есть вариант без подписи');
      if (new Set(labels).size !== labels.length) issues.push('есть повторяющиеся подписи');
      if (options.some(({ checked }) => checked === null)) issues.push('состояние одного из вариантов не определено');
      if (type === 'RADIO' && options.filter(({ checked }) => checked).length > 1) issues.push('выбрано несколько RADIO одновременно');
      const declaredSingle = type === 'CHECKBOX' && native(first) && root.matches('[role="radiogroup"]') &&
        controls(root, selector).length === members.length && options.filter(({ checked }) => checked).length <= 1;
      const memberSet = new Set(members);
      const prompts = context(first, members, visible, control).filter(({ shared }) => !shared).map(({ text }) => text);
      for (let scope = root, depth = 0; scope && depth < 6; scope = scope.parentElement, depth++) {
        if (scope.matches(boundary) || controls(scope, control).some((el) => !memberSet.has(el))) break;
        const explicit = explicitPrompt(scope, visible);
        if (explicit) prompts.unshift(explicit);
        if (scope.matches(taskBoundary)) break;
      }
      return { root, type, options, issues, declaredSingle, prompts: [...new Set(prompts)] };
    });
  }

  function prepare(group, answer, normalize, requestedType) {
    const keys = (Array.isArray(answer) ? answer : [answer]).map(normalize);
    const options = group.options.map((option) => ({ ...option, target: keys.includes(normalize(option.label)) }));
    if (group.issues.length) return { options, error: `Действие не подготовлено: ${group.issues.join('; ')}` };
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

  async function apply(snapshot, refreshed) {
    const same = (current, expected) => current && !current.error && current.root === snapshot.root &&
      current.type === snapshot.type && current.options.length === snapshot.options.length &&
      current.options.every((item, i) => item.el === snapshot.options[i].el && item.label === snapshot.options[i].label &&
        item.targetElement === snapshot.options[i].targetElement && item.target === snapshot.options[i].target && item.checked === expected[i] && item.safe === snapshot.options[i].safe);
    const expected = snapshot.options.map(({ checked }) => checked);
    if (!same(refreshed(), expected)) return 'Пропущено: группа или состояния вариантов изменились';
    const ordered = Array.from(snapshot.options.entries());
    if (snapshot.declaredSingle) ordered.sort((a, b) => Number(a[1].target) - Number(b[1].target));
    for (const [i, { checked, target }] of ordered) {
      if (checked === target || (snapshot.type === 'RADIO' && !target)) continue;
      if (!same(refreshed(), expected)) return 'Остановлено: страница изменила группу во время заполнения';
      // Real DOM activation runs browser defaults and click/input/change handlers.
      // For visually hidden native inputs the reviewed, bound label is the click target.
      const activator = snapshot.options[i].targetElement;
      HTMLElement.prototype.click.call(activator);
      // Let the page process the click and any immediate controlled-state update.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expected[i] = target;
      if (snapshot.type === 'RADIO') {
        expected.fill(false);
        expected[i] = true;
      }
    }
    return same(refreshed(), expected) ? null : 'После активации DOM не подтвердил ожидаемый выбор: сайт отменил изменение или изменил группу';
  }

  globalThis.localAnswerChoices = { selector, groups, prepare, apply, inspect, visual, context, alias, read: (el) => el.isConnected ? state(el) : null };
})();
