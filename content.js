(() => {
  // Keep one plan per isolated-world document, including across rescans.
  if (globalThis.localFieldFiller) return;
  let plan;
  let expiry;
  const normalize = (text) => text.normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const textOf = (element) => (element.innerText ?? element.textContent ?? '').trim();
  const control = 'input:not([type="hidden" i]), textarea, select, [contenteditable]:not([contenteditable="false" i]), [role="textbox"], [role="checkbox"], [role="radio"]';
  const candidates = `input, ${control}`;
  const supported = new Set(['text', 'number', 'search']);
  const boundary = 'body, html, main, [role="main"]';
  const ignored = 'script, style, template, nav, footer, [hidden], [aria-hidden="true"]';
  const typeOf = (field) => field.localName === 'input' ? `input/${field.type}` : field.localName;

  function visible(element) {
    if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible' ||
        element.closest('[hidden], [aria-hidden="true"]')) return false;
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.opacity === '0' || style.contentVisibility === 'hidden') return false;
    }
    return true;
  }

  function rejected(field) {
    if (field.localName !== 'textarea' && !(field.localName === 'input' && supported.has(field.type))) {
      return 'Неподдерживаемый тип (включая contenteditable и нестандартные редакторы)';
    }
    if (field.matches(':disabled, [readonly]') || field.closest('[aria-disabled="true"], [aria-readonly="true"], [inert]')) {
      return 'Поле отключено, только для чтения или находится в неактивном блоке';
    }
    if (getComputedStyle(field).pointerEvents === 'none') return 'Взаимодействие отключено (pointer-events)';
    return '';
  }

  function describe(field) {
    const sources = [];
    function add(text, source, score, shared = false) {
      if (text && text.length <= 1600 && normalize(text)) {
        sources.push({ text, source, score, shared });
      }
    }
    for (const label of field.labels ?? []) {
      if (visible(label)) add(textOf(label), 'label', 100);
    }
    const root = field.getRootNode();
    const refs = (field.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/)
      .map((id) => root.getElementById?.(id)).filter(Boolean);
    add(refs.map(textOf).join(' '), 'aria-labelledby', 100);
    for (const attribute of ['aria-label', 'placeholder', 'title', 'name', 'id']) {
      add(field.getAttribute(attribute), attribute, ['name', 'id'].includes(attribute) ? 55 : 94);
    }

    // Inspect preceding branches along the field's ancestor path, never the entire page.
    // A nearby “Ответ:” is evidence, but does not prevent looking one level higher.
    let branch = field;
    for (let depth = 0; depth < 8; depth++, branch = branch.parentElement) {
      const group = branch.parentElement;
      if (!group || group.matches(boundary) || branch.matches('article, fieldset, [role="group"]')) break;
      const shared = group.querySelectorAll(control).length > 1;
      let distance = 0;
      for (let sibling = branch.previousSibling; sibling && distance < 5; sibling = sibling.previousSibling) {
        if (sibling.nodeType === Node.TEXT_NODE) {
          if (!sibling.textContent.trim()) continue;
          add(sibling.textContent.trim(), 'текст перед полем', 90 - depth - distance, shared);
        } else if (sibling.nodeType === Node.ELEMENT_NODE) {
          if (sibling.matches(control) || sibling.querySelector(control)) break;
          if (sibling.matches(ignored) || !visible(sibling)) continue;
          const score = 90 - depth - distance;
          add(textOf(sibling), 'блок перед полем', score, shared);
          const blocks = sibling.querySelectorAll('p, li, legend, h1, h2, h3, h4, div');
          for (const block of Array.from(blocks).slice(-30)) {
            if (!block.closest(ignored) && visible(block)) add(textOf(block), 'текст внутри соседнего блока', score, shared);
          }
        } else continue;
        distance++;
      }
      if (group.matches('article, fieldset, [role="group"]') || shared) break;
    }
    return sources;
  }

  function evidence(key, sources) {
    let best;
    for (const source of sources) {
      const text = normalize(source.text);
      let score = 0;
      if (text === key) score = source.score;
      else if (key.length >= 18 && ` ${text} `.includes(` ${key} `)) {
        // Exact phrase at sentence boundaries can be part of a longer description.
        const sentences = source.text.split(/(?<=[.!?])\s+|\n+/).map(normalize).filter(Boolean);
        const boundaryMatch = sentences.some((_, index) => [1, 2, 3, 4].some((count) =>
          sentences.slice(index, index + count).join(' ') === key));
        score = boundaryMatch ? source.score - 2 : Math.min(source.score, 69);
      }
      if (source.shared) score = Math.min(score, 69);
      if (score > (best?.score ?? 0)) best = { ...source, score };
    }
    return best;
  }

  function compatible(field, answer) {
    // Test browser value sanitization without changing the live element or applying form validation rules.
    const probe = document.createElement(field.localName);
    if (field.localName === 'input') probe.type = field.type;
    probe.value = answer;
    return probe.value === answer;
  }

  function analyze(answers, diagnostic = false) {
    const fields = Array.from(document.querySelectorAll(candidates), (field, index) => {
      const shown = visible(field);
      const reason = [rejected(field), !shown && 'Не видно'].filter(Boolean).join('; ');
      return { field, index, shown, reason, sources: !reason || diagnostic ? describe(field) : [] };
    });
    const available = fields.filter(({ reason }) => !reason);
    const choices = globalThis.localAnswerChoices;
    const groups = choices?.groups(normalize, visible) ?? [];
    const rows = answers.map(({ question, answer, type: requestedType }) => {
      const key = normalize(question);
      const groupMatches = key ? groups.filter(({ prompts }) => prompts.some((prompt) => normalize(prompt) === key)) : [];
      const matches = key ? available.flatMap((candidate) => {
        const match = evidence(key, candidate.sources);
        return match?.score >= 55 ? [{ ...candidate, match }] : [];
      }) : [];
      return { question, answer, requestedType, matches, groupMatches, confidence: 'Низкая', status: 'Надёжное соответствие не найдено' };
    });
    const claims = new Map();
    for (const { matches, groupMatches } of rows) {
      for (const { options } of groupMatches) {
        for (const { el } of options) claims.set(el, (claims.get(el) ?? 0) + 1);
      }
      for (const { field } of matches) claims.set(field, (claims.get(field) ?? 0) + 1);
    }
    for (const row of rows) {
      if (row.groupMatches.length) {
        const group = row.groupMatches[0];
        row.type = group.type;
        row.fieldLabel = `${group.type} · ${group.options.length} вариант(а)`;
        const prepared = choices.prepare(group, row.answer, normalize, row.requestedType);
        row.warning = prepared.warning || (row.requestedType && row.requestedType !== group.type ? `JSON: ${row.requestedType}; DOM: ${group.type}.` : '');
        row.options = prepared.options.map(({ label, checked, target, safe }) => ({ label, checked, target, safe }));
        if (row.groupMatches.length > 1 || row.matches.length || group.options.some(({ el }) => claims.get(el) > 1)) {
          row.ambiguous = true;
          row.confidence = 'Средняя';
          row.status = 'Неоднозначно: несколько совпадений или конфликт ответов';
        } else if (prepared.error) {
          row.confidence = 'Средняя';
          row.status = prepared.error;
        } else {
          row.confidence = 'Высокая';
          row.status = 'Готово к заполнению';
          row.choice = { ...group, ...prepared };
        }
        continue;
      }
      if (!row.matches.length) continue;
      row.type = 'TEXT';
      row.fieldLabel = row.matches.map(({ index, field }) => `№${index + 1} (${typeOf(field)})`).join(', ');
      const { field, match } = row.matches[0];
      if (row.matches.length > 1 || claims.get(field) > 1 || match.shared) {
        row.confidence = 'Средняя';
        row.ambiguous = true;
        row.status = 'Неоднозначно: несколько кандидатов, общий блок или конфликт ответов';
      } else {
        row.confidence = match.score >= 80 ? 'Высокая' : 'Средняя';
        row.fieldLabel += ` — ${match.source}: ${match.text.slice(0, 250)}`;
        if (match.score < 80) row.status = 'Недостаточно уверенности — заполнение отключено';
        else if (row.requestedType && row.requestedType !== 'TEXT') {
          row.warning = `JSON: ${row.requestedType}; DOM: TEXT.`;
          row.status = 'Заполнение отключено: типы не совпадают';
        } else if (typeof row.answer !== 'string' || !compatible(field, row.answer)) row.status = 'Формат ответа не подходит этому полю';
        else {
          row.field = field;
          row.original = field.value;
          row.status = 'Готово к заполнению';
        }
      }
    }
    const choiceOptions = new Map(groups.flatMap(({ options }) => options.map((item) => [item.el, item])));
    const found = available.length + [...choiceOptions.values()].filter(({ safe }) => safe).length;
    if (!diagnostic) return { rows, found };
    const details = fields.map(({ field, index, reason, sources, shown }) => {
      const grouped = choiceOptions.get(field);
      const option = grouped ?? (field.matches(choices?.selector ?? ':not(*)') ? choices.inspect(field, visible) : null);
      const input = field.localName === 'input' ? {
        name: field.name, id: field.id, checked: field.checked, disabled: field.disabled,
        effectivelyDisabled: field.matches(':disabled'), visual: option?.inputVisual ?? choices?.visual(field, visible),
        labels: (option?.labels ?? Array.from(field.labels ?? [], (label) => ({ text: textOf(label), ...choices.visual(label, visible) })))
          .map(({ el, ...label }) => label),
      } : null;
      return {
        index: index + 1, type: typeOf(field), declaredType: field.getAttribute('type'),
        shown: option?.inputVisual.shown ?? shown, input,
        placeholder: field.getAttribute('placeholder'), ariaLabel: field.getAttribute('aria-label'),
        context: [...new Set(sources.map(({ source, text }) => `${source}: ${text.slice(0, 220)}`))].slice(0, 8),
        reason: option ? option.reason || (!grouped ? 'Вариант не связан с группой вопроса' :
          option.viaLabel ? 'Доступен через связанный видимый label' : 'Вариант доступен; см. предпросмотр') :
          reason || (rows.some((row) => row.field === field) ? 'Готово к заполнению' :
            rows.some(({ matches }) => matches.some((entry) => entry.field === field)) ?
              'Есть кандидат, но заполнение не предложено (см. предпросмотр)' : 'Не связано ни с одним вопросом'),
      };
    });
    return { rows, found, diagnostics: {
      inputs: fields.filter(({ field }) => field.localName === 'input').length,
      textareas: fields.filter(({ field }) => field.localName === 'textarea').length,
      skipped: fields.filter(({ field, reason }) => reason && !choiceOptions.get(field)?.safe).length,
      frames: document.querySelectorAll('iframe, frame').length,
      openShadowHosts: Array.from(document.querySelectorAll('*')).filter((node) => node.shadowRoot).length,
      details,
    } };
  }

  function report(found, rows) {
    return { found, ambiguous: rows.filter(({ ambiguous }) => ambiguous).length,
      matched: rows.filter(({ confidence }) => confidence === 'Высокая').length,
      rows: rows.map(({ question, answer, fieldLabel, status, confidence, type, options, warning }) =>
        ({ question, answer, fieldLabel, status, confidence, type, options, warning })) };
  }

  globalThis.localFieldFiller = {
    scan(answers, token, diagnostic) {
      const { found, rows, diagnostics } = analyze(answers, diagnostic);
      clearTimeout(expiry);
      plan = rows.some(({ field, choice }) => field || choice) ? { token, answers, rows, found } : undefined;
      if (plan) expiry = setTimeout(() => { plan = undefined; }, 5 * 60 * 1000);
      return { ...report(found, rows), diagnostics, ready: rows.filter(({ field, choice }) => field || choice).length };
    },
    clear() {
      plan = undefined;
      clearTimeout(expiry);
    },
    targets(token) {
      return plan?.token === token ? plan.rows.flatMap(({ field, choice }) => field ? [field] :
        choice?.options.filter(({ checked, target }) => target || checked !== target).map(({ targetElement }) => targetElement) ?? []) : [];
    },
    fill(token) {
      if (!plan || plan.token !== token) return null;
      const { answers, rows, found } = plan;
      plan = undefined;
      clearTimeout(expiry);
      let filled = 0;
      const changed = [];
      for (const [index, row] of rows.entries()) {
        if (row.choice) {
          const refresh = () => analyze(answers).rows[index].choice;
          const error = globalThis.localAnswerChoices.apply(row.choice, refresh);
          if (error) row.status = error;
          else changed.push(row);
          continue;
        }
        if (!row.field) continue;
        const current = analyze(answers).rows[index];
        const field = row.field;
        if (current.field !== field || current.fieldLabel !== row.fieldLabel || field.value !== row.original) {
          row.status = 'Пропущено: страница или значение поля изменились';
          continue;
        }
        const prototype = field.localName === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, row.answer);
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        if (field.isConnected && field.value === row.answer && !rejected(field) && visible(field)) {
          field.dispatchEvent(new Event('change', { bubbles: true }));
        }
        changed.push(row);
      }
      for (const row of changed) {
        const verified = row.choice ? analyze(answers).rows[rows.indexOf(row)].choice?.options : null;
        if (row.choice ? verified?.length === row.choice.options.length && verified.every((option, i) =>
          option.el === row.choice.options[i].el && option.checked === row.choice.options[i].target) :
          row.field.isConnected && row.field.value === row.answer) {
          filled++;
          row.status = 'Заполнено';
        } else row.status = 'Поле изменило или не сохранило ответ';
      }
      return { ...report(found, rows), filled };
    },
  };
})();
