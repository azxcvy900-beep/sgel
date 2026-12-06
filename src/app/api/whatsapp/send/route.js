import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const { jid, text } = await request.json();
    if (!jid || !text?.trim()) {
      return NextResponse.json({ error: 'رقم المستلم ونص الرسالة مطلوبان' }, { status: 400 });
    }

    const manager = globalThis.__waManager;
    if (!manager) {
      return NextResponse.json({ error: 'خادم واتساب غير نشط' }, { status: 500 });
    }

    const sent = await manager.sendMessage(jid, text.trim());
    return NextResponse.json({ ok: true, message: sent });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
