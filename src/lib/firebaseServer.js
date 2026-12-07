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

export async function getRecentMessagesFromFirebase(limit = 25) {
  const data = await rtdbGet('messages');
  if (!data || typeof data !== 'object') return [];
  return Object.values(data)
    .filter(Boolean)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, limit);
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
