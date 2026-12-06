const serverUrlEl = document.getElementById('serverUrl');
const allowedGroupsEl = document.getElementById('allowedGroups');
const autoEnabledEl = document.getElementById('autoEnabled');
const statusEl = document.getElementById('status');
const logsEl = document.getElementById('logs');

function renderLogs(logs) {
  if (!Array.isArray(logs) || logs.length === 0) {
    logsEl.innerHTML = '<div style="color:#64748b">لا توجد عمليات مرسلة بعد.</div>';
    return;
  }
  logsEl.innerHTML = logs
    .map(
      (l) =>
        `<div class="log-item"><strong>${l.chatName}</strong> (${l.photos} صور) • ${l.time}<br/><span style="color:${
          l.ok ? '#34d399' : '#f87171'
        }">${l.summary || (l.ok ? 'تم التحليل' : 'فشل')}</span></div>`
    )
    .join('');
}

chrome.storage.local.get(['serverUrl', 'allowedGroups', 'autoEnabled', 'recentLogs'], (res) => {
  serverUrlEl.value = res.serverUrl || 'https://sgel-delta.vercel.app';
  allowedGroupsEl.value = Array.isArray(res.allowedGroups) ? res.allowedGroups.join('، ') : '';
  autoEnabledEl.checked = res.autoEnabled !== false;
  renderLogs(res.recentLogs);
});

document.getElementById('saveBtn').addEventListener('click', () => {
  const groups = allowedGroupsEl.value
    .split(/[,،]/)
    .map((s) => s.trim())
    .filter(Boolean);
  chrome.storage.local.set(
    {
      serverUrl: serverUrlEl.value.trim() || 'https://sgel-delta.vercel.app',
      allowedGroups: groups,
      autoEnabled: autoEnabledEl.checked
    },
    () => {
      statusEl.textContent = '✅ تم حفظ الإعدادات';
      setTimeout(() => (statusEl.textContent = ''), 2000);
    }
  );
});

document.getElementById('captureBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url?.includes('web.whatsapp.com')) {
    statusEl.textContent = '⚠️ افتح تبويب web.whatsapp.com أولاً';
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: 'MANUAL_CAPTURE' }, () => {
    statusEl.textContent = '⏳ تم إرسال طلب الفحص';
  });
});
