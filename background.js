/* global chrome */
const scripts = ['choices.js', 'matching.js', 'content.js', 'panel.js'];
const key = (id) => `panel:${id}`;

async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: scripts });
}

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id == null) return;
  try {
    await inject(tab.id);
    await chrome.storage.session.set({ [key(tab.id)]: true });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Заполнение полей' });
  } catch {
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Нет доступа к странице. Для file:// включите доступ к локальным файлам.' });
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  if (change.status !== 'complete' || !(await chrome.storage.session.get(key(tabId)))[key(tabId)]) return;
  try { await inject(tabId); }
  catch { await chrome.storage.session.remove(key(tabId)); }
});
chrome.tabs.onRemoved.addListener((tabId) => { void chrome.storage.session.remove(key(tabId)); });
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.action === 'local-field-filler-close' && sender.tab?.id != null && sender.frameId === 0) {
    void chrome.storage.session.remove(key(sender.tab.id));
  }
});
