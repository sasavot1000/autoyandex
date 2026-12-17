const input = document.getElementById('answers');
const scan = document.getElementById('scan');
const confirm = document.getElementById('confirm');
const status = document.getElementById('status');
const results = document.getElementById('results');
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
  results.replaceChildren(...rows.map(({ question, answer, fieldLabel, status }) => {
    const item = document.createElement('li');
    item.textContent = `Вопрос: ${question}\nОтвет: ${JSON.stringify(answer)}\nПоле: ${fieldLabel ?? '—'}\n${status}`;
    return item;
  }));
}

function reset() {
  pending = undefined;
  confirm.disabled = true;
  results.replaceChildren();
  status.textContent = '';
}

function setBusy(busy) {
  input.disabled = scan.disabled = busy;
  confirm.disabled = busy || !pending;
}

input.addEventListener('input', reset);
scan.addEventListener('click', async () => {
  reset();
  let answers;
  try { answers = parseAnswers(input.value); }
  catch (error) { status.textContent = error.message; return; }
  setBusy(true);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id == null) throw new Error('Нет активной вкладки');
    const [{ documentId }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, files: ['content.js'],
    });
    const target = { tabId: tab.id, documentIds: [documentId] };
    const token = crypto.randomUUID();
    const [{ result }] = await chrome.scripting.executeScript({
      target, args: [answers, token], func: (data, id) => globalThis.localFieldFiller.scan(data, id),
    });
    render(result);
    status.textContent = `Доступных полей: ${result.found}. Готово: ${result.ready}. Без однозначного соответствия: ${result.rows.length - result.ready}.`;
    if (result.ready) pending = { target, token };
  } catch {
    status.textContent = 'Не удалось прочитать страницу. Откройте обычную веб-страницу или разрешите доступ к локальным файлам в настройках расширения.';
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
