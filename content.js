(() => {
  // The isolated world is shared by scripting calls in this document only.
  let plan;
  let expiry;
  const normalize = (text) => text.normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const textOf = (element) => element.innerText ?? element.textContent ?? '';
  const visible = (element) => element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible' && !element.closest('[inert]');
  const controlSelector = 'input, textarea, select, button, [contenteditable], [role="textbox"]';
  const writable = (field) => !field.matches(':disabled, [readonly]') &&
    !field.closest('[aria-disabled="true"], [aria-readonly="true"]') && visible(field);

  function descriptions(field) {
    const labels = Array.from(field.labels ?? []).filter(visible).map(textOf);
    const references = (field.getAttribute('aria-labelledby') ?? '').split(/\s+/)
      .map((id) => document.getElementById(id)).filter(Boolean).map(textOf);
    const explicit = [...labels, ...references, field.getAttribute('aria-label') ?? '']
      .filter((text) => text.trim());
    if (explicit.length) return explicit;

    // Only inspect nearby preceding text inside a group with exactly one control.
    let node = field;
    for (let depth = 0; depth < 3; depth++, node = node.parentElement) {
      const group = node.parentElement;
      if (!group || group.matches('body, html, form, main') ||
          group.querySelectorAll(controlSelector).length !== 1) break;
      const sibling = node.previousElementSibling;
      if (sibling) {
        if (visible(sibling) && !sibling.matches('label, script, style, template') &&
            !sibling.querySelector(`label, ${controlSelector}`)) return [textOf(sibling)];
        break;
      }
      if (node.previousSibling?.nodeType === Node.TEXT_NODE && node.previousSibling.textContent.trim()) {
        return [node.previousSibling.textContent];
      }
    }
    return [];
  }

  function analyze(answers) {
    const fields = Array.from(document.querySelectorAll('input, textarea'))
      .filter((field) => (field.localName === 'textarea' || field.type === 'text') && writable(field))
      .map((field, index) => ({ field, index, texts: descriptions(field) }));
    const rows = answers.map(({ question, answer }) => {
      const key = normalize(question);
      const matches = key ? fields.filter(({ texts }) => texts.some((text) => normalize(text) === key)) : [];
      return { question, answer, matches, status: matches.length === 0 ? 'Не найдено' :
        matches.length > 1 ? `Неоднозначно: ${matches.length} поля` : 'Готово к заполнению' };
    });
    const claims = new Map();
    for (const { matches } of rows) {
      for (const { field } of matches) claims.set(field, (claims.get(field) ?? 0) + 1);
    }
    for (const row of rows) {
      if (row.matches.length !== 1) continue;
      const { field, index, texts } = row.matches[0];
      row.fieldLabel = `<${field.localName}${field.localName === 'input' ? ' type="text"' : ''}> №${index + 1}: ${texts.find((text) => normalize(text) === normalize(row.question)).trim()}`;
      if (claims.get(field) > 1) row.status = 'Конфликт: поле подходит нескольким ответам';
      else {
        row.field = field;
        row.original = field.value;
      }
    }
    return { found: fields.length, rows };
  }

  function report(found, rows) {
    return { found, rows: rows.map(({ question, answer, fieldLabel, status }) =>
      ({ question, answer, fieldLabel, status })) };
  }

  globalThis.localFieldFiller = {
    scan(answers, token) {
      const { found, rows } = analyze(answers);
      clearTimeout(expiry);
      plan = { token, answers, rows, found };
      expiry = setTimeout(() => { plan = undefined; }, 5 * 60 * 1000);
      return { ...report(found, rows), ready: rows.filter(({ field }) => field).length };
    },
    fill(token) {
      if (!plan || plan.token !== token) return null;
      const { answers, rows, found } = plan;
      plan = undefined;
      clearTimeout(expiry);
      let filled = 0;
      for (const [index, row] of rows.entries()) {
        if (!row.field) continue;
        const current = analyze(answers).rows[index];
        if (current.field !== row.field || current.fieldLabel !== row.fieldLabel || row.field.value !== row.original) {
          row.status = 'Пропущено: страница или значение поля изменились';
          continue;
        }
        const field = row.field;
        const prototype = field.localName === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, row.answer);
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        if (field.isConnected && field.value === row.answer) {
          filled++;
          row.status = 'Заполнено';
        } else row.status = 'Поле изменило или не сохранило ответ';
      }
      return { ...report(found, rows), filled };
    },
  };
})();
