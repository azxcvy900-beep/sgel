const RTDB_BASE = 'https://sjel-58f26-default-rtdb.firebaseio.com/whatsapp_monitor';

export const CONSOLIDATED_COMPANY_SUMMARY =
  'نظام مراقبة لـ 19 قروب صيانة (3 أطراف: العمال ومسؤولو الورش، فريق المنسقين، ومسؤول الطلبات). يلتزم بالردود القصيرة البشرية بدون ذكر رقم الهيكل: (1) التعميد الوارد من المسؤول يُحفظ صامتاً ويؤكد عند السؤال (< 30 يوم: نعم هذا طلبها 👆، >= 30 يوم: سؤال المسؤول هل ساري أم أغلق، والملغي مقفول). (2) الاستحقاق: زيت المكينة والسيفون كل 6,450–7,000 كم، وفلاتر الهواء والديزل والمكيف كل 19,500–20,000 كم، وزيت القير تعميد فقط. (3) تقارير التشييك والفحص وصور الخلل والأعطال تبقى صامتة تماماً في القروب بدون طلب عداد أو استمارة، وإذا اشتبه النظام يسأل المدير على واتسابه الخاص.';

export const DEFAULT_BUSINESS_RULES = [
  {
    id: 'rule_car_3photos',
    title: 'اكتمال صور صيانة السيارة الثلاث + النص',
    detail:
      'كل تقرير تنفيذ صيانة في القروبات يجب أن يتضمن 3 صور: (1) صورة الاستمارة، (2) صورة العداد الكلي، (3) صورة القطع/الزيت الجديد، مع نص يوضح ما تم تغييره. وعند اكتمالها ومطابقتها يتم التفاعل بعلامة (✅).',
    active: true,
    createdAt: 1700000000000
  },
  {
    id: 'rule_odometer_check',
    title: 'تدقيق العداد الكلي (ليس عداد الرحلات) ومطابقة اللوحة',
    detail:
      'يجب أن تكون صورة العداد للعداد الكلي (ODO) وليس عداد الرحلات (Trip)، وأن لا تقل القراءة عن المسجل سابقاً، مع مطابقة اللوحة بين الصورة والاستمارة والنص، وتنسيقها بأحرف عربية وأرقام إنجليزية.',
    active: true,
    createdAt: 1700000000001
  },
  {
    id: 'rule_taameed_vs_estihqaq',
    title: 'نظام التعميد مقابل الاستحقاق (الزيوت والفلاتر)',
    detail:
      'إذا وُجد تعميد (< 30 يوماً و غير ملغي) يُعتمد فوراً بغض النظر عن الممشى. عند عدم وجود تعميد: زيت المكينة وفلتر الزيت (السيفون) كل 6,450–7,000 كم؛ فلاتر الهواء والديزل والمكيف كل 19,500–20,000 كم؛ وزيت القير يلزمه تعميد دائماً.',
    active: true,
    createdAt: 1700000000002
  },
  {
    id: 'rule_silent_orders_and_cancel',
    title: 'صمت التعميدات وتقارير الأعطال والتشييك وإلغاء الطلبات',
    detail:
      'الطلبات/الإيميلات الواردة وطلبات مسؤول الطلبات (حتى بصورة لوحة + غيار زيت) وتقارير التشييك والفحص وصور الخلل والأعطال (التي تظهر معها اللوحة أو الاستمارة) تبقى صامتة تماماً في القروب ولا يُطلب عليها عداد أو استمارة أو قطع. وعند وصول "تم إلغاء الطلب" أو "ملغي" يُقفل الطلب فوراً، وإذا اشتبه النظام في طبيعة الصور يسأل المدير على الخاص.',
    active: true,
    createdAt: 1700000000003
  },
  {
    id: 'rule_human_short_replies',
    title: 'اختصار الردود ومنع رقم الهيكل وفصل المركبات',
    detail:
      'تكون الردود في القروبات قصيرة وبشرية بدون ذكر رقم الهيكل (VIN) أو ممشى الكيلومترات الزائد، وفصل كل مركبة عن الأخرى في الطلبات المتعددة، ومتابعة حالات "جاري العمل" حتى تكتمل.',
    active: true,
    createdAt: 1700000000004
  },
  {
    id: 'rule_ask_manager_uncertain',
    title: 'سؤال المدير عند الحيرة أو عدم وضوح الحالة',
    detail:
      'عند أي رسالة أو صورة أو موقف جديد يحتار فيه النظام أو تكون اللوحة/النية غير واضحة، لا يخمن في القروب بل يسأل المدير مباشرة على الخاص ليتعلم الحكم الصحيح.',
    active: true,
    createdAt: 1700000000005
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

export async function pushPendingClarificationToFirebase(item) {
  const ok = await rtdbPut(`pendingClarifications/${item.id}`, item);
  try {
    const all = await rtdbGet('pendingClarifications');
    if (all && typeof all === 'object') {
      const sorted = Object.values(all)
        .filter(Boolean)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      if (sorted.length > 15) {
        const toDel = sorted.slice(0, sorted.length - 15);
        await Promise.all(
          toDel.map((x) =>
            fetch(`${RTDB_BASE}/pendingClarifications/${x.id}.json`, { method: 'DELETE' }).catch(() => {})
          )
        );
      }
    }
  } catch {}
  return ok;
}

export async function getOpenClarificationsFromFirebase(limit = 8) {
  const data = await rtdbGet('pendingClarifications');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter((c) => c && !c.resolved)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

export async function resolveClarificationsInFirebase(ids = []) {
  for (const id of ids || []) {
    if (!id) continue;
    await patchFirebaseNode(`pendingClarifications/${id}`, {
      resolved: true,
      resolvedAt: Date.now()
    });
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
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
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
  const cancelledOrders = [];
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
        if (o.status === 'ملغي') {
          cancelledOrders.push({
            ...o,
            _score: s,
            _cancelledAt: o.cancelledAt || o.createdAt || 0
          });
          continue;
        }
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

  const maxCancelledTsForQuery = cancelledOrders.reduce(
    (mx, co) => Math.max(mx, co.cancelledAt || co.createdAt || 0),
    0
  );

  const matchedMessages = [];
  if (messagesData && typeof messagesData === 'object') {
    for (const m of Object.values(messagesData)) {
      if (!m || m.fromMe) continue;
      if (m.cancelled || m.orderStatus === 'ملغي') continue;
      const mid = String(m.id || '');
      if (mid.startsWith('sent_') || mid.startsWith('3EB0')) continue;
      if (m.analysis?.isOrderLookup || m.analysis?.intent === 'استفسار عن طلب' || m.analysis?.isOrderCancellation) continue;
      if (isInquiryOrBotText(m.text) || isInquiryOrBotText(m.analysis?.itemsSummary)) continue;
      const ts = m.timestamp || 0;
      if (ts && ts < cutoffMs) continue;
      if (cancelledOrders.some((co) => co.messageId === mid)) continue;
      if (
        maxCancelledTsForQuery > 0 &&
        ts <= maxCancelledTsForQuery &&
        matchedOrders.every((mo) => (mo.createdAt || 0) <= maxCancelledTsForQuery)
      ) {
        continue;
      }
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
    vehicles: matchedVehicles.slice(0, 10),
    cancelledOrders: cancelledOrders.sort((a, b) => (b._cancelledAt || 0) - (a._cancelledAt || 0)).slice(0, 5)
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
    const latestCancelled = res.cancelledOrders?.[0] || null;
    return {
      found: false,
      matches: [],
      summaryText: '',
      recentCancelled: latestCancelled
        ? {
            id: latestCancelled.id,
            plateNumber: latestCancelled.plateNumber || '',
            cancelledAt: latestCancelled.cancelledAt || latestCancelled.createdAt || 0,
            dateStr: latestCancelled.cancelledAt
              ? new Date(latestCancelled.cancelledAt).toLocaleDateString('ar-SA')
              : ''
          }
        : null
    };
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
    summaryText,
    recentCancelled: null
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

export async function getManagerSettingsFromFirebase() {
  return rtdbGet('settings');
}

export async function saveManagerSettingsToFirebase(settings) {
  return rtdbPut('settings', settings);
}

export async function getSchedulerStateFromFirebase() {
  return (await rtdbGet('schedulerState')) || {};
}

export async function patchSchedulerStateInFirebase(patch) {
  return patchFirebaseNode('schedulerState', patch);
}

const DEFAULT_GROUP_ROLES_CONFIG = {
  dispatcherPhones: ['966539893200'],
  dispatcherName: 'مسؤول الطلبات',
  coordinatorPhones: [],
  groups: {}
};

function normalizeRolePhone(raw) {
  const digits = String(raw || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('05') && digits.length === 10) return `966${digits.slice(1)}`;
  if (digits.startsWith('5') && digits.length === 9) return `966${digits}`;
  return digits;
}

export async function getGroupRolesConfigFromFirebase() {
  const data = await rtdbGet('groupRoles');
  if (!data || typeof data !== 'object') {
    return { ...DEFAULT_GROUP_ROLES_CONFIG, groups: {} };
  }
  const dispatcherPhones = Array.isArray(data.dispatcherPhones) && data.dispatcherPhones.length > 0
    ? data.dispatcherPhones.map(normalizeRolePhone).filter(Boolean)
    : [...DEFAULT_GROUP_ROLES_CONFIG.dispatcherPhones];
  const coordinatorPhones = Array.isArray(data.coordinatorPhones)
    ? data.coordinatorPhones.map(normalizeRolePhone).filter(Boolean)
    : [];
  const groups = data.groups && typeof data.groups === 'object' ? data.groups : {};
  return {
    dispatcherPhones,
    dispatcherName: data.dispatcherName || 'مسؤول الطلبات',
    coordinatorPhones,
    groups,
    updatedAt: data.updatedAt || null
  };
}

export async function saveGroupRolesConfigToFirebase(config) {
  const cleanGroups = {};
  const rawGroups = config?.groups && typeof config.groups === 'object' ? config.groups : {};
  for (const [jid, g] of Object.entries(rawGroups)) {
    if (!jid || !g) continue;
    cleanGroups[jid] = {
      jid,
      name: String(g.name || '').trim(),
      city: String(g.city || '').trim(),
      supervisors: Array.isArray(g.supervisors)
        ? g.supervisors
            .filter((s) => s && (s.name || s.phone))
            .slice(0, 2)
            .map((s) => ({
              name: String(s.name || '').trim(),
              phone: normalizeRolePhone(s.phone || '')
            }))
        : [],
      requireThreePhotos: g.requireThreePhotos !== false,
      fridayReportEnabled: g.fridayReportEnabled !== false,
      customNote: String(g.customNote || '').trim()
    };
  }

  const payload = {
    dispatcherPhones: Array.isArray(config?.dispatcherPhones) && config.dispatcherPhones.length > 0
      ? config.dispatcherPhones.map(normalizeRolePhone).filter(Boolean)
      : [...DEFAULT_GROUP_ROLES_CONFIG.dispatcherPhones],
    dispatcherName: String(config?.dispatcherName || 'مسؤول الطلبات').trim(),
    coordinatorPhones: Array.isArray(config?.coordinatorPhones)
      ? config.coordinatorPhones.map(normalizeRolePhone).filter(Boolean)
      : [],
    groups: cleanGroups,
    updatedAt: Date.now()
  };

  await rtdbPut('groupRoles', payload);
  return payload;
}

function getRiyadhDateKey(ts = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

function doesVehicleStrictlyMatch(recPlate, recVin, targetPlate, targetVin) {
  const cVin = normalizeVinCompact(targetVin);
  const rVin = normalizeVinCompact(recVin);
  if (cVin.length >= 8 && rVin.length >= 8 && cVin === rVin) {
    return true;
  }

  const tp = canonicalSaudiPlate(targetPlate);
  const rp = canonicalSaudiPlate(recPlate);
  if (tp.digits.length >= 2 && rp.digits.length >= 2 && tp.digits === rp.digits) {
    if (tp.letters && rp.letters) {
      return tp.letters === rp.letters || tp.letters === rp.lettersRev;
    }
    return tp.digits.length >= 4 && !tp.letters && !rp.letters;
  }
  return false;
}

/**
 * Marks matching open work orders ('مفتوح' / 'جديد' / 'يحتاج تدخل') as 'مكتمل'
 * once a completed maintenance record arrives for the same vehicle.
 */
export async function closeMatchingOpenOrdersInFirebase({
  plateNumber = '',
  vinNumber = '',
  chatJid = '',
  completedVehicleId = '',
  completedSummary = '',
  closedAt = Date.now(),
  maxAgeDays = 80
}) {
  if (!plateNumber && !vinNumber) return { closedCount: 0, closedOrders: [] };
  const ordersRaw = await rtdbGet('orders');
  if (!ordersRaw || typeof ordersRaw !== 'object') return { closedCount: 0, closedOrders: [] };

  const cutoff = closedAt - maxAgeDays * 24 * 60 * 60 * 1000;
  const openMatches = Object.values(ordersRaw).filter((o) => {
    if (!o || !o.id) return false;
    if (o.status === 'مكتمل' || o.status === 'مغلق' || o.status === 'ملغي') return false;
    if (o.createdAt && o.createdAt < cutoff) return false;
    const sameVehicle = doesVehicleStrictlyMatch(o.plateNumber, o.vinNumber, plateNumber, vinNumber);
    if (!sameVehicle) return false;
    return !chatJid || !o.chatJid || o.chatJid === chatJid || normalizeVinCompact(vinNumber).length >= 8;
  });

  if (openMatches.length === 0) return { closedCount: 0, closedOrders: [] };

  const closedOrders = [];
  for (const ord of openMatches) {
    const ok = await patchFirebaseNode(`orders/${ord.id}`, {
      status: 'مكتمل',
      closedAt,
      completedVehicleId: completedVehicleId || '',
      completedSummary: (completedSummary || '').slice(0, 240)
    });
    if (ok) {
      closedOrders.push({ id: ord.id, plateNumber: ord.plateNumber, chatJid: ord.chatJid });
    }
  }

  return { closedCount: closedOrders.length, closedOrders };
}

/**
 * Marks matching open/prior work orders as 'ملغي' when a cancellation message
 * (e.g. "تم الغاء الطلب") arrives, locking them out of future lookups immediately.
 */
export async function cancelMatchingOrdersInFirebase({
  quotedMessageIds = [],
  plateNumber = '',
  vinNumber = '',
  chatJid = '',
  cancelledBy = '',
  cancelledAt = Date.now(),
  maxAgeDays = 80
} = {}) {
  const ordersRaw = await rtdbGet('orders');
  if (!ordersRaw || typeof ordersRaw !== 'object') {
    return { cancelledCount: 0, cancelledOrders: [] };
  }

  const quotedSet = new Set((quotedMessageIds || []).filter(Boolean));
  const cutoff = cancelledAt - maxAgeDays * 24 * 60 * 60 * 1000;
  const allOrders = Object.values(ordersRaw).filter((o) => o && o.id);

  let targets = [];
  if (quotedSet.size > 0) {
    targets = allOrders.filter((o) => {
      if (o.status === 'ملغي') return false;
      if (!quotedSet.has(o.messageId)) return false;
      if (plateNumber || vinNumber) {
        return doesVehicleStrictlyMatch(o.plateNumber, o.vinNumber, plateNumber, vinNumber);
      }
      return true;
    });
  }

  if (targets.length === 0 && (plateNumber || vinNumber)) {
    targets = allOrders.filter((o) => {
      if (o.status === 'ملغي') return false;
      if (o.createdAt && o.createdAt < cutoff) return false;
      const sameVehicle = doesVehicleStrictlyMatch(o.plateNumber, o.vinNumber, plateNumber, vinNumber);
      if (!sameVehicle) return false;
      return !chatJid || !o.chatJid || o.chatJid === chatJid || normalizeVinCompact(vinNumber).length >= 8;
    });
  }

  if (targets.length === 0) {
    return { cancelledCount: 0, cancelledOrders: [] };
  }

  const cancelledOrders = [];
  const touchedMessageIds = new Set();
  for (const ord of targets) {
    const ok = await patchFirebaseNode(`orders/${ord.id}`, {
      status: 'ملغي',
      cancelledAt,
      cancelledBy: cancelledBy || ''
    });
    if (ok) {
      cancelledOrders.push({ id: ord.id, plateNumber: ord.plateNumber || '', messageId: ord.messageId || '' });
      if (ord.messageId) touchedMessageIds.add(ord.messageId);
    }
  }

  // Only flag the parent message cancelled if no active non-cancelled orders remain on that messageId
  for (const mid of touchedMessageIds) {
    const hasRemainingActive = allOrders.some(
      (o) =>
        o.messageId === mid &&
        o.status !== 'ملغي' &&
        !cancelledOrders.some((c) => c.id === o.id)
    );
    if (!hasRemainingActive) {
      await patchFirebaseNode(`messages/${mid}`, {
        cancelled: true,
        orderStatus: 'ملغي'
      });
    }
  }

  return { cancelledCount: cancelledOrders.length, cancelledOrders };
}

/**
 * Audits a vehicle transaction against the last 80 days of vehicle maintenance records:
 * - Odometer regression (< previous reading)
 * - Oil change interval strictly by odometer delta (< minOilKm, default 6,500 km — never time-based!)
 * - Rapid repeat of non-oil major parts (< 14 days)
 */
export async function auditVehicleHistoryInFirebase({
  plateNumber = '',
  vinNumber = '',
  odometerKm = null,
  partsChanged = [],
  rawMessage = '',
  minOilKm = 6450,
  excludeMsgId = '',
  nowMs = Date.now()
}) {
  if (!plateNumber && !vinNumber) {
    return { anomalies: [], oilChangeNormal: false, prevOdometer: null };
  }
  const vehiclesRaw = await rtdbGet('vehicles');
  if (!vehiclesRaw || typeof vehiclesRaw !== 'object') {
    return { anomalies: [], oilChangeNormal: false, prevOdometer: null };
  }

  const cutoff = nowMs - 80 * 24 * 60 * 60 * 1000;
  const history = Object.values(vehiclesRaw)
    .filter((v) => {
      if (!v) return false;
      if (excludeMsgId && v.messageId === excludeMsgId) return false;
      if (v.createdAt && v.createdAt < cutoff) return false;
      return doesVehicleStrictlyMatch(v.plateNumber, v.vinNumber, plateNumber, vinNumber);
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (history.length === 0) {
    return { anomalies: [], oilChangeNormal: false, prevOdometer: null };
  }

  const anomalies = [];
  const currKm = typeof odometerKm === 'number' && Number.isFinite(odometerKm) ? odometerKm : null;

  // 1. Check odometer regression against most recent record with odometer
  const latestWithKm = history.find((v) => typeof v.odometerKm === 'number' && Number.isFinite(v.odometerKm));
  if (currKm !== null && latestWithKm && currKm < latestWithKm.odometerKm) {
    anomalies.push({
      type: 'odometer_regression',
      severity: 'critical',
      title: `تراجع قراءة العداد (${plateNumber || vinNumber})`,
      message: `⚠️ قراءة العداد الحالية (${currKm.toLocaleString('en-US')} كم) أقل من آخر قراءة مسجلة للمركبة (${latestWithKm.odometerKm.toLocaleString('en-US')} كم) بتاريخ ${new Date(latestWithKm.createdAt).toLocaleDateString('ar-SA')}.`
    });
  }

  // 2. Oil change check strictly by odometer delta (6,500 - 7,000 km standard)
  const partsText = [...(Array.isArray(partsChanged) ? partsChanged : []), rawMessage || ''].join(' ');
  const isOilChange = /(زيت|oil|تبديل\s*زيت|تغيير\s*زيت)/i.test(partsText);
  let oilChangeNormal = false;

  if (isOilChange) {
    const prevOilWithKm = history.find((v) => {
      if (typeof v.odometerKm !== 'number' || !Number.isFinite(v.odometerKm)) return false;
      const vt = [...(Array.isArray(v.partsChanged) ? v.partsChanged : []), v.rawMessage || ''].join(' ');
      return /(زيت|oil|تبديل\s*زيت|تغيير\s*زيت)/i.test(vt);
    });

    if (prevOilWithKm && currKm !== null) {
      const kmDiff = currKm - prevOilWithKm.odometerKm;
      const daysDiff = Math.max(0, Math.round((nowMs - (prevOilWithKm.createdAt || nowMs)) / (24 * 60 * 60 * 1000)));
      if (kmDiff >= 0 && kmDiff < minOilKm) {
        anomalies.push({
          type: 'early_oil_change',
          severity: 'warning',
          title: `تنبيه تغيير زيت مبكر (${plateNumber || vinNumber})`,
          message: `⚠️ تم تغيير الزيت بعد قطع ${kmDiff.toLocaleString('en-US')} كم فقط منذ آخر تغيير (القراءة السابقة: ${prevOilWithKm.odometerKm.toLocaleString('en-US')} كم، الحالية: ${currKm.toLocaleString('en-US')} كم، منذ ${daysDiff} يوم) — المعيار المطلوب ${minOilKm.toLocaleString('en-US')} - 7,000 كم.`
        });
      } else if (kmDiff >= minOilKm) {
        oilChangeNormal = true;
      }
    }
  }

  // 3. Non-oil major parts repeat within 14 days
  const nonOilKeywords = [
    { key: 'بطارية', re: /(بطاريه|بطارية|battery)/i },
    { key: 'كفرات', re: /(كفر|كفرات|tire)/i },
    { key: 'فحمات', re: /(فحمات|قماش|brake)/i },
    { key: 'بواجي', re: /(بواجي|spark)/i },
    { key: 'دينمو', re: /(دينمو|alternator)/i },
    { key: 'سلف', re: /(سلف|starter)/i }
  ];
  const recentCutoff14d = nowMs - 14 * 24 * 60 * 60 * 1000;
  for (const item of nonOilKeywords) {
    if (!item.re.test(partsText)) continue;
    const prevSamePart = history.find((v) => {
      if ((v.createdAt || 0) < recentCutoff14d) return false;
      const vt = [...(Array.isArray(v.partsChanged) ? v.partsChanged : []), v.rawMessage || ''].join(' ');
      return item.re.test(vt);
    });
    if (prevSamePart) {
      const daysAgo = Math.max(0, Math.round((nowMs - prevSamePart.createdAt) / (24 * 60 * 60 * 1000)));
      anomalies.push({
        type: 'duplicate_part',
        severity: 'warning',
        title: `تكرار تغيير ${item.key} (${plateNumber || vinNumber})`,
        message: `⚠️ تم تسجيل تغيير "${item.key}" لنفس المركبة قبل ${daysAgo} يوم (${new Date(prevSamePart.createdAt).toLocaleDateString('ar-SA')}) — يرجى التحقق قبل الاعتماد.`
      });
      break;
    }
  }

  return {
    anomalies,
    oilChangeNormal,
    prevOdometer: latestWithKm ? latestWithKm.odometerKm : null
  };
}

/**
 * Returns open (uncompleted) orders grouped per WhatsApp group JID for Friday reminders.
 */
export async function getOpenOrdersGroupedByChat({ maxAgeDays = 80 } = {}) {
  const [ordersRaw, rolesCfg] = await Promise.all([
    rtdbGet('orders'),
    getGroupRolesConfigFromFirebase().catch(() => ({ groups: {} }))
  ]);
  if (!ordersRaw || typeof ordersRaw !== 'object') return [];

  const nowMs = Date.now();
  const cutoff = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  const byChat = new Map();

  for (const ord of Object.values(ordersRaw)) {
    if (!ord || !ord.chatJid || !String(ord.chatJid).endsWith('@g.us')) continue;
    const grpRule = rolesCfg?.groups?.[ord.chatJid];
    if (grpRule && grpRule.fridayReportEnabled === false) continue;
    if (ord.status === 'مكتمل' || ord.status === 'مغلق' || ord.status === 'ملغي') continue;
    if (ord.createdAt && ord.createdAt < cutoff) continue;

    if (!byChat.has(ord.chatJid)) {
      byChat.set(ord.chatJid, {
        chatJid: ord.chatJid,
        branchName: grpRule?.city || grpRule?.name || ord.branchName || ord.customerName || 'القروب',
        orders: []
      });
    }
    byChat.get(ord.chatJid).orders.push(ord);
  }

  return Array.from(byChat.values())
    .map((g) => ({
      ...g,
      orders: g.orders.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    }))
    .filter((g) => g.orders.length > 0);
}

/**
 * Builds a clean, simple Arabic daily summary for the manager's WhatsApp.
 */
export async function buildDailyManagerSummaryText({ nowMs = Date.now() } = {}) {
  const [ordersRaw, vehiclesRaw, alertsRaw] = await Promise.all([
    rtdbGet('orders'),
    rtdbGet('vehicles'),
    rtdbGet('alerts')
  ]);

  const todayKey = getRiyadhDateKey(nowMs);
  const cutoff80 = nowMs - 80 * 24 * 60 * 60 * 1000;

  const orders = ordersRaw ? Object.values(ordersRaw).filter(Boolean) : [];
  const vehicles = vehiclesRaw ? Object.values(vehiclesRaw).filter(Boolean) : [];
  const alerts = alertsRaw ? Object.values(alertsRaw).filter(Boolean) : [];

  const ordersToday = orders.filter((o) => o.createdAt && getRiyadhDateKey(o.createdAt) === todayKey);
  const completedToday = orders.filter((o) => o.closedAt && getRiyadhDateKey(o.closedAt) === todayKey);
  const vehiclesToday = vehicles.filter((v) => v.createdAt && getRiyadhDateKey(v.createdAt) === todayKey);
  const openOrders = orders.filter(
    (o) => (!o.createdAt || o.createdAt >= cutoff80) && o.status !== 'مكتمل' && o.status !== 'مغلق' && o.status !== 'ملغي'
  );
  const alertsToday = alerts.filter((a) => a.createdAt && getRiyadhDateKey(a.createdAt) === todayKey && !a.resolved);

  const branchCounts = new Map();
  for (const v of vehiclesToday) {
    const b = v.branchName || v.chatName || 'غير محدد';
    branchCounts.set(b, (branchCounts.get(b) || 0) + 1);
  }
  const branchLines = Array.from(branchCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([b, c]) => `• ${b}: ${c} معاملة`);

  const alertLines = alertsToday
    .slice(0, 5)
    .map((a) => `• ${a.title}`);

  const parts = [
    `📊 *الملخص اليومي للصيانة (${todayKey})*`,
    `• طلبات جديدة اليوم: *${ordersToday.length}*`,
    `• معاملات/سيارات منفذة اليوم: *${vehiclesToday.length}* (أُغلق ${completedToday.length} طلب)`,
    `• إجمالي الطلبات المفتوحة حالياً: *${openOrders.length}*`,
    `• تنبيهات اليوم المفتوحة: *${alertsToday.length}*`
  ];

  if (branchLines.length > 0) {
    parts.push('', '*أكثر القروبات حركة اليوم:*', ...branchLines);
  }
  if (alertLines.length > 0) {
    parts.push('', '*أبرز الملاحظات اليوم:*', ...alertLines);
  } else {
    parts.push('', '✅ لا توجد تنبيهات حرجة اليوم.');
  }

  parts.push('', '💬 _تقدر تسألني هنا مباشرة عن أي لوحة أو فرع أو طلب مفتوح._');
  return parts.join('\n');
}

const SERVICE_CATEGORIES = [
  { id: 'gearbox_oil', label: 'زيت قير', re: /(زيت\s*(?:ال)?(?:قير|جير|تروس|دبل)|غيار\s*(?:ال)?(?:قير|جير)|gear\s*oil|\batf\b)/i },
  { id: 'air_diesel_filters', label: 'فلاتر الهواء والديزل والمكيف', re: /(فلتر\s*(?:ال)?هواء|فلتر\s*(?:ال)?ديزل|فلتر\s*(?:ال)?مكيف|فلاتر\s*(?:ال)?(?:هواء|ديزل|مكيف)|هواء\s*و\s*ديزل|air\s*filter|diesel\s*filter|fuel\s*filter|cabin\s*filter|ac\s*filter)/i },
  { id: 'tires', label: 'كفرات', re: /(كفر|كفرات|اطار|اطارات|تاير|ترصيص|ميزان|\btires?\b)/i },
  { id: 'oil', label: 'زيت مكينة', re: /(زيت\s*(?:مكينه|محرك)|غيار\s*زيت|تبديل\s*زيت|تغيير\s*زيت|سيفون|فلتر\s*زيت|\bengine\s*oil\b|\boil\b|زيت)/i },
  { id: 'battery', label: 'بطارية', re: /(بطاريه|بطاريات|\bbattery\b)/i },
  { id: 'brakes', label: 'فحمات / فرامل', re: /(فحمات|قماش|اقمشه|هوبات|فرامل|\bbrakes?\b)/i },
  { id: 'sparks', label: 'بواجي', re: /(بواجي|شمعات|\bsparks?\b)/i },
  { id: 'ac', label: 'مكيف / فريون', re: /(فريون|كمبروسر|تكييف|(?:^|\s)(?:ال)?مكيف(?=\s|$)|\ba\/?c\b)/i },
  { id: 'suspension', label: 'عضلات / مساعدات', re: /(?:^|\s)(مساعد|مساعدات|مقص|مقصات|اذرعه|جلب|عكس|عكوس|ركبه|الركبه)(?=\s|$)/i },
  { id: 'belt', label: 'سيور', re: /(سير\s*مكينه|سيور|بكره|\bbelts?\b)/i },
  { id: 'radiator', label: 'رديتر / تبريد', re: /(رديتر|اديتر|مويه\s*رديتر|طرمبه\s*ماء|\bradiator\b)/i },
  { id: 'electrical', label: 'كهرباء / دينمو / سلف', re: /(دينمو|(?:^|\s)سلف(?=\s|$)|فيوز|ظفيره|\balternator\b|\bstarter\b)/i }
];

export function extractServiceCategories(text = '') {
  const norm = String(text || '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي');
  const matched = SERVICE_CATEGORIES.filter((cat) => cat.re.test(norm)).map((cat) => cat.id);
  // Prevent "زيت قير" alone from also matching engine "oil" unless engine oil / siphon is also mentioned
  if (matched.includes('gearbox_oil') && matched.includes('oil')) {
    const strippedGearbox = norm.replace(/(زيت\s*(?:ال)?(?:قير|جير|تروس|دبل)|غيار\s*(?:ال)?(?:قير|جير))/gi, ' ');
    const engineOilCat = SERVICE_CATEGORIES.find((c) => c.id === 'oil');
    if (!engineOilCat.re.test(strippedGearbox)) {
      const idx = matched.indexOf('oil');
      if (idx >= 0) matched.splice(idx, 1);
    }
  }
  // Prevent "فلتر مكيف" alone from also matching generic "ac" (freon/compressor) unless freon/ac repair is separately mentioned
  if (matched.includes('air_diesel_filters') && matched.includes('ac')) {
    const strippedAcFilter = norm.replace(/(فلتر\s*(?:ال)?مكيف|فلاتر\s*(?:ال)?مكيف)/gi, ' ');
    const acCat = SERVICE_CATEGORIES.find((c) => c.id === 'ac');
    if (!acCat.re.test(strippedAcFilter)) {
      const idx = matched.indexOf('ac');
      if (idx >= 0) matched.splice(idx, 1);
    }
  }
  return matched;
}

export function getServiceLabels(catIds = []) {
  return catIds
    .map((id) => SERVICE_CATEGORIES.find((c) => c.id === id)?.label || id)
    .filter(Boolean);
}

/**
 * Service-aware execution lookup for a vehicle within maxAgeDays (default 80).
 * Ensures asking "هل غيرتم الكفرات؟" does NOT falsely confirm an earlier "تغيير زيت" record.
 */
export async function lookupVehicleExecutionByService({
  plateNumber = '',
  vinNumber = '',
  requestedService = '',
  queryText = '',
  excludeMsgIds = [],
  maxAgeDays = 80
} = {}) {
  const [vehiclesRaw, messagesRaw] = await Promise.all([
    rtdbGet('vehicles'),
    rtdbGet('messages')
  ]);

  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const excludeSet = new Set(excludeMsgIds || []);
  const msgById = new Map();
  if (messagesRaw && typeof messagesRaw === 'object') {
    for (const m of Object.values(messagesRaw)) {
      if (m?.id) msgById.set(m.id, m);
    }
  }

  const candidates = [];

  if (vehiclesRaw && typeof vehiclesRaw === 'object') {
    for (const v of Object.values(vehiclesRaw)) {
      if (!v) continue;
      if (excludeSet.has(v.messageId)) continue;
      if (v.createdAt && v.createdAt < cutoff) continue;
      if (!doesVehicleStrictlyMatch(v.plateNumber, v.vinNumber, plateNumber, vinNumber)) continue;

      const msgRec = msgById.get(v.messageId);
      const textDesc = [
        ...(Array.isArray(v.partsChanged) ? v.partsChanged : []),
        v.rawMessage || '',
        msgRec?.analysis?.itemsSummary || ''
      ]
        .filter(Boolean)
        .join(' • ');

      candidates.push({
        source: 'سجل صيانة',
        messageId: v.messageId || '',
        chatJid: v.chatJid || msgRec?.chatJid || '',
        phone: msgRec?.phone || '',
        quotedStub: msgRec?.quotedStub || null,
        plateNumber: v.plateNumber || '',
        vinNumber: v.vinNumber || '',
        carModel: v.carModel || '',
        odometerKm: v.odometerKm ?? null,
        photoCount: v.photoCount || msgRec?.photoCount || 0,
        summary: textDesc.slice(0, 180) || `${v.photoCount || 0} صور صيانة`,
        categories: extractServiceCategories(textDesc),
        ts: v.createdAt || 0
      });
    }
  }

  if (messagesRaw && typeof messagesRaw === 'object') {
    for (const m of Object.values(messagesRaw)) {
      if (!m || m.fromMe || excludeSet.has(m.id)) continue;
      if (m.timestamp && m.timestamp < cutoff) continue;
      if (candidates.some((c) => c.messageId === m.id)) continue;
      if (!m.photoCount || m.photoCount === 0) continue;
      if (m.analysis?.isOrderLookup || m.analysis?.isPreWorkInquiry || m.analysis?.isWorkOrderEmail) continue;

      const mPlate = m.analysis?.plateNumber || '';
      const mVin = m.analysis?.vinNumber || '';
      if (!doesVehicleStrictlyMatch(mPlate, mVin, plateNumber, vinNumber)) continue;

      const textDesc = [
        ...(Array.isArray(m.analysis?.partsChanged) ? m.analysis.partsChanged : []),
        m.text || '',
        m.analysis?.itemsSummary || ''
      ]
        .filter(Boolean)
        .join(' • ');

      candidates.push({
        source: 'رسالة وصور',
        messageId: m.id,
        chatJid: m.chatJid || '',
        phone: m.phone || '',
        quotedStub: m.quotedStub || null,
        plateNumber: mPlate,
        vinNumber: mVin,
        carModel: m.analysis?.carModel || '',
        odometerKm: m.analysis?.odometerKm ?? null,
        photoCount: m.photoCount || 0,
        summary: textDesc.slice(0, 180),
        categories: extractServiceCategories(textDesc),
        ts: m.timestamp || 0
      });
    }
  }

  candidates.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  const askedCategories = extractServiceCategories(`${requestedService || ''} ${queryText || ''}`);
  const askedLabel = getServiceLabels(askedCategories).join('، ') || requestedService || '';

  const formatItem = (item) => ({
    ...item,
    daysAgo: item.ts ? Math.max(0, Math.round((Date.now() - item.ts) / (24 * 60 * 60 * 1000))) : 0,
    dateStr: item.ts ? new Date(item.ts).toLocaleDateString('ar-SA') : '',
    catLabels: getServiceLabels(item.categories).join('، ') || item.summary.slice(0, 60)
  });

  if (askedCategories.length === 0) {
    const first = candidates[0] ? formatItem(candidates[0]) : null;
    return {
      foundExact: Boolean(first),
      exactMatch: first,
      otherExecutions: [],
      askedLabel
    };
  }

  const exactRaw = candidates.find((c) => askedCategories.some((cat) => c.categories.includes(cat)));
  const othersRaw = candidates.filter((c) => c !== exactRaw).slice(0, 3);

  return {
    foundExact: Boolean(exactRaw),
    exactMatch: exactRaw ? formatItem(exactRaw) : null,
    otherExecutions: othersRaw.map(formatItem),
    askedLabel
  };
}

/**
 * Deterministic eligibility engine (نظام الاستحقاق) when no active تعميد exists:
 * - Engine oil + siphon: 6,450 - 7,000+ km (remaining computed against 7,000 km)
 * - Air / diesel filters: 19,500 - 20,000+ km (remaining computed against 20,000 km)
 * - Gearbox oil: ALWAYS requires تعميد (never automatic استحقاق)
 */
export async function checkServiceEligibilityInFirebase({
  plateNumber = '',
  vinNumber = '',
  odometerKm = null,
  requestedService = '',
  queryText = '',
  excludeMsgId = '',
  oilMinKm = 6450,
  oilTargetKm = 7000,
  filterMinKm = 19500,
  filterTargetKm = 20000,
  maxAgeDays = 80
} = {}) {
  const askedCats = extractServiceCategories(`${requestedService || ''} ${queryText || ''}`);
  const wantsGearbox = askedCats.includes('gearbox_oil');
  const wantsOil = askedCats.includes('oil');
  const wantsAirDiesel = askedCats.includes('air_diesel_filters');
  const wantsOtherTaameedOnly = askedCats.some(
    (c) => !['oil', 'air_diesel_filters', 'gearbox_oil'].includes(c)
  );

  const currKm = typeof odometerKm === 'number' && Number.isFinite(odometerKm) ? odometerKm : null;

  if (askedCats.length === 0) {
    return {
      status: 'needs_service',
      askedCats,
      currKm
    };
  }

  if (wantsGearbox || (wantsOtherTaameedOnly && !wantsOil && !wantsAirDiesel)) {
    return {
      status: 'requires_taameed',
      isGearbox: wantsGearbox,
      askedLabel: getServiceLabels(askedCats).join('، '),
      askedCats,
      currKm
    };
  }

  if (currKm === null) {
    return {
      status: 'needs_odometer',
      askedLabel: getServiceLabels(askedCats).join('، '),
      askedCats,
      currKm: null
    };
  }

  const vehiclesRaw = await rtdbGet('vehicles');
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const history = vehiclesRaw && typeof vehiclesRaw === 'object'
    ? Object.values(vehiclesRaw)
        .filter((v) => {
          if (!v) return false;
          if (excludeMsgId && v.messageId === excludeMsgId) return false;
          if (v.createdAt && v.createdAt < cutoff) return false;
          if (typeof v.odometerKm !== 'number' || !Number.isFinite(v.odometerKm)) return false;
          return doesVehicleStrictlyMatch(v.plateNumber, v.vinNumber, plateNumber, vinNumber);
        })
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    : [];

  const evaluateCategory = (catId, label, minKm, targetKm) => {
    const prev = history.find((v) => {
      const vt = [...(Array.isArray(v.partsChanged) ? v.partsChanged : []), v.rawMessage || ''].join(' ');
      return extractServiceCategories(vt).includes(catId);
    });
    if (!prev) {
      return { catId, label, state: 'no_history' };
    }
    const kmDiff = currKm - prev.odometerKm;
    if (kmDiff < 0) {
      return {
        catId,
        label,
        state: 'odometer_mismatch',
        prevKm: prev.odometerKm,
        currKm,
        kmDiff
      };
    }
    if (kmDiff >= minKm) {
      return {
        catId,
        label,
        state: 'eligible',
        prevKm: prev.odometerKm,
        currKm,
        kmDiff,
        dateStr: prev.createdAt ? new Date(prev.createdAt).toLocaleDateString('ar-SA') : ''
      };
    }
    return {
      catId,
      label,
      state: 'not_eligible',
      prevKm: prev.odometerKm,
      currKm,
      kmDiff,
      remainingKm: Math.max(0, targetKm - kmDiff),
      targetKm,
      dateStr: prev.createdAt ? new Date(prev.createdAt).toLocaleDateString('ar-SA') : ''
    };
  };

  const results = [];
  if (wantsOil) {
    results.push(evaluateCategory('oil', 'الزيت', oilMinKm, oilTargetKm));
  }
  if (wantsAirDiesel) {
    results.push(evaluateCategory('air_diesel_filters', 'فلاتر الهواء والديزل والمكيف', filterMinKm, filterTargetKm));
  }

  return {
    status: 'evaluated',
    askedCats,
    currKm,
    results
  };
}
