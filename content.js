(() => {
  // Keep one plan per isolated-world document, including across rescans.
  if (globalThis.localFieldFiller) return;
  let plan;
  let teaching;
  let expiry;
  const normalize = (text) => text.normalize('NFKC').toLowerCase()
    .replace(/[\u200B\uFEFF]/gu, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const textOf = (element) => (element.innerText ?? element.textContent ?? '').trim();
  const control = 'input:not([type="hidden" i]), textarea, select, [contenteditable]:not([contenteditable="false" i]), [role="textbox"], [role="checkbox"], [role="radio"]';
  const candidates = `input, ${control}`;
  const supported = new Set(['text', 'number', 'search']);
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
    return '';
  }

  function textTarget(field) {
    if (visible(field) && getComputedStyle(field).pointerEvents !== 'none') return field;
    // Transparent text editors can still be focused via their real label. A display:none
    // text input cannot be focused that way and is not treated as an editor.
    const rect = field.getBoundingClientRect();
    if (!rect.width || !rect.height || getComputedStyle(field).visibility !== 'visible') return null;
    return Array.from(field.labels ?? []).find((label) => label.control === field && visible(label) &&
      !label.closest('[inert], [aria-disabled="true"], [aria-readonly="true"]') &&
      getComputedStyle(label).pointerEvents !== 'none' && textOf(label)) ?? null;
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

    const context = globalThis.localAnswerChoices?.context(field, [field], visible, control) ?? [];
    for (const entry of context) add(entry.text, 'текст задания перед полем', 88, entry.shared);
    return sources;
  }

  function exactPrompt(key, raw) {
    if (normalize(raw) === key) return true;
    if (key.length < 12) return false;
    const pieces = raw.normalize('NFKC').split(/(?<=[.!?…。！？])\s+|\n+/u).map(normalize).filter(Boolean);
    return pieces.some((_, i) => [1, 2, 3, 4, 5, 6].some((count) => pieces.slice(i, i + count).join(' ') === key));
  }

  function evidence(key, sources) {
    let best;
    for (const source of sources) {
      const text = normalize(source.text);
      let score = 0;
      if (text === key) score = source.score;
      else if (key.length >= 18 && ` ${text} `.includes(` ${key} `)) {
        score = exactPrompt(key, source.text) ? source.score - 2 : Math.min(source.score, 69);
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
    const choices = globalThis.localAnswerChoices;
    const matching = globalThis.localFieldMatching;
    const widgets = matching?.discover(visible, answers, normalize) ?? [];
    const matchingPointSides = new Map(widgets.flatMap((widget) => ['left', 'right'].flatMap((side) =>
      (widget[side] ?? []).map((point) => [point.el, { side, point, root: widget.root }]))));
    const matchingPoints = new Set(matchingPointSides.keys());
    const fields = Array.from(document.querySelectorAll(candidates)).filter((field) => !choices?.alias(field)).map((field, index) => {
      const shown = visible(field);
      const unsupported = rejected(field);
      const targetElement = unsupported ? null : textTarget(field);
      const reason = unsupported || (!targetElement ? 'Поле и связанная подпись недоступны для взаимодействия' : '');
      return { field, index, shown, targetElement, reason, sources: !field.matches(choices?.selector ?? ':not(*)') && (!reason || diagnostic) ? describe(field) : [] };
    });
    const available = fields.filter(({ reason }) => !reason);
    const groups = choices?.groups(normalize, visible, control, matchingPoints) ?? [];
    const rows = answers.map(({ question, answer, type: requestedType }) => {
      const key = normalize(question);
      if (matching?.isAnswer(answer) || (Array.isArray(answer) && answer.some((value) => typeof value !== 'string'))) {
        return { question, answer, requestedType, matches: [], groupMatches: [], type: 'MATCHING',
          widgets: widgets.filter((widget) => key && normalize(widget.question) === key), confidence: 'Низкая' };
      }
      const groupMatches = key ? groups.filter(({ prompts }) => prompts.some((prompt) => exactPrompt(key, prompt))) : [];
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
    const widgetClaims = new Map();
    for (const row of rows) for (const { root } of row.widgets ?? []) widgetClaims.set(root, (widgetClaims.get(root) ?? 0) + 1);
    for (const row of rows) {
      if (row.type === 'MATCHING') {
        row.pairs = row.answer.map((pair) => ({ left: pair?.left, right: pair?.right, status: 'Не проверено' }));
        if (!matching?.isAnswer(row.answer) || (row.requestedType && row.requestedType !== 'MATCHING')) {
          row.status = 'Для Matching нужен массив пар left/right';
        } else if (!row.widgets.length) {
          row.status = 'Не найдено задание с подтверждаемым способом соединения';
        } else if (row.widgets.length > 1 || widgetClaims.get(row.widgets[0].root) > 1) {
          row.ambiguous = true;
          row.status = 'Неоднозначно: несколько заданий или ответов';
        } else {
          const widget = row.widgets[0];
          const prepared = matching.prepare(widget, row.answer, normalize);
          if (prepared.canTeach) row.teachable = { ...widget, answer: row.answer };
          row.fieldLabel = `${widget.left?.length ?? 0} слева · ${widget.right?.length ?? 0} справа`;
          row.pairs = prepared.pairs;
          row.confidence = prepared.error ? 'Средняя' : 'Высокая';
          row.status = prepared.error || 'Готово к подтверждению';
          if (prepared.error) row.warning = 'Ни одна пара этого задания не будет выполнена';
          else row.matching = prepared;
        }
        continue;
      }
      if (row.groupMatches.length) {
        const group = row.groupMatches[0];
        row.type = group.type;
        row.fieldLabel = `${group.type} · ${group.options.length} вариант(а)`;
        const prepared = choices.prepare(group, row.answer, normalize, row.requestedType);
        row.warning = prepared.warning || (row.requestedType && row.requestedType !== group.type ? `JSON: ${row.requestedType}; DOM: ${group.type}.` : '');
        row.options = prepared.options.map(({ label, checked, target, safe }) => ({ label, checked, target, safe }));
        row.exactCount = prepared.options.filter(({ target }) => target).length;
        const requested = Array.isArray(row.answer) ? row.answer.map(normalize) : [normalize(row.answer)];
        if (new Set(requested).size === requested.length && requested.every((key) => key &&
            prepared.options.filter(({ label }) => normalize(label) === key).length === 1)) row.optionMatch = 'Точное';
        if (row.groupMatches.length > 1 || row.matches.length || group.options.some(({ el }) => claims.get(el) > 1)) {
          row.ambiguous = true;
          row.confidence = 'Средняя';
          row.status = 'Неоднозначно: несколько совпадений или конфликт ответов';
        } else if (prepared.error) {
          row.confidence = 'Средняя';
          row.status = prepared.error;
        } else {
          row.confidence = 'Высокая';
          row.status = 'Готово к подтверждению';
          row.choice = { ...group, ...prepared };
        }
        continue;
      }
      if (!row.matches.length) continue;
      row.type = 'TEXT';
      row.fieldLabel = row.matches.map(({ index, field }) => `№${index + 1} (${typeOf(field)})`).join(', ');
      const { field, match, targetElement } = row.matches[0];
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
          row.targetElement = targetElement;
          row.original = field.value;
          row.status = 'Готово к заполнению';
        }
      }
    }
    const choiceOptions = new Map(groups.flatMap(({ options, prompts }) => options.map((item) => [item.el, { ...item, prompts }])));
    const readyMatchingPoints = new Set(widgets.filter(({ error }) => !error)
      .flatMap(({ left, right }) => [...left, ...right].filter(({ enabled }) => enabled).map(({ el }) => el)));
    const found = available.length + [...choiceOptions.values()].filter(({ safe }) => safe).length + readyMatchingPoints.size;
    if (!diagnostic) return { rows, found };
    const details = fields.map(({ field, index, reason, sources, shown, targetElement }) => {
      const grouped = choiceOptions.get(field);
      const pointInfo = matchingPointSides.get(field);
      const rectangle = (el) => {
        if (!el) return null;
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      };
      const parents = [];
      if (pointInfo) {
        for (let el = field.parentElement; el && parents.length < 5; el = el.parentElement) {
          parents.push(`${el.localName}${el.id ? `#${el.id}` : ''}${el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''}`);
          if (el === pointInfo.root) break;
        }
      }
      const option = grouped ?? (!matchingPoints.has(field) && field.matches(choices?.selector ?? ':not(*)') ? choices.inspect(field, visible) : null);
      const input = field.localName === 'input' ? {
        name: field.name, id: field.id, checked: field.checked, disabled: field.disabled,
        ...(pointInfo ? { value: field.value, point: { side: pointInfo.side, parents, label: pointInfo.point.label,
          inputRect: rectangle(field), labelRect: rectangle(pointInfo.point.labelNode ?? pointInfo.point.activator),
          inlineHandlers: ['onclick', 'onchange', 'oninput', 'onpointerdown', 'onmousedown', 'ontouchstart'].filter((attr) =>
            field.hasAttribute(attr) || pointInfo.point.activator?.hasAttribute(attr)) } } : {}),
        effectivelyDisabled: field.matches(':disabled'), visual: option?.inputVisual ?? choices?.visual(field, visible),
        labels: (option?.labels ?? Array.from(field.labels ?? [], (label) => ({ text: textOf(label), ...choices.visual(label, visible) })))
          .map(({ el, ...label }) => label),
      } : null;
      return {
        index: index + 1, type: typeOf(field), declaredType: field.getAttribute('type'),
        shown: option?.inputVisual.shown ?? shown, input,
        placeholder: field.getAttribute('placeholder'), ariaLabel: field.getAttribute('aria-label'),
        context: [...new Set([...(grouped?.prompts ?? []).map((text) => `вопрос группы: ${text.slice(0, 220)}`),
          ...(option ? [] : sources.map(({ source, text }) => `${source}: ${text.slice(0, 220)}`))])].slice(0, 8),
        reason: matchingPoints.has(field) ? 'Точка Matching, не вариант CHECKBOX' : option ? option.reason || (!grouped ? 'Вариант не связан с группой вопроса' :
          option.viaLabel ? 'Доступен через связанный видимый label' : 'Вариант доступен; см. предпросмотр') :
          reason || (targetElement !== field ? 'Доступен через связанный видимый label' : rows.some((row) => row.field === field) ? 'Готово к заполнению' :
            rows.some(({ matches }) => matches.some((entry) => entry.field === field)) ?
              'Есть кандидат, но заполнение не предложено (см. предпросмотр)' : 'Не связано ни с одним вопросом'),
      };
    });
    return { rows, found, diagnostics: {
      matchingWidgets: widgets.map((widget) => ({ question: widget.question, left: widget.left?.length ?? 0,
        right: widget.right?.length ?? 0, labels: [...(widget.left ?? []), ...(widget.right ?? [])].filter(({ label }) => label).length,
        links: widget.links?.length ?? null, interaction: widget.interaction ?? null, error: widget.error })),
      matchingPoints: matchingPoints.size,
      uniqueOptions: fields.filter(({ field }) => !matchingPoints.has(field) && field.matches(choices?.selector ?? ':not(*)')).length,
      groups: groups.map((group) => ({ type: group.type, options: group.options.length,
        questions: rows.filter(({ groupMatches }) => groupMatches.includes(group)).map(({ question }) => question), issues: group.issues })),
      inputs: fields.filter(({ field }) => field.localName === 'input').length,
      textareas: fields.filter(({ field }) => field.localName === 'textarea').length,
      skipped: fields.filter(({ field, reason }) => reason && !choiceOptions.get(field)?.safe && !readyMatchingPoints.has(field)).length,
      frames: document.querySelectorAll('iframe, frame').length,
      openShadowHosts: Array.from(document.querySelectorAll('*')).filter((node) => node.shadowRoot).length,
      details,
    } };
  }

  function report(found, rows) {
    return { found, ambiguous: rows.filter(({ ambiguous }) => ambiguous).length,
      matched: rows.filter(({ confidence }) => confidence === 'Высокая').length,
      rows: rows.map(({ question, answer, fieldLabel, status, confidence, type, options, warning, optionMatch, exactCount, choice, field, matching, pairs, execution }) =>
        ({ question, answer, fieldLabel, status, confidence, type, options, warning, optionMatch, exactCount,
          prepared: Boolean(choice || field || matching),
          matchingProgress: pairs ? { matched: pairs.filter(({ found }) => found).length, prepared: matching?.workCount ?? 0,
            created: pairs.filter(({ status }) => status === 'Соединено · подтверждено DOM').length } : undefined,
          pairs: pairs?.map(({ left, right, status, calibrationStatus }) => ({ left, right, status, calibrationStatus })), execution })) };
  }

  globalThis.localFieldFiller = {
    scan(answers, token, diagnostic) {
      const { found, rows, diagnostics } = analyze(answers, diagnostic);
      clearTimeout(expiry);
      const lessons = rows.filter(({ teachable }) => teachable);
      teaching = lessons.length === 1 ? { token, widget: lessons[0].teachable } : undefined;
      plan = rows.some(({ field, choice, matching }) => field || choice || matching) ? { token, answers, rows, found } : undefined;
      if (plan) expiry = setTimeout(() => { plan = undefined; }, 5 * 60 * 1000);
      return { ...report(found, rows), diagnostics, teachable: Boolean(teaching), ready: rows.filter(({ field, choice, matching }) => field || choice || matching).length };
    },
    async teach(token, signal) {
      if (teaching?.token !== token) return 'Нет однозначного задания для ручного примера.';
      const { widget } = teaching;
      teaching = undefined;
      plan = undefined;
      return globalThis.localFieldMatching.learn(widget, visible, signal);
    },
    clear() {
      teaching = undefined;
      plan = undefined;
      clearTimeout(expiry);
    },
    targets(token) {
      return plan?.token === token ? plan.rows.flatMap(({ field, targetElement, choice, matching }) => matching ? matching.pairs.flatMap(({ l, r }) => [l.activator ?? l.el, r.activator ?? r.el]) : field ? [targetElement] :
        choice?.options.filter(({ checked, target }) => target || checked !== target).map(({ targetElement }) => targetElement) ?? []) : [];
    },
    async fill(token) {
      if (!plan || plan.token !== token) return null;
      const { answers, rows, found } = plan;
      plan = undefined;
      clearTimeout(expiry);
      let filled = 0;
      const changed = [];
      for (const [index, row] of rows.entries()) {
        if (row.matching) {
          const error = await globalThis.localFieldMatching.apply(row.matching, visible);
          row.status = row.execution = error || 'Все линии подтверждены DOM';
          if (!error) filled++;
          continue;
        }
        if (row.choice) {
          const refresh = () => analyze(answers).rows[index].choice;
          const error = await globalThis.localAnswerChoices.apply(row.choice, refresh);
          if (error) row.status = row.execution = error;
          else changed.push(row);
          continue;
        }
        if (!row.field) continue;
        const current = analyze(answers).rows[index];
        const field = row.field;
        if (current.field !== field || current.targetElement !== row.targetElement || current.fieldLabel !== row.fieldLabel || field.value !== row.original) {
          row.status = row.execution = 'Пропущено: страница или значение поля изменились';
          continue;
        }
        const prototype = field.localName === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, row.answer);
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        if (field.isConnected && field.value === row.answer && !rejected(field) && textTarget(field) === row.targetElement) {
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
          row.status = row.execution = 'Заполнено; состояние подтверждено';
        } else row.status = row.execution = 'Поле изменило или не сохранило ответ';
      }
      for (const row of rows) {
        if (!row.choice) continue;
        const read = globalThis.localAnswerChoices.read;
        row.options = row.options.map((option, index) => ({ ...option,
          checked: read(row.choice.options[index].el),
        }));
      }
      return { ...report(found, rows), filled };
    },
  };
})();
