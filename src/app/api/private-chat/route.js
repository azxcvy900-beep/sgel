import { NextResponse } from 'next/server';
import { readAppConfig } from '../../../lib/appConfig';
import { chatWithGeminiMonitor } from '../../../lib/geminiAnalyzer';
import {
  getRulesContextFromFirebase,
  saveRulesContextToFirebase,
  getRecentVehicleRecordsFromFirebase,
  getRecentPrivateChatFromFirebase,
  pushPrivateChatMessageToFirebase
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json();
    const message = String(body.message || '').trim();
    const clientApiKey = String(body.apiKey || '').trim();

    if (!message) {
      return NextResponse.json({ error: 'اكتب رسالتك أولاً' }, { status: 400 });
    }

    const cfg = readAppConfig();
    const apiKey = clientApiKey || cfg.geminiApiKey || '';

    const [rulesContext, vehicleHistory, chatHistory] = await Promise.all([
      getRulesContextFromFirebase(),
      getRecentVehicleRecordsFromFirebase(25),
      getRecentPrivateChatFromFirebase(20)
    ]);

    const userMsgId = `pchat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const userRecord = {
      id: userMsgId,
      role: 'user',
      type: 'chat',
      text: message,
      createdAt: Date.now()
    };
    await pushPrivateChatMessageToFirebase(userRecord);

    const recentAlerts = chatHistory.filter((m) => m.type === 'alert').slice(-10);

    const aiRes = await chatWithGeminiMonitor({
      userMessage: message,
      rulesContext,
      vehicleHistory,
      recentAlerts,
      chatHistory,
      apiKey
    });

    // Apply any rule updates Gemini decided on
    let updatedItems = [...(rulesContext.items || [])];
    let updatedSummary = rulesContext.companySummary || '';
    const appliedChanges = [];

    if (aiRes.companySummaryUpdate) {
      updatedSummary = aiRes.companySummaryUpdate;
      appliedChanges.push('تحديث وصف طبيعة العمل');
    }

    if (Array.isArray(aiRes.rulesUpdates) && aiRes.rulesUpdates.length > 0) {
      for (const upd of aiRes.rulesUpdates) {
        const action = (upd.action || 'add').toLowerCase();
        if (action === 'remove' && upd.id) {
          const beforeLen = updatedItems.length;
          updatedItems = updatedItems.filter((r) => r.id !== upd.id);
          if (updatedItems.length !== beforeLen) {
            appliedChanges.push(`حذف قاعدة: ${upd.title || upd.id}`);
          }
        } else if (action === 'update' && upd.id) {
          const idx = updatedItems.findIndex((r) => r.id === upd.id);
          if (idx >= 0) {
            updatedItems[idx] = {
              ...updatedItems[idx],
              title: upd.title || updatedItems[idx].title,
              detail: upd.detail || updatedItems[idx].detail,
              updatedAt: Date.now()
            };
            appliedChanges.push(`تعديل: ${updatedItems[idx].title}`);
          } else if (upd.title || upd.detail) {
            updatedItems.push({
              id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              title: upd.title || 'قاعدة عمل',
              detail: upd.detail || upd.title,
              active: true,
              createdAt: Date.now()
            });
            appliedChanges.push(`إضافة: ${upd.title || 'قاعدة جديدة'}`);
          }
        } else if (upd.title || upd.detail) {
          updatedItems.push({
            id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            title: upd.title || 'قاعدة عمل',
            detail: upd.detail || upd.title,
            active: true,
            createdAt: Date.now()
          });
          appliedChanges.push(`إضافة: ${upd.title || 'قاعدة جديدة'}`);
        }
      }
    }

    if (appliedChanges.length > 0) {
      await saveRulesContextToFirebase({
        companySummary: updatedSummary,
        items: updatedItems
      });
    }

    const assistantRecord = {
      id: `pchat_${Date.now() + 1}_${Math.random().toString(36).slice(2, 5)}`,
      role: 'assistant',
      type: appliedChanges.length > 0 ? 'rule_update' : 'chat',
      text: aiRes.reply,
      appliedChanges,
      engine: aiRes.engine,
      createdAt: Date.now() + 1
    };
    await pushPrivateChatMessageToFirebase(assistantRecord);

    return NextResponse.json({
      ok: true,
      reply: assistantRecord,
      appliedChanges,
      rules: {
        companySummary: updatedSummary,
        items: updatedItems
      }
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
