import { NextResponse } from 'next/server';
import { readAppConfig } from '../../../../lib/appConfig';
import { analyzeMessageWithGemini } from '../../../../lib/geminiAnalyzer';
import {
  getBranchesFromFirebase,
  pushOrderToFirebase,
  pushAlertToFirebase,
  pushMessageToFirebase
} from '../../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

// 1. Meta Webhook Verification (GET)
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  const expectedToken = (process.env.WHATSAPP_VERIFY_TOKEN || 'sgel_wa_verify_2026').trim();

  if (mode === 'subscribe' && token === expectedToken) {
    return new NextResponse(challenge || '', { status: 200 });
  }

  return NextResponse.json({ error: 'Forbidden: Verify token mismatch' }, { status: 403 });
}

// 2. Meta Incoming WhatsApp Messages (POST)
export async function POST(request) {
  try {
    const body = await request.json();

    if (body.object !== 'whatsapp_business_account') {
      return NextResponse.json({ status: 'ignored' }, { status: 200 });
    }

    const cfg = readAppConfig();
    const fbBranches = await getBranchesFromFirebase();
    const branches = fbBranches || cfg.branches;
    const apiKey = (process.env.GEMINI_API_KEY || process.env.NEXT_PUBLIC_GEMINI_API_KEY || cfg.geminiApiKey || '').trim();

    const entries = Array.isArray(body.entry) ? body.entry : [];

    for (const entry of entries) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change?.value || {};
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const messages = Array.isArray(value.messages) ? value.messages : [];

        for (const msg of messages) {
          const phone = msg.from || msg.from_user_id || '';
          if (!phone) continue;

          const contact = contacts.find((c) => c.wa_id === phone || c.user_id === phone);
          const senderName = contact?.profile?.name || phone;

          let text = '';
          if (msg.type === 'text') {
            text = msg.text?.body || '';
          } else if (msg.type === 'button') {
            text = msg.button?.text || '';
          } else if (msg.type === 'interactive') {
            text = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || '';
          } else if (msg[msg.type]?.caption) {
            text = msg[msg.type].caption;
          } else {
            text = `[رسالة ${msg.type || 'وسائط'}]`;
          }

          text = text.trim();
          if (!text) continue;

          const msgId = (msg.id || `wacloud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
          const ts = msg.timestamp ? Number(msg.timestamp) * 1000 : Date.now();

          const analysis = await analyzeMessageWithGemini({
            messageText: text,
            senderName,
            phone,
            branches,
            apiKey
          });

          const msgRecord = {
            id: msgId,
            chatJid: phone,
            senderName,
            phone,
            text,
            timestamp: ts,
            fromMe: false,
            source: 'meta-cloud-api',
            analysis
          };

          await pushMessageToFirebase(msgRecord);

          if (analysis.isOrder) {
            await pushOrderToFirebase({
              id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              messageId: msgId,
              chatJid: phone,
              customerName: senderName,
              phone,
              itemsSummary: analysis.itemsSummary || text,
              rawMessage: text,
              branchName: analysis.branchName || 'غير محدد',
              urgency: analysis.urgency || 'متوسط',
              status: 'جديد',
              suggestedReply: analysis.suggestedReply || '',
              replied: false,
              createdAt: Date.now()
            });
          }

          if (analysis.needsAlert) {
            await pushAlertToFirebase({
              id: `alt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              messageId: msgId,
              chatJid: phone,
              senderName,
              phone,
              title: analysis.alertTitle || `متابعة: ${senderName}`,
              reason: analysis.alertReason || analysis.intent,
              branchName: analysis.branchName || 'غير محدد',
              urgency: analysis.urgency || 'متوسط',
              suggestedReply: analysis.suggestedReply || '',
              resolved: false,
              createdAt: Date.now()
            });
          }
        }
      }
    }

    return NextResponse.json({ status: 'EVENT_RECEIVED' }, { status: 200 });
  } catch (err) {
    console.error('Meta Webhook Error:', err);
    return NextResponse.json({ status: 'EVENT_RECEIVED', error: err.message }, { status: 200 });
  }
}
