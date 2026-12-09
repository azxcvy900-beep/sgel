import { NextResponse } from 'next/server';
import { readAppConfig } from '../../../lib/appConfig';
import { chatWithGeminiMonitor } from '../../../lib/geminiAnalyzer';
import {
  getRulesContextFromFirebase,
  saveRulesContextToFirebase,
  getRecentVehicleRecordsFromFirebase,
  getRecentOrdersFromFirebase,
  getRecentAlertsFromFirebase,
  getRecentMessagesFromFirebase,
  getRecentPrivateChatFromFirebase,
  pushPrivateChatMessageToFirebase,
  clearPrivateChatFromFirebase,
  searchActiveRequestsInFirebase,
  patchFirebaseNode,
  getOpenClarificationsFromFirebase,
  resolveClarificationsInFirebase
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function DELETE() {
  const ok = await clearPrivateChatFromFirebase();
  const rules = await getRulesContextFromFirebase();
  return NextResponse.json({ ok, rules });
}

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

    const userMsgId = `pchat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const userRecord = {
      id: userMsgId,
      role: 'user',
      type: 'chat',
      text: message,
      createdAt: Date.now()
    };

    const [
      rulesContext,
      vehicleHistory,
      recentOrders,
      recentAlerts,
      recentMessages,
      matchedHistory,
      chatHistory,
      pendingClarifications
    ] = await Promise.all([
      getRulesContextFromFirebase(),
      getRecentVehicleRecordsFromFirebase(30),
      getRecentOrdersFromFirebase(40),
      getRecentAlertsFromFirebase(20),
      getRecentMessagesFromFirebase(50),
      searchActiveRequestsInFirebase({ queryText: message, maxAgeDays: 65 }),
      getRecentPrivateChatFromFirebase(20),
      getOpenClarificationsFromFirebase(8),
      pushPrivateChatMessageToFirebase(userRecord)
    ]);

    const aiRes = await chatWithGeminiMonitor({
      userMessage: message,
      rulesContext,
      vehicleHistory,
      recentOrders,
      recentAlerts,
      recentMessages,
      matchedHistory,
      chatHistory,
      pendingClarifications,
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

    if (Array.isArray(aiRes.resolvedClarificationIds) && aiRes.resolvedClarificationIds.length > 0) {
      await resolveClarificationsInFirebase(aiRes.resolvedClarificationIds);
    }

    // Execute any requested WhatsApp replies via active Baileys manager
    let finalReplyText = aiRes.reply;
    if (Array.isArray(aiRes.whatsappActions) && aiRes.whatsappActions.length > 0) {
      const manager = globalThis.__waManager;
      for (const act of aiRes.whatsappActions) {
        const jid = String(act.chatJid || '').trim();
        const text = String(act.text || '').trim();
        const targetLabel = act.recipientName || jid;
        if (!jid || !text) continue;

        if (manager && manager.status === 'connected' && typeof manager.sendMessage === 'function') {
          try {
            const sentRec = await manager.sendMessage(jid, text, {
              messageId: act.messageId || '',
              mentionPhones: Array.isArray(act.mentionPhones) ? act.mentionPhones : []
            });
            appliedChanges.push(`إرسال واتساب إلى ${targetLabel}: "${sentRec.text || text}"`);

            // Mark matching open alerts & orders as replied/resolved
            for (const o of recentOrders) {
              if (o.chatJid === jid && !o.replied) {
                await patchFirebaseNode(`orders/${o.id}`, {
                  replied: true,
                  status: 'قيد المتابعة',
                  sentReply: text,
                  repliedAt: Date.now()
                });
              }
            }
            for (const a of recentAlerts) {
              if (a.chatJid === jid && !a.resolved) {
                await patchFirebaseNode(`alerts/${a.id}`, {
                  resolved: true,
                  sentReply: text,
                  repliedAt: Date.now()
                });
              }
            }
          } catch (sendErr) {
            finalReplyText += `\n\n⚠️ تعذر إرسال الرسالة إلى ${targetLabel}: ${sendErr.message}`;
          }
        } else {
          finalReplyText += `\n\n⚠️ النص المقترح للإرسال إلى ${targetLabel}: "${text}" — لكن خادم الربط المحلي غير متصل هنا، أرسلها من تبويب «التنبيهات» على http://localhost:3000.`;
        }
      }
    }

    if (aiRes.clearChat) {
      await clearPrivateChatFromFirebase();
      appliedChanges.push('تم مسح المحادثة السابقة مع بقاء القواعد محفوظة');
    }

    const assistantRecord = {
      id: `pchat_${Date.now() + 1}_${Math.random().toString(36).slice(2, 5)}`,
      role: 'assistant',
      type: appliedChanges.length > 0 ? 'rule_update' : 'chat',
      text: finalReplyText,
      appliedChanges,
      engine: aiRes.engine,
      createdAt: Date.now() + 1
    };
    await pushPrivateChatMessageToFirebase(assistantRecord);

    return NextResponse.json({
      ok: true,
      cleared: Boolean(aiRes.clearChat),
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
