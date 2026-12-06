const RTDB_BASE = 'https://sjel-58f26-default-rtdb.firebaseio.com/whatsapp_monitor';

export async function pushOrderToFirebase(order) {
  try {
    const res = await fetch(`${RTDB_BASE}/orders/${order.id}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order)
    });
    return res.ok;
  } catch (err) {
    console.warn('Firebase order save error:', err.message);
    return false;
  }
}

export async function pushAlertToFirebase(alert) {
  try {
    const res = await fetch(`${RTDB_BASE}/alerts/${alert.id}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alert)
    });
    return res.ok;
  } catch (err) {
    console.warn('Firebase alert save error:', err.message);
    return false;
  }
}

export async function pushMessageToFirebase(msg) {
  try {
    const res = await fetch(`${RTDB_BASE}/messages/${msg.id}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg)
    });
    return res.ok;
  } catch (err) {
    console.warn('Firebase message save error:', err.message);
    return false;
  }
}

export async function saveBranchesToFirebase(branches) {
  try {
    const res = await fetch(`${RTDB_BASE}/branches.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(branches)
    });
    return res.ok;
  } catch (err) {
    console.warn('Firebase branches save error:', err.message);
    return false;
  }
}

export async function getBranchesFromFirebase() {
  try {
    const res = await fetch(`${RTDB_BASE}/branches.json`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch (err) {
    console.warn('Firebase branches fetch error:', err.message);
  }
  return null;
}
