import { NextResponse } from 'next/server';
import { pushMessageToFirebase } from '../../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const { jid, text } = await request.json();
    if (!jid || !text?.trim()) {
      return NextResponse.json({ error: 'رقم المستلم ونص الرسالة مطلوبان' }, { status: 400 });
    }

    const cleanText = text.trim();
    const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();

    // 1. Prefer Meta Cloud API if configured (works 24/7 on Vercel)
    if (accessToken && phoneNumberId) {
      const recipientPhone = String(jid).split('@')[0].replace(/[^\d]/g, '');
      const metaRes = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipientPhone,
          type: 'text',
          text: { body: cleanText }
        })
      });

      const metaData = await metaRes.json();
      if (!metaRes.ok) {
        return NextResponse.json(
          { error: metaData?.error?.message || 'فشل الإرسال عبر Meta Cloud API' },
          { status: metaRes.status }
        );
      }

      const sentRecord = {
        id: `sent_${Date.now()}`,
        chatJid: recipientPhone,
        senderName: 'أنا',
        phone: recipientPhone,
        text: cleanText,
        timestamp: Date.now(),
        fromMe: true,
        source: 'meta-cloud-api',
        analysis: null
      };
      await pushMessageToFirebase(sentRecord);
      return NextResponse.json({ ok: true, message: sentRecord, mode: 'cloud-api' });
    }

    // 2. Fallback to Local Baileys QR Manager if running on local server.mjs
    const manager = globalThis.__waManager;
    if (!manager) {
      return NextResponse.json(
        { error: 'لم يتم ضبط مفاتيح Meta Cloud API في Vercel (WHATSAPP_ACCESS_TOKEN و WHATSAPP_PHONE_NUMBER_ID).' },
        { status: 400 }
      );
    }

    const sent = await manager.sendMessage(jid, cleanText);
    return NextResponse.json({ ok: true, message: sent, mode: 'local-qr' });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
