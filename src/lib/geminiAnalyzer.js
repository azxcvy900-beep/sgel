/**
 * Gemini AI Analyzer for incoming WhatsApp messages.
 * Extracts new orders, classifies branches, detects follow-up alerts,
 * and generates a ready-to-send Arabic reply.
 */

const DEFAULT_BRANCHES = ['الفرع الرئيسي', 'فرع الرياض', 'فرع جدة', 'فرع الدمام'];

function normalizeArabic(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .trim();
}

export async function analyzeMessageWithGemini({
  messageText,
  senderName = 'عميل',
  phone = '',
  chatName = '',
  isGroup = false,
  branches = DEFAULT_BRANCHES,
  recentMessages = [],
  apiKey = ''
}) {
  const cleanKey = (apiKey || process.env.GEMINI_API_KEY || process.env.NEXT_PUBLIC_GEMINI_API_KEY || '').trim();
  const branchList = Array.isArray(branches) && branches.length > 0 ? branches : DEFAULT_BRANCHES;

  if (!cleanKey) {
    return {
      ...localFallbackAnalyze({ messageText, senderName, phone, branches: branchList }),
      engine: 'local-no-key'
    };
  }

  const systemPrompt = `أنت المساعد الإداري الذكي لمتابعة رسائل واتساب الخاصة بنشاط تجاري له عدة فروع.
مهمتك قراءة الرسالة الواردة وتحليلها بدقة باللغة العربية وإرجاع JSON فقط:
1. هل الرسالة تحتوي على طلب جديد أو تعديل/متابعة طلب أو شكوى أو أمر متعلق بأحد الفروع؟
2. تحديد الفرع المعني من قائمة الفروع المعتمدة إن أمكن: ${JSON.stringify(branchList)}. إذا لم يذكر العميل فرعاً محدداً، اكتب "غير محدد".
3. تقييم مستوى الاستعجال (عاجل / متوسط / عادي) وما إذا كان يلزم تنبيه المدير لمتابعة الطلب أو الفرع.
4. اقتراح رد ذكي ومهذب ومختصر وجاهز للإرسال للعميل عبر واتساب بناءً على سياق رسالته (بلهجة عربية/سعودية مهنية واضحة).

أرجع JSON فقط بهذا الشكل الدقيق بدون أي نص إضافي:
{
  "isOrder": true أو false,
  "intent": "طلب جديد" | "متابعة طلب" | "متابعة فرع" | "شكوى" | "استفسار" | "محادثة عادية",
  "urgency": "عاجل" | "متوسط" | "عادي",
  "needsAlert": true أو false,
  "alertTitle": "عنوان قصير للتنبيه أو فارغ",
  "alertReason": "سبب التنبيه أو التوجيه للفرع",
  "branchName": "اسم الفرع من القائمة أو غير محدد",
  "itemsSummary": "ملخص مختصر لمحتوى الطلب أو الاستفسار",
  "suggestedReply": "نص الرد المقترح جاهز للإرسال للعميل"
}`;

  const historyContext = Array.isArray(recentMessages) && recentMessages.length > 0
    ? `\nآخر الرسائل في نفس المحادثة:\n${recentMessages.slice(-5).map(m => `- ${m.fromMe ? 'نحن' : senderName}: ${m.text}`).join('\n')}`
    : '';

  const userPrompt = `بيانات الرسالة:
- المرسل: ${senderName} (${phone || 'غير معروف'})
- المحادثة: ${isGroup ? `مجموعة (${chatName})` : 'محادثة فردية'}
${historyContext}
- نص الرسالة الحالية: "${messageText}"`;

  const candidateModels = ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.0-flash'];

  for (const model of candidateModels) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json'
          }
        })
      });

      if (res.ok) {
        const data = await res.json();
        let rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        rawText = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(rawText);
        return {
          isOrder: Boolean(parsed.isOrder),
          intent: parsed.intent || 'استفسار',
          urgency: parsed.urgency || 'متوسط',
          needsAlert: Boolean(parsed.needsAlert),
          alertTitle: parsed.alertTitle || '',
          alertReason: parsed.alertReason || '',
          branchName: parsed.branchName || 'غير محدد',
          itemsSummary: parsed.itemsSummary || messageText.slice(0, 100),
          suggestedReply: parsed.suggestedReply || 'أهلاً بك، تم استلام رسالتك وسيتم متابعتها فوراً.',
          engine: model
        };
      }

      if (res.status === 429) {
        break;
      }
    } catch (err) {
      // Try next model or fallback
    }
  }

  return {
    ...localFallbackAnalyze({ messageText, senderName, phone, branches: branchList }),
    engine: 'local-fallback'
  };
}

function localFallbackAnalyze({ messageText, senderName, branches }) {
  const norm = normalizeArabic(messageText);

  const matchedBranch = branches.find((b) => {
    const nb = normalizeArabic(b).replace(/فرع\s+/g, '');
    return nb && norm.includes(nb);
  }) || 'غير محدد';

  const orderKeywords = ['ابغى', 'ابغا', 'ابي', 'اريد', 'طلب', 'اطلب', 'كم سعر', 'احجز', 'حجز', 'ارسال', 'توصيل', 'فاتورة', 'كمية', 'حبة', 'طقم'];
  const followUpKeywords = ['وين', 'متى', 'تاخر', 'تأخر', 'وصل', 'رقم الطلب', 'شحنة', 'متابعة', 'جاهز'];
  const urgentKeywords = ['عاجل', 'مستعجل', 'بسرعة', 'شكوى', 'مشكلة', 'خربان', 'غلط', 'تأخرتوا', 'تاخرتم'];

  const isOrder = orderKeywords.some((k) => norm.includes(normalizeArabic(k)));
  const isFollowUp = followUpKeywords.some((k) => norm.includes(normalizeArabic(k)));
  const isUrgent = urgentKeywords.some((k) => norm.includes(normalizeArabic(k)));

  let intent = 'محادثة عادية';
  if (isUrgent && norm.includes('شكو')) intent = 'شكوى';
  else if (isFollowUp) intent = 'متابعة طلب';
  else if (isOrder) intent = 'طلب جديد';
  else if (matchedBranch !== 'غير محدد') intent = 'متابعة فرع';
  else if (norm.includes('؟') || norm.includes('كم') || norm.includes('هل')) intent = 'استفسار';

  const urgency = isUrgent ? 'عاجل' : (isOrder || isFollowUp ? 'متوسط' : 'عادي');
  const needsAlert = isOrder || isFollowUp || isUrgent || matchedBranch !== 'غير محدد';

  let alertTitle = '';
  let alertReason = '';
  if (needsAlert) {
    alertTitle = isUrgent
      ? `تنبيه عاجل من ${senderName}`
      : isOrder
      ? `طلب جديد من ${senderName}`
      : `متابعة ${matchedBranch !== 'غير محدد' ? matchedBranch : 'عميل'}`;
    alertReason = `التصنيف: ${intent} | الفرع: ${matchedBranch}`;
  }

  let suggestedReply = `أهلاً بك ${senderName}، شرفنا تواصلك. كيف نقدر نخدمك اليوم؟`;
  if (isOrder) {
    suggestedReply = `أهلاً بك ${senderName}، تم استلام تفاصيل طلبك وسيتم التأكيد معك وتجهيزه${matchedBranch !== 'غير محدد' ? ` في ${matchedBranch}` : ''} خلال دقائق.`;
  } else if (isFollowUp || isUrgent) {
    suggestedReply = `نعتذر منك ${senderName}، نتابع طلبك الآن بشكل عاجل وسنوافيك بالتحديث حالاً.`;
  }

  return {
    isOrder,
    intent,
    urgency,
    needsAlert,
    alertTitle,
    alertReason,
    branchName: matchedBranch,
    itemsSummary: messageText.slice(0, 120),
    suggestedReply
  };
}
