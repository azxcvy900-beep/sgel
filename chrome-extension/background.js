const DEFAULT_SERVER_URL = 'https://sgel-delta.vercel.app';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'SEND_BATCH_TO_GEMINI') {
    chrome.storage.local.get(['serverUrl', 'recentLogs'], async (store) => {
      const baseUrl = (store.serverUrl || DEFAULT_SERVER_URL).replace(/\/$/, '');
      try {
        const res = await fetch(`${baseUrl}/api/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msg.payload)
        });
        const data = await res.json();
        const logs = Array.isArray(store.recentLogs) ? store.recentLogs : [];
        const entry = {
          time: new Date().toLocaleTimeString('ar-SA'),
          chatName: msg.payload.chatName || 'قروب',
          photos: (msg.payload.images || []).length,
          ok: Boolean(data.ok),
          summary: data.analysis?.observationMessage || data.analysis?.itemsSummary || data.error || ''
        };
        chrome.storage.local.set({ recentLogs: [entry, ...logs].slice(0, 10) });
        sendResponse({ ok: Boolean(data.ok), data });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    });
    return true;
  }
});
