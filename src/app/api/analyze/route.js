import { NextResponse } from 'next/server';
import { readAppConfig } from '../../../lib/appConfig';
import { analyzeMessageWithGemini } from '../../../lib/geminiAnalyzer';
import {
  pushOrderToFirebase,
  pushAlertToFirebase,
  pushMessageToFirebase
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json();
    const {
      messageText,
      senderName = 'عميل',
      phone = '',
      chatJid = '',
      saveToFirebase = true,
      branches: clientBranches,
      apiKey: clientApiKey
    } = body;

    if (!messageText || !messageText.trim()) {
      return NextResponse.json({ error: 'نص الرسالة مطلوب' }, { status: 400 });
    }

    const cfg = readAppConfig();
    const branches = Array.isArray(clientBranches) && clientBranches.length > 0 ? clientBranches : cfg.branches;
    const apiKey = (clientApiKey || cfg.geminiApiKey || '').trim();

    const analysis = await analyzeMessageWithGemini({
      messageText: messageText.trim(),
      senderName,
      phone,
      branches,
      apiKey
    });

    const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const resolvedJid = chatJid || (phone ? `${phone.replace(/[^\d]/g, '')}@s.whatsapp.net` : 'manual@local');

    let savedOrder = null;
    let savedAlert = null;

    if (saveToFirebase) {
      await pushMessageToFirebase({
        id: msgId,
        chatJid: resolvedJid,
        senderName,
        phone,
        text: messageText.trim(),
        timestamp: Date.now(),
        fromMe: false,
        analysis
      });

      if (analysis.isOrder) {
        savedOrder = {
          id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          messageId: msgId,
          chatJid: resolvedJid,
          customerName: senderName,
          phone,
          itemsSummary: analysis.itemsSummary || messageText.trim(),
          rawMessage: messageText.trim(),
          branchName: analysis.branchName || 'غير محدد',
          urgency: analysis.urgency || 'متوسط',
          status: 'جديد',
          suggestedReply: analysis.suggestedReply || '',
          replied: false,
          createdAt: Date.now()
        };
        await pushOrderToFirebase(savedOrder);
      }

      if (analysis.needsAlert) {
        savedAlert = {
          id: `alt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          messageId: msgId,
          chatJid: resolvedJid,
          senderName,
          phone,
          title: analysis.alertTitle || `متابعة: ${senderName}`,
          reason: analysis.alertReason || analysis.intent,
          branchName: analysis.branchName || 'غير محدد',
          urgency: analysis.urgency || 'متوسط',
          suggestedReply: analysis.suggestedReply || '',
          resolved: false,
          createdAt: Date.now()
        };
        await pushAlertToFirebase(savedAlert);
      }
    }

    return NextResponse.json({
      ok: true,
      analysis,
      savedOrder,
      savedAlert
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
