const input = document.getElementById('answers');
const scan = document.getElementById('scan');
const confirm = document.getElementById('confirm');
const status = document.getElementById('status');
const results = document.getElementById('results');
const diagnostic = document.getElementById('diagnostic');
const diagnosticResult = document.getElementById('diagnostic-result');
let pending;

function parseAnswers(source) {
  let payload;
  try { payload = JSON.parse(source); }
  catch { throw new Error('Некорректный JSON. Проверьте кавычки, запятые и скобки.'); }
  if (!Array.isArray(payload?.answers) || !payload.answers.length) {
    throw new Error('Укажите непустой массив answers.');
  }
  return payload.answers.map((entry, index) => {
    if (typeof entry?.question !== 'string' || !entry.question.trim() || typeof entry.answer !== 'string') {
      throw new Error(`Запись №${index + 1}: question должен быть непустой строкой, answer — строкой.`);
    }
    return { question: entry.question, answer: entry.answer };
  });
}

function render({ rows }) {
  results.replaceChildren(...rows.map(({ question, answer, fieldLabel, status, confidence }) => {
    const item = document.createElement('li');
    item.textContent = `Вопрос: ${question}\nОтвет: ${JSON.stringify(answer)}\nПоле: ${fieldLabel ?? '—'}\nУверенность: ${confidence}\n${status}`;
    return item;
  }));
}

function renderDiagnostics(data) {
  if (!data) return;
  const summary = document.createElement('p');
  summary.textContent = `DOM основного документа: input — ${data.inputs}, textarea — ${data.textareas}, пропущено — ${data.skipped}. Не видно: ${data.details.filter(({ shown }) => !shown).length}. Типы: ${[...new Set(data.details.map(({ type }) => type))].join(', ') || '—'}. iframe/frame: ${data.frames}, открытые Shadow DOM: ${data.openShadowHosts} (не сканируются).`;
  const list = document.createElement('ul');
  for (const { index, type, declaredType, placeholder, ariaLabel, context, reason } of data.details) {
    const item = document.createElement('li');
    const shown = (value) => value ? value.slice(0, 220) : '—';
    item.textContent = `№${index} ${type}${type.startsWith('input/') && declaredType === null ? ' (без type)' : ''}: ${reason}\nplaceholder: ${shown(placeholder)} · aria-label: ${shown(ariaLabel)}\nКонтекст: ${context.join(' | ') || '—'}`;
    list.append(item);
  }
  diagnosticResult.replaceChildren(summary, list);
  diagnosticResult.hidden = false;
}

function reset() {
  pending = undefined;
  confirm.disabled = true;
  results.replaceChildren();
  status.textContent = '';
  diagnosticResult.replaceChildren();
  diagnosticResult.hidden = true;
}

function setBusy(busy) {
  input.disabled = scan.disabled = diagnostic.disabled = busy;
  confirm.disabled = busy || !pending;
}

input.addEventListener('input', reset);
scan.addEventListener('click', async () => {
  reset();
  let answers;
  try { answers = parseAnswers(input.value); }
  catch (error) { status.textContent = error.message; return; }
  setBusy(true);
  let stage = 'injection';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id == null) throw new Error('Нет активной вкладки');
    const [{ documentId }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, files: ['content.js'],
    });
    stage = 'scan';
    const target = { tabId: tab.id, documentIds: [documentId] };
    const token = crypto.randomUUID();
    const [{ result }] = await chrome.scripting.executeScript({
      target, args: [answers, token, diagnostic.checked],
      func: (data, id, debug) => globalThis.localFieldFiller.scan(data, id, debug),
    });
    render(result);
    renderDiagnostics(result.diagnostics);
    status.textContent = `Доступных полей: ${result.found}. Сопоставлено: ${result.matched}. Неоднозначно: ${result.ambiguous}. Готово: ${result.ready}.` +
      (result.ready ? '' : ' Если задание ещё загружается, повторите поиск.');
    if (result.ready) pending = { target, token };
  } catch {
    status.textContent = stage === 'injection'
      ? 'Chrome не разрешил доступ к странице. Для file:// включите доступ к локальным файлам в настройках расширения.'
      : 'Не удалось проанализировать документ. Возможно, вкладка обновилась; повторите поиск.';
  } finally { setBusy(false); }
});

confirm.addEventListener('click', async () => {
  if (!pending) return;
  const { target, token } = pending;
  pending = undefined;
  setBusy(true);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id !== target.tabId) throw new Error('Вкладка изменилась');
    const [{ result }] = await chrome.scripting.executeScript({
      target, args: [token], func: (id) => globalThis.localFieldFiller?.fill(id),
    });
    if (!result) throw new Error('Предпросмотр устарел');
    render(result);
    status.textContent = `Доступных полей при поиске: ${result.found}. Заполнено: ${result.filled}. Не заполнено ответов: ${result.rows.length - result.filled}.`;
  } catch {
    results.replaceChildren();
    status.textContent = 'Не удалось подтвердить заполнение. Проверьте значения на странице и выполните поиск заново.';
  } finally { setBusy(false); }
});
