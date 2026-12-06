(function () {
  if (window.__geminiMonitorInjected) return;
  window.__geminiMonitorInjected = true;

  const seenIds = new Set();
  let batchState = null;
  let autoEnabled = true;
  let allowedGroups = [];

  chrome.storage.local.get(['autoEnabled', 'allowedGroups'], (res) => {
    if (typeof res.autoEnabled === 'boolean') autoEnabled = res.autoEnabled;
    if (Array.isArray(res.allowedGroups)) allowedGroups = res.allowedGroups;
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.autoEnabled) autoEnabled = Boolean(changes.autoEnabled.newValue);
    if (changes.allowedGroups) allowedGroups = changes.allowedGroups.newValue || [];
  });

  function getActiveChatName() {
    const headerTitle =
      document.querySelector('#main header span[dir="auto"][title]') ||
      document.querySelector('#main header span[dir="auto"]');
    return headerTitle ? (headerTitle.getAttribute('title') || headerTitle.textContent || '').trim() : 'واتساب ويب';
  }

  function isChatAllowed(chatName) {
    if (!allowedGroups || allowedGroups.length === 0) return true;
    const norm = chatName.toLowerCase();
    return allowedGroups.some((g) => g && norm.includes(g.toLowerCase()));
  }

  async function imageElementToBase64(imgEl) {
    try {
      const src = imgEl?.src || '';
      if (!src || (!src.startsWith('blob:') && !src.startsWith('data:'))) return null;
      if (imgEl.naturalWidth < 120 || imgEl.naturalHeight < 120) return null; // skip avatars/emojis

      const maxDim = 1024;
      let w = imgEl.naturalWidth;
      let h = imgEl.naturalHeight;
      if (w > maxDim || h > maxDim) {
        if (w >= h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(imgEl, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      return { mimeType: 'image/jpeg', base64: dataUrl };
    } catch {
      return null;
    }
  }

  function extractBubbleText(bubbleEl) {
    const textNodes = bubbleEl.querySelectorAll('span.selectable-text, span[data-testid="selectable-text"]');
    const parts = [];
    textNodes.forEach((n) => {
      const t = (n.innerText || n.textContent || '').trim();
      if (t) parts.push(t);
    });
    return parts.join('\n').trim();
  }

  function extractSenderName(bubbleEl, fallbackChat) {
    const prePlain = bubbleEl.querySelector('[data-pre-plain-text]');
    const raw = prePlain?.getAttribute('data-pre-plain-text') || '';
    const match = raw.match(/\]\s*([^:]+):/);
    if (match && match[1]) return match[1].trim();
    const authorSpan = bubbleEl.querySelector('span[aria-label]');
    return authorSpan ? authorSpan.textContent.trim() : fallbackChat;
  }

  async function flushBatch() {
    if (!batchState) return;
    const current = batchState;
    batchState = null;

    const combinedText = current.texts.join('\n').trim();
    if (!combinedText && current.images.length === 0) return;

    updatePillStatus(`⏳ جاري إرسال (${current.images.length} صور) لجمناي...`, '#f59e0b');

    chrome.runtime.sendMessage(
      {
        type: 'SEND_BATCH_TO_GEMINI',
        payload: {
          messageText: combinedText,
          images: current.images.slice(0, 6),
          senderName: current.senderName,
          chatName: current.chatName,
          isGroup: true,
          saveToFirebase: true
        }
      },
      (response) => {
        if (response?.ok) {
          const hasNote = response.data?.analysis?.hasObservationOrAnomaly;
          updatePillStatus(
            hasNote ? '⚠️ تم الفحص — توجد ملاحظة في الدردشة الخاصة!' : '✅ تم فحص وتوثيق السيارة بنجاح',
            hasNote ? '#f43f5e' : '#10b981'
          );
        } else {
          updatePillStatus('❌ تعذر الإرسال — تأكد من الرابط والمفتاح', '#ef4444');
        }
      }
    );
  }

  function queueMessage(chatName, senderName, text, imgs) {
    if (batchState?.timer) clearTimeout(batchState.timer);
    if (!batchState || batchState.chatName !== chatName) {
      batchState = {
        chatName,
        senderName,
        texts: [],
        images: [],
        timer: null
      };
    }
    if (text) batchState.texts.push(text);
    for (const img of imgs) {
      if (batchState.images.length < 6) batchState.images.push(img);
    }
    batchState.timer = setTimeout(flushBatch, 5500);
    updatePillStatus(`📥 جاري تجميع الرسالة (${batchState.images.length} صور)...`, '#38bdf8');
  }

  async function inspectBubble(bubbleEl) {
    const dataId = bubbleEl.getAttribute('data-id') || '';
    if (!dataId || seenIds.has(dataId)) return;
    seenIds.add(dataId);

    // Ignore outgoing messages ('true_...') in auto-mode
    if (dataId.startsWith('true_')) return;

    const chatName = getActiveChatName();
    if (!isChatAllowed(chatName)) return;

    const text = extractBubbleText(bubbleEl);
    const imgs = [];
    const imgEls = bubbleEl.querySelectorAll('img[src^="blob:"], img[src^="data:"]');
    for (const el of imgEls) {
      const converted = await imageElementToBase64(el);
      if (converted) imgs.push(converted);
    }

    if (!text && imgs.length === 0) return;
    const senderName = extractSenderName(bubbleEl, chatName);
    queueMessage(chatName, senderName, text, imgs);
  }

  async function manualCaptureRecent() {
    const main = document.querySelector('#main');
    if (!main) {
      updatePillStatus('افتح أي قروب واتساب أولاً', '#f59e0b');
      return;
    }
    const chatName = getActiveChatName();
    const bubbles = Array.from(main.querySelectorAll('div[data-id]')).slice(-6);
    if (bubbles.length === 0) {
      updatePillStatus('لم يتم العثور على رسائل ظاهرة', '#f59e0b');
      return;
    }

    const texts = [];
    const images = [];
    let senderName = chatName;

    for (const b of bubbles) {
      const dataId = b.getAttribute('data-id') || '';
      if (dataId.startsWith('true_')) continue;
      const t = extractBubbleText(b);
      if (t) texts.push(t);
      senderName = extractSenderName(b, chatName) || senderName;
      const imgEls = b.querySelectorAll('img[src^="blob:"], img[src^="data:"]');
      for (const el of imgEls) {
        if (images.length >= 6) break;
        const c = await imageElementToBase64(el);
        if (c) images.push(c);
      }
    }

    if (texts.length === 0 && images.length === 0) {
      updatePillStatus('لا توجد صور أو نصوص واردة في آخر الرسائل', '#f59e0b');
      return;
    }

    batchState = {
      chatName,
      senderName,
      texts: texts.slice(-3),
      images,
      timer: null
    };
    await flushBatch();
  }

  // Floating subtle control pill inside WhatsApp Web
  let pillStatusEl = null;
  function updatePillStatus(text, color) {
    if (!pillStatusEl) return;
    pillStatusEl.textContent = text;
    if (color) pillStatusEl.style.color = color;
  }

  function injectControlPill() {
    if (document.getElementById('gemini-wa-pill')) return;
    const wrap = document.createElement('div');
    wrap.id = 'gemini-wa-pill';
    wrap.dir = 'rtl';
    wrap.style.cssText =
      'position:fixed;bottom:16px;left:16px;z-index:999999;background:#0f172a;color:#f8fafc;border:1px solid #10b981;border-radius:14px;padding:10px 14px;font-family:Segoe UI,Tahoma,sans-serif;font-size:12px;box-shadow:0 10px 30px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:6px;max-width:290px;';

    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700;display:flex;align-items:center;justify-content:space-between;gap:8px;';
    title.innerHTML = '<span>🛡️ رقيب جمناي متصل</span>';

    pillStatusEl = document.createElement('div');
    pillStatusEl.style.cssText = 'font-size:11px;color:#94a3b8;';
    pillStatusEl.textContent = autoEnabled ? 'المراقبة التلقائية للقروب مفعّلة' : 'المراقبة التلقائية متوقفة';

    const btn = document.createElement('button');
    btn.textContent = '📤 فحص آخر الصور والنص في هذا القروب';
    btn.style.cssText =
      'background:#059669;color:#fff;border:none;border-radius:8px;padding:7px 10px;font-weight:700;font-size:11px;cursor:pointer;';
    btn.addEventListener('click', manualCaptureRecent);

    wrap.appendChild(title);
    wrap.appendChild(pillStatusEl);
    wrap.appendChild(btn);
    document.body.appendChild(wrap);
  }

  // Watch incoming messages when autoEnabled is ON
  let initializedChat = false;
  const observer = new MutationObserver(() => {
    injectControlPill();
    if (!autoEnabled) return;
    const main = document.querySelector('#main');
    if (!main) {
      initializedChat = false;
      return;
    }
    const bubbles = main.querySelectorAll('div[data-id]');
    if (!initializedChat) {
      // Mark already-loaded history so we don't spam old chats on first open
      bubbles.forEach((b) => {
        const id = b.getAttribute('data-id');
        if (id) seenIds.add(id);
      });
      initializedChat = true;
      return;
    }
    bubbles.forEach((b) => inspectBubble(b));
  });

  observer.observe(document.body, { childList: true, subtree: true });
  setTimeout(injectControlPill, 2500);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'MANUAL_CAPTURE') {
      manualCaptureRecent().then(() => sendResponse({ ok: true }));
      return true;
    }
  });
})();
