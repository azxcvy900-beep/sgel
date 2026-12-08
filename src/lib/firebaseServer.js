const RTDB_BASE = 'https://sjel-58f26-default-rtdb.firebaseio.com/whatsapp_monitor';

export const DEFAULT_BUSINESS_RULES = [
  {
    id: 'rule_car_3photos',
    title: 'اكتمال صور صيانة السيارة الثلاث + النص',
    detail:
      'كل معاملة سيارة في قروبات الشركات يجب أن تتضمن 3 صور: (1) صورة الاستمارة، (2) صورة عداد الكيلومترات الكلي، (3) صورة القطع أو المنتجات التي تم تغييرها، مع نص أسفل الصور يوضح ما تم القيام به.',
    active: true,
    createdAt: 1700000000000
  },
  {
    id: 'rule_odometer_check',
    title: 'تدقيق عداد الكيلومترات وتكرار القطع',
    detail:
      'إذا كانت قراءة عداد الكيلومترات أقل من القراءة المسجلة سابقاً لنفس السيارة، أو غير واضحة، أو تكرر تغيير نفس القطعة خلال مدة قصيرة، أرسل تنبيهاً في الدردشة الخاصة فوراً.',
    active: true,
    createdAt: 1700000000001
  }
];

async function rtdbPut(path, payload) {
  try {
    const res = await fetch(`${RTDB_BASE}/${path}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return res.ok;
  } catch (err) {
    console.warn(`Firebase PUT ${path} error:`, err.message);
    return false;
  }
}

async function rtdbGet(path) {
  try {
    const res = await fetch(`${RTDB_BASE}/${path}.json`, { cache: 'no-store' });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn(`Firebase GET ${path} error:`, err.message);
  }
  return null;
}

export async function pushOrderToFirebase(order) {
  return rtdbPut(`orders/${order.id}`, order);
}

export async function pushAlertToFirebase(alert) {
  return rtdbPut(`alerts/${alert.id}`, alert);
}

export async function pushMessageToFirebase(msg) {
  return rtdbPut(`messages/${msg.id}`, msg);
}

export async function pushVehicleRecordToFirebase(record) {
  return rtdbPut(`vehicles/${record.id}`, record);
}

export async function pushPrivateChatMessageToFirebase(chatMsg) {
  const ok = await rtdbPut(`privateChat/${chatMsg.id}`, chatMsg);
  // Keep latest 50 privateChat items to save database space (rules remain untouched)
  try {
    const all = await rtdbGet('privateChat');
    if (all && typeof all === 'object') {
      const sorted = Object.values(all)
        .filter(Boolean)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      if (sorted.length > 50) {
        const toDelete = sorted.slice(0, sorted.length - 50);
        await Promise.all(
          toDelete.map((item) =>
            fetch(`${RTDB_BASE}/privateChat/${item.id}.json`, { method: 'DELETE' }).catch(() => {})
          )
        );
      }
    }
  } catch {}
  return ok;
}

export async function clearPrivateChatFromFirebase() {
  try {
    const res = await fetch(`${RTDB_BASE}/privateChat.json`, { method: 'DELETE' });
    return res.ok;
  } catch (err) {
    console.warn('Firebase clear privateChat error:', err.message);
    return false;
  }
}

export async function saveBranchesToFirebase(branches) {
  return rtdbPut('branches', branches);
}

export async function getBranchesFromFirebase() {
  const data = await rtdbGet('branches');
  if (Array.isArray(data) && data.length > 0) return data;
  return null;
}

export async function getRulesContextFromFirebase() {
  const data = await rtdbGet('rules');
  if (data && typeof data === 'object') {
    const rawList = data.items
      ? Array.isArray(data.items)
        ? data.items
        : Object.values(data.items)
      : DEFAULT_BUSINESS_RULES;
    return {
      companySummary: data.companySummary || '',
      items: rawList.filter((r) => r && r.active !== false)
    };
  }
  return {
    companySummary: '',
    items: DEFAULT_BUSINESS_RULES
  };
}

export async function saveRulesContextToFirebase({ companySummary, items }) {
  return rtdbPut('rules', {
    companySummary: companySummary || '',
    items: Array.isArray(items) ? items : DEFAULT_BUSINESS_RULES,
    updatedAt: Date.now()
  });
}

export async function getRecentVehicleRecordsFromFirebase(limit = 40) {
  const data = await rtdbGet('vehicles');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

export async function getRecentPrivateChatFromFirebase(limit = 30) {
  const data = await rtdbGet('privateChat');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter(Boolean)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    .slice(-limit);
}

export async function getRecentOrdersFromFirebase(limit = 20) {
  const data = await rtdbGet('orders');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

export async function getRecentAlertsFromFirebase(limit = 20) {
  const data = await rtdbGet('alerts');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

export async function getRecentMessagesFromFirebase(limit = 100) {
  const data = await rtdbGet('messages');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter(Boolean)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, limit);
}

function normalizePlateCompact(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/[^A-Z0-9\u0621-\u064A]/g, '');
}

const SAUDI_AR_TO_EN = {
  ا: 'A',
  ب: 'B',
  ح: 'J',
  د: 'D',
  ر: 'R',
  س: 'S',
  ص: 'X',
  ط: 'T',
  ع: 'E',
  ق: 'G',
  ك: 'K',
  ل: 'L',
  م: 'Z',
  ن: 'N',
  ه: 'H',
  و: 'U',
  ي: 'V'
};

function canonicalSaudiPlate(str) {
  const norm = normalizePlateCompact(str);
  const digits = norm.replace(/[^\d]/g, '');
  const rawLetters = norm.replace(/[\d]/g, '');
  const mapped = Array.from(rawLetters).map((ch) => SAUDI_AR_TO_EN[ch] || ch);
  return {
    digits,
    letters: mapped.join(''),
    lettersRev: mapped.slice().reverse().join(''),
    raw: norm
  };
}

function extractPlateCandidatesFromLine(line = '') {
  const out = [];
  const str = String(line || '');
  // Match Arabic+digits or digits+Arabic or English+digits or digits+English within a close token
  const regex = /(?:[أ-ي]\s*[أ-ي]\s*[أ-ي]\s*\d{1,4}|\d{1,4}\s*[أ-ي]\s*[أ-ي]\s*[أ-ي]|[A-Za-z]{2,3}\s*\d{1,4}|\d{1,4}\s*[A-Za-z]{2,3})/g;
  let m;
  while ((m = regex.exec(str)) !== null) {
    out.push(m[0]);
  }
  return out;
}

function isInquiryOrBotText(text = '') {
  const t = String(text || '').trim();
  if (!t) return false;
  if (t.length <= 28 && /(هل|خل)\s*(في|به|له|لها|يوجد)?\s*طلب/.test(t)) return true;
  return /^(استفسار عن (وجود )?طلب|@966\d+|✅\s*يوجد طلب|يوجد طلب (قديم|ساري)|انتظر\s*⏳|نعم\s*✅|نعم،?\s*هذا (هو )?الطلب|هذا طلبها)/.test(
    t
  );
}

function extractNumbersToken(str) {
  const m = String(str || '').match(/\d{1,5}/g);
  return m || [];
}

function normalizeVinCompact(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Searches orders, vehicles, and raw WhatsApp messages from the last `maxAgeDays` (default 65 days)
 * matching a vehicle plate number, VIN (chassis number), or text query.
 */
export async function searchActiveRequestsInFirebase({
  plateNumber = '',
  vinNumber = '',
  queryText = '',
  maxAgeDays = 80,
  strictPlateOrVin = false
} = {}) {
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const [ordersData, messagesData, vehiclesData] = await Promise.all([
    rtdbGet('orders'),
    rtdbGet('messages'),
    rtdbGet('vehicles')
  ]);

  const normPlate = normalizePlateCompact(plateNumber);
  const qPlateCanon = canonicalSaudiPlate(plateNumber);
  const normVin = normalizeVinCompact(vinNumber);

  // Extract possible VIN tokens & keywords from free-form queryText
  const queryVinTokens = (String(queryText || '').toUpperCase().match(/[A-HJ-NPR-Z0-9]{10,17}/g) || []).map(
    normalizeVinCompact
  );

  // In strict vehicle lookup mode (WhatsApp "هل لها طلب"), refuse matching if we have neither valid plate nor VIN
  if (strictPlateOrVin && (!qPlateCanon.digits || qPlateCanon.digits.length < 2) && (!normVin || normVin.length < 6) && queryVinTokens.length === 0) {
    return { orders: [], messages: [], vehicles: [] };
  }

  const queryNormWords = strictPlateOrVin
    ? []
    : String(queryText || '')
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/[ة]/g, 'ه')
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 2 && !['هل', 'في', 'على', 'من', 'الى', 'عن', 'طلب', 'السيارة', 'المركبة', 'هذه', 'هاذي', 'له', 'لها'].includes(w));

  const matchesExactPlateCandidate = (candidateStr) => {
    if (!qPlateCanon.digits) return 0;
    const c = canonicalSaudiPlate(candidateStr);
    if (!c.digits || c.digits !== qPlateCanon.digits) return 0;
    if (c.raw === normPlate) return 100;
    if (
      qPlateCanon.letters &&
      c.letters &&
      (c.letters === qPlateCanon.letters || c.letters === qPlateCanon.lettersRev)
    ) {
      return 96;
    }
    return 0;
  };

  const scoreItem = (fieldsText, itemVin = '', itemPlate = '') => {
    const compactVinAll = normalizeVinCompact(fieldsText);
    const iVin = normalizeVinCompact(itemVin);

    let score = 0;
    if (normVin && normVin.length >= 6) {
      if (iVin && (iVin.includes(normVin) || normVin.includes(iVin))) score += 100;
      else if (compactVinAll.includes(normVin)) score += 90;
    }
    for (const qv of queryVinTokens) {
      if (qv.length >= 8 && (iVin.includes(qv) || compactVinAll.includes(qv))) score += 90;
    }

    if (normPlate && normPlate.length >= 3 && qPlateCanon.digits) {
      // 1) Check explicit plate field first
      if (itemPlate) {
        score = Math.max(score, matchesExactPlateCandidate(itemPlate));
      }
      // 2) Check per-line extracted plate candidates so letters from car 1 never mix with digits from car 2
      if (score === 0) {
        const lines = String(fieldsText || '').split(/\n+/);
        for (const line of lines) {
          for (const cand of extractPlateCandidatesFromLine(line)) {
            const pts = matchesExactPlateCandidate(cand);
            if (pts > score) score = pts;
          }
          // Also check strict boundary regex on the line directly
          const digitBoundary = new RegExp(`(?:^|[^\\d])${qPlateCanon.digits}(?:$|[^\\d])`);
          if (score === 0 && digitBoundary.test(line)) {
            const compactLine = normalizePlateCompact(line);
            const hasExactLetters =
              qPlateCanon.letters &&
              extractPlateCandidatesFromLine(line).some((cand) => {
                const cc = canonicalSaudiPlate(cand);
                return cc.letters === qPlateCanon.letters || cc.letters === qPlateCanon.lettersRev;
              });
            if (hasExactLetters || compactLine.includes(normPlate)) {
              score = 88;
            }
          }
        }
      }
    }

    if (score === 0 && !strictPlateOrVin && queryNormWords.length > 0 && !normPlate && !normVin) {
      const lowerField = normalizePlateCompact(fieldsText).toLowerCase();
      let wordHits = 0;
      for (const w of queryNormWords) {
        const nw = normalizePlateCompact(w).toLowerCase();
        if (nw && lowerField.includes(nw)) wordHits += 1;
      }
      if (wordHits > 0) score += wordHits * 15;
    }

    return score;
  };

  const matchedOrders = [];
  if (ordersData && typeof ordersData === 'object') {
    for (const o of Object.values(ordersData)) {
      if (!o) continue;
      const ts = o.createdAt || 0;
      if (ts && ts < cutoffMs) continue;
      if (isInquiryOrBotText(o.itemsSummary) || isInquiryOrBotText(o.rawMessage)) continue;
      const msgObj = o.messageId && messagesData ? messagesData[o.messageId] : null;
      if (msgObj?.analysis?.isOrderLookup) continue;
      // If order already has a specific plateNumber and user asked for a DIFFERENT plate, skip multi-blob false hits
      if (normPlate && o.plateNumber) {
        const qC = canonicalSaudiPlate(normPlate);
        const oC = canonicalSaudiPlate(o.plateNumber);
        if (qC.digits && oC.digits && qC.digits !== oC.digits) continue;
      }
      const blob = [o.plateNumber, o.vinNumber, o.carModel, o.itemsSummary, o.rawMessage, o.customerName, o.branchName]
        .filter(Boolean)
        .join(' ');
      const s = scoreItem(blob, o.vinNumber, o.plateNumber);
      if (s > 0) {
        const hasVinOrEmailFmt = Boolean(o.vinNumber || /----/.test(o.rawMessage || ''));
        matchedOrders.push({
          ...o,
          phone: o.phone || msgObj?.phone || '',
          quotedStub: o.quotedStub || msgObj?.quotedStub || null,
          _score: s + (hasVinOrEmailFmt ? 40 : 0),
          _source: 'order'
        });
      }
    }
  }

  const matchedMessages = [];
  if (messagesData && typeof messagesData === 'object') {
    for (const m of Object.values(messagesData)) {
      if (!m || m.fromMe) continue;
      const mid = String(m.id || '');
      if (mid.startsWith('sent_') || mid.startsWith('3EB0')) continue;
      if (m.analysis?.isOrderLookup || m.analysis?.intent === 'استفسار عن طلب') continue;
      if (isInquiryOrBotText(m.text) || isInquiryOrBotText(m.analysis?.itemsSummary)) continue;
      const ts = m.timestamp || 0;
      if (ts && ts < cutoffMs) continue;
      const blob = [
        m.text,
        m.chatName,
        m.senderName,
        m.analysis?.plateNumber,
        m.analysis?.vinNumber,
        m.analysis?.itemsSummary
      ]
        .filter(Boolean)
        .join(' ');
      const s = scoreItem(blob, m.analysis?.vinNumber, m.analysis?.plateNumber);
      if (s > 0) {
        const hasVinOrEmailFmt = Boolean(m.analysis?.vinNumber || /[A-HJ-NPR-Z0-9]{10,17}/.test(m.text || '') || /----/.test(m.text || ''));
        const isFocusedSingleOrder = (m.text || '').length < 240 ? 35 : 0;
        matchedMessages.push({
          ...m,
          _score: s + (hasVinOrEmailFmt ? 50 : 0) + isFocusedSingleOrder,
          _source: 'message'
        });
      }
    }
  }

  const matchedVehicles = [];
  if (vehiclesData && typeof vehiclesData === 'object') {
    for (const v of Object.values(vehiclesData)) {
      if (!v) continue;
      const ts = v.createdAt || 0;
      if (ts && ts < cutoffMs) continue;
      const blob = [v.plateNumber, v.vinNumber, v.carModel, v.rawMessage, ...(v.partsChanged || []), v.branchName]
        .filter(Boolean)
        .join(' ');
      const s = scoreItem(blob, v.vinNumber, v.plateNumber);
      if (s > 0) matchedVehicles.push({ ...v, _score: s, _source: 'vehicle' });
    }
  }

  matchedOrders.sort((a, b) => b._score - a._score || (b.createdAt || 0) - (a.createdAt || 0));
  matchedMessages.sort((a, b) => b._score - a._score || (b.timestamp || 0) - (a.timestamp || 0));
  matchedVehicles.sort((a, b) => b._score - a._score || (b.createdAt || 0) - (a.createdAt || 0));

  return {
    orders: matchedOrders.slice(0, 12),
    messages: matchedMessages.slice(0, 15),
    vehicles: matchedVehicles.slice(0, 10)
  };
}

/**
 * Formats a concise Arabic lookup summary of prior orders/messages (valid 1-2 months / 65 days)
 * for a queried vehicle plate or VIN.
 */
export async function lookupPriorVehicleRequestSummary({
  plateNumber = '',
  vinNumber = '',
  queryText = '',
  excludeMsgIds = [],
  maxAgeDays = 80
} = {}) {
  if (!plateNumber && !vinNumber && !queryText) {
    return { found: false, matches: [], summaryText: '' };
  }

  const res = await searchActiveRequestsInFirebase({
    plateNumber,
    vinNumber,
    queryText,
    maxAgeDays,
    strictPlateOrVin: true
  });

  const excluded = new Set(excludeMsgIds.filter(Boolean));
  const candidates = [];

  for (const o of res.orders) {
    if (excluded.has(o.messageId) || excluded.has(o.id)) continue;
    candidates.push({
      ts: o.createdAt || 0,
      score: o._score || 0,
      source: 'طلب مسجل',
      chatJid: o.chatJid || '',
      messageId: o.messageId || '',
      phone: o.phone || '',
      quotedStub: o.quotedStub || null,
      branchName: o.branchName || '',
      plateNumber: o.plateNumber || '',
      vinNumber: o.vinNumber || '',
      text: o.itemsSummary || o.rawMessage || ''
    });
  }

  for (const m of res.messages) {
    if (excluded.has(m.id)) continue;
    if (isInquiryOrBotText(m.text)) continue;
    candidates.push({
      ts: m.timestamp || 0,
      score: m._score || 0,
      source: `رسالة (${m.chatName || m.senderName || 'واتساب'})`,
      chatJid: m.chatJid || '',
      messageId: m.id || '',
      phone: m.phone || '',
      quotedStub: m.quotedStub || null,
      branchName: m.chatName || '',
      plateNumber: m.analysis?.plateNumber || '',
      vinNumber: m.analysis?.vinNumber || '',
      text: m.text || ''
    });
  }

  candidates.sort((a, b) => (b.score - a.score) || (b.ts - a.ts));
  const top = candidates.slice(0, 3);
  if (top.length === 0) {
    return { found: false, matches: [], summaryText: '' };
  }

  const best = top[0];
  const daysAgo = best.ts ? Math.max(0, Math.round((Date.now() - best.ts) / 86400000)) : 0;
  const dateStr = best.ts ? new Date(best.ts).toLocaleDateString('ar-SA') : '';
  const summaryText = top
    .map((item) => {
      const d = item.ts ? Math.max(0, Math.round((Date.now() - item.ts) / 86400000)) : 0;
      const dt = item.ts ? new Date(item.ts).toLocaleDateString('ar-SA') : '';
      return `• [${item.source} — ${dt} (منذ ${d} يوم)] ${item.vinNumber ? `هيكل: ${item.vinNumber} | ` : ''}${item.plateNumber ? `لوحة: ${item.plateNumber} | ` : ''}${item.text}`;
    })
    .join('\n');

  return {
    found: true,
    bestMatch: { ...best, daysAgo, dateStr },
    matches: top,
    summaryText
  };
}

/**
 * Deletes records older than `maxAgeDays` (default 80 days) from orders, messages,
 * vehicles, and alerts while preserving rules and branches permanently.
 */
export async function pruneOldRecordsFromFirebase(maxAgeDays = 80) {
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const targets = [
    { node: 'orders', tsField: 'createdAt' },
    { node: 'messages', tsField: 'timestamp' },
    { node: 'vehicles', tsField: 'createdAt' },
    { node: 'alerts', tsField: 'createdAt' }
  ];

  let deletedTotal = 0;
  const details = {};

  for (const { node, tsField } of targets) {
    let count = 0;
    try {
      const data = await rtdbGet(node);
      if (data && typeof data === 'object') {
        const toRemove = Object.entries(data).filter(([, val]) => {
          if (!val || typeof val !== 'object') return false;
          const ts = Number(val[tsField] || val.createdAt || val.timestamp || 0);
          return ts > 0 && ts < cutoffMs;
        });

        // Batch deletes in chunks of 20
        for (let i = 0; i < toRemove.length; i += 20) {
          const chunk = toRemove.slice(i, i + 20);
          await Promise.all(
            chunk.map(([key]) =>
              fetch(`${RTDB_BASE}/${node}/${encodeURIComponent(key)}.json`, { method: 'DELETE' }).catch(() => {})
            )
          );
          count += chunk.length;
        }
      }
    } catch (err) {
      console.warn(`Prune ${node} error:`, err.message);
    }
    details[node] = count;
    deletedTotal += count;
  }

  return { ok: true, maxAgeDays, deletedTotal, details };
}

export async function patchFirebaseNode(path, patch) {
  try {
    const res = await fetch(`${RTDB_BASE}/${path}.json`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    return res.ok;
  } catch (err) {
    console.warn(`Firebase PATCH ${path} error:`, err.message);
    return false;
  }
}
