/**
 * Gemini AI Multimodal Analyzer & Private Monitor Assistant.
 * - Reads incoming WhatsApp messages + vehicle photos (الاستمارة، عداد الكيلومترات، القطع)
 * - Enforces user's live dynamic rules stored in Firebase
 * - Detects anomalies/missing items/oddities & posts proactive alerts into Private Chat
 * - Powers the interactive Private Chat where the user teaches & updates rules continuously
 */

const DEFAULT_BRANCHES = ['الفرع الرئيسي', 'فرع الرياض', 'فرع جدة', 'فرع الدمام'];
const CANDIDATE_MODELS = [
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-flash-latest'
];
const DEEP_CANDIDATE_MODELS = [
  'gemini-3.1-pro-preview',
  'gemini-pro-latest',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash'
];
let lastFastGeminiModel = 'gemini-3.6-flash';

function normalizeArabic(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .trim();
}

function sanitizeMediaPart(item) {
  if (!item) return null;
  let base64 = typeof item === 'string' ? item : item.base64 || item.data || '';
  let mimeType = (typeof item === 'object' && item.mimeType) || 'image/jpeg';

  const dataUrlMatch = base64.match(/^data:([^;]+);base64,(.+)$/);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1];
    base64 = dataUrlMatch[2];
  }

  base64 = base64.replace(/\s+/g, '');
  if (!base64 || base64.length < 20) return null;

  return {
    inlineData: {
      mimeType,
      data: base64
    }
  };
}

async function callGeminiJson({
  systemPrompt,
  userParts,
  apiKey,
  temperature = 0.2,
  timeoutOverrideMs = 0,
  deepThinking = false,
  thinkingBudget = 0
}) {
  const cleanKey = (apiKey || process.env.GEMINI_API_KEY || process.env.NEXT_PUBLIC_GEMINI_API_KEY || '').trim();
  if (!cleanKey) {
    return { ok: false, reason: 'no-key', data: null, model: null };
  }

  const hasImages = Array.isArray(userParts) && userParts.length > 1;
  const perAttemptMs = timeoutOverrideMs || (deepThinking ? 45000 : hasImages ? 24000 : 14000);
  const basePool = deepThinking ? DEEP_CANDIDATE_MODELS : CANDIDATE_MODELS;
  const ordered = deepThinking
    ? [...DEEP_CANDIDATE_MODELS]
    : [lastFastGeminiModel, ...basePool.filter((m) => m !== lastFastGeminiModel)];

  const tryOneModel = async (model, controller) => {
    const timer = setTimeout(() => controller.abort(new Error('timeout')), perAttemptMs);
    try {
      const sendReq = async (useThinking) => {
        const genCfg = {
          temperature,
          responseMimeType: 'application/json'
        };
        if (useThinking && thinkingBudget > 0) {
          genCfg.thinkingConfig = { thinkingBudget };
        }
        return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cleanKey
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: userParts }],
            generationConfig: genCfg
          }),
          signal: controller.signal
        });
      };

      let res = await sendReq(thinkingBudget > 0);
      if (res.status === 400 && thinkingBudget > 0) {
        res = await sendReq(false);
      }
      if (!res.ok) {
        const reason = res.status === 429 ? 'quota' : res.status === 503 ? 'overload' : `http_${res.status}`;
        throw new Error(reason);
      }
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const nonThoughtParts = parts.filter((pt) => pt && !pt.thought && typeof pt.text === 'string');
      let rawText = (nonThoughtParts.length > 0 ? nonThoughtParts : parts)
        .map((pt) => pt?.text || '')
        .join('\n')
        .trim();
      rawText = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
      const firstBrace = rawText.indexOf('{');
      const lastBrace = rawText.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        rawText = rawText.slice(firstBrace, lastBrace + 1);
      }
      const parsed = JSON.parse(rawText);
      return { ok: true, data: parsed, model };
    } finally {
      clearTimeout(timer);
    }
  };

  // Sequential-first failover with patient hedge: let primary model think deeply before touching backups
  const controllers = [];
  let lastReason = 'failed';
  const hedgeDelayMs = deepThinking ? 18000 : 9500;
  try {
    const firstCtrl = new AbortController();
    controllers.push(firstCtrl);
    const firstPromise = tryOneModel(ordered[0], firstCtrl).catch((err) => {
      lastReason = err?.message || 'failed';
      throw err;
    });

    const hedgeRace = new Promise((resolve, reject) => {
      let settled = false;
      let activePending = 1;
      const onWin = (res) => {
        if (settled) return;
        settled = true;
        if (!deepThinking) lastFastGeminiModel = res.model;
        controllers.forEach((c) => {
          try { c.abort(); } catch {}
        });
        resolve(res);
      };
      const onFail = () => {
        activePending -= 1;
        if (!settled && activePending <= 0) {
          reject(new Error(lastReason));
        }
      };

      firstPromise.then(onWin, () => {
        if (!settled) launchBackups();
        onFail();
      });

      let backupsLaunched = false;
      const launchBackups = () => {
        if (backupsLaunched || settled) return;
        backupsLaunched = true;
        for (const bm of ordered.slice(1)) {
          activePending += 1;
          const ctrl = new AbortController();
          controllers.push(ctrl);
          tryOneModel(bm, ctrl).then(onWin, (err) => {
            lastReason = err?.message || lastReason;
            onFail();
          });
        }
      };

      const hedgeTimer = setTimeout(launchBackups, hedgeDelayMs);
      firstPromise.finally(() => clearTimeout(hedgeTimer)).catch(() => {});
    });

    return await hedgeRace;
  } catch {
    return { ok: false, reason: lastReason, data: null, model: null };
  }
}

export function buildMissingItemsReply({ photosDetected, messageText, imageCount, existingMissing = [], requireThreePhotos = true }) {
  const missing = [];
  const shortParts = [];
  const existingStr = existingMissing.join(' | ');

  if (requireThreePhotos && imageCount > 0) {
    if (!photosDetected?.istimara) {
      missing.push('صورة الاستمارة');
      shortParts.push('صورة الاستمارة');
    }
    if (!photosDetected?.odometer) {
      missing.push('صورة العداد الكلي');
      shortParts.push('صورة العداد الكلي');
    }
    if (!photosDetected?.parts) {
      missing.push('صورة القطع الجديدة');
      shortParts.push('صورة القطع');
    }
  }
  if (!String(messageText || '').trim()) {
    missing.push('النص التوضيحي لما تم تغييره');
    shortParts.push('توضيح ما تم تغييره');
  }

  for (const item of existingMissing) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const isDupIstimara = !photosDetected?.istimara && /استمار/.test(clean);
    const isDupOdo = !photosDetected?.odometer && /عداد/.test(clean);
    const isDupParts = !photosDetected?.parts && /قطع/.test(clean);
    const isDupText = !String(messageText || '').trim() && /نص/.test(clean);
    if (!isDupIstimara && !isDupOdo && !isDupParts && !isDupText && !missing.includes(clean)) {
      missing.push(clean);
    }
  }

  const targetedReply =
    shortParts.length > 0
      ? `باقي ${shortParts.join(' و')} لإتمام المعاملة`
      : missing.length > 0
      ? `يرجى استكمال الناقص: ${missing.join('، ')}`
      : '';

  return { missing, shortParts, targetedReply, hasSpecificMissingPhoto: shortParts.length > 0 && !/كل/.test(existingStr) };
}

function formatRulesForPrompt(rulesContext) {
  const summary = rulesContext?.companySummary
    ? `وصف طبيعة عمل المستخدم:\n${rulesContext.companySummary}\n\n`
    : '';
  const items = Array.isArray(rulesContext?.items) ? rulesContext.items : [];
  if (items.length === 0) {
    return `${summary}لا توجد قواعد إضافية مخصصة حالياً، طبق معيار تدقيق صور الصيانة الثلاث (الاستمارة + عداد الكيلومترات + القطع + النص).`;
  }
  const lines = items.map((r, i) => `${i + 1}. [${r.id || `rule_${i + 1}`}] ${r.title}: ${r.detail}`).join('\n');
  return `${summary}القواعد والتعليمات الفعالة التي حددها لك صاحب العمل (يجب تطبيقها جميعاً بدقة):\n${lines}`;
}

export async function analyzeMessageWithGemini({
  messageText = '',
  images = [],
  mediaAttachments = [],
  senderName = 'مرسل',
  phone = '',
  chatName = '',
  isGroup = false,
  branches = DEFAULT_BRANCHES,
  recentMessages = [],
  rulesContext = null,
  vehicleHistory = [],
  groupContext = null,
  apiKey = ''
}) {
  const branchList = Array.isArray(branches) && branches.length > 0 ? branches : DEFAULT_BRANCHES;
  const imageParts = (Array.isArray(images) ? images : [])
    .slice(0, 6)
    .map(sanitizeMediaPart)
    .filter(Boolean);
  const extraMediaParts = (Array.isArray(mediaAttachments) ? mediaAttachments : [])
    .slice(0, 3)
    .map(sanitizeMediaPart)
    .filter(Boolean);
  const allMediaParts = [...imageParts, ...extraMediaParts];

  const rulesBlock = formatRulesForPrompt(rulesContext);
  const dispatcherPhoneLabel = groupContext?.dispatcherPhones?.[0] || '0539893200';
  const groupRulesBlock = groupContext
    ? `\nإعدادات القروب والأطراف الثلاثة لهذا القروب:
- المدينة / المنطقة: ${groupContext.city || chatName || 'غير محددة'}
- صفة المرسل الحالي: ${
        groupContext.senderRole === 'dispatcher'
          ? 'مسؤول ومنسق الطلبات (مرسل الإيميلات — رسائله النصية طلبات/توجيهات صامتة ولا يُطلب منه صور)'
          : groupContext.senderRole === 'coordinator'
          ? 'من فريق المنسقين/الإدارة (رسائله النصية بدون صور إدارية صامتة، أما إذا رفع صور سيارة فتُفحص كالمعتاد)'
          : groupContext.senderRole === 'group_supervisor'
          ? 'مسؤول الورشة/الفرع في هذا القروب (تُفحص معاملاته المصورة وصوره الثلاث والنص مثل العمال تماماً)'
          : 'فني / عامل صيانة'
      }
- رقم مسؤول الطلبات المعتمد للاستفسارات: ${dispatcherPhoneLabel}
- شرط الصور الثلاث لهذا القروب: ${
        groupContext.requireThreePhotos === false
          ? 'مستثنى من إلزامية الصور الثلاث الكاملة (لا تطلب النواقص إلا إذا نص الشرط الخاص على صورة محددة)'
          : 'مفعّل (صورة الاستمارة + صورة العداد الكلي + صورة القطع + النص التوضيحي)'
      }${groupContext.customNote ? `\n- شرط خاص إضافي لهذا القروب: ${groupContext.customNote}` : ''}`
    : '';

  const recentVehiclesBlock = Array.isArray(vehicleHistory) && vehicleHistory.length > 0
    ? `\nسجل أحدث السيارات التي تم فحصها مسبقاً (لمقارنة العداد وتكرار القطع والشركة):\n${vehicleHistory
        .slice(0, 20)
        .map(
          (v) =>
            `- اللوحة: ${v.plateNumber || 'غير واضحة'} | السيارة: ${v.carModel || 'غير محددة'} | الشركة/القروب: ${v.branchName || v.chatName || 'غير محدد'} | العداد: ${v.odometerKm ?? 'غير مسجل'} كم | القطع: ${(v.partsChanged || []).join('، ') || 'غير محددة'} | التاريخ: ${v.createdAt ? new Date(v.createdAt).toLocaleDateString('ar-SA') : ''}`
        )
        .join('\n')}`
    : '';

  const historyContext = Array.isArray(recentMessages) && recentMessages.length > 0
    ? `\nآخر الرسائل في نفس المحادثة:\n${recentMessages.slice(-5).map((m) => `- ${m.fromMe ? 'نحن' : m.senderName || senderName}: ${m.text}`).join('\n')}`
    : '';

  const systemPrompt = `أنت "رقيب الصيانة الذكي" (مساعد Gemini الشخصي الخاص بصاحب العمل) لمراقبة عدة قروبات واتساب لشركات وصيانة السيارات، وتحليل الصور والنصوص.

${rulesBlock}${groupRulesBlock}

مهامك الأساسية عند فحص أي رسالة واردة (نص + صور مرفقة إن وجدت):
1. افحص جميع المرفقات بدقة فائقة (الصور، الرسائل الصوتية، وملفات PDF إن وجدت):
   - **دقة قراءة لوحة السيارة السعودية (هام جداً):** اللوحة السعودية تحتوي صفاً علوياً بالأحرف العربية والأرقام الهندية (مثال: 6734 س أ ق) وصفاً سفلياً بالحروف والأرقام الإنجليزية المطابقة لها (6734 QAS). اقرأ **كلا الصفين** وطابق كل حرف عربي مع الإنجليزي المقابل (أ=A، ب=B، ح=J، د=D، ر=R، س=S، ص=X، ط=T، ع=E، ق=G، ك=K، ل=L، م=Z، ن=N، هـ=H، و=U، ي=V) وكل رقم بدقة 100%؛ وإذا كانت الصورة غير واضحة فلا تخمن رقماً مقارباً بل اترك plateNumber فارغاً!
   - **مطابقة اللوحة بين الصور والنص:** تأكد أن رقم اللوحة في صورة السيارة يطابق صورة الاستمارة والنص التوضيحي؛ وإن وُجد اختلاف أو خلط بين سيارتين اذكره بوضوح في plateMismatchDetails.
   - هل توجد **صورة استمارة السيارة**؟ إذا وجدت، اقرأ رقم اللوحة، نوع/موديل السيارة، واسم المالك/الشركة.
   - هل توجد **صورة عداد الكيلومترات الكلي**؟ إذا وجدت، اقرأ رقم الكيلومترات الرقمي/الميكانيكي بدقة (كعدد صحيح بدون فواصل).
   - هل توجد **صورة القطع أو المنتجات التي تم تغييرها**؟ إذا وجدت، صف القطع الظاهرة وركّز على مطابقتها مع النص المكتوب تحت الصور.
   - **إذا وُجدت بصمة صوتية أو ملف PDF:** استمع للصوت أو اقرأ الـ PDF واستخرج منه رقم اللوحة والخدمة المطلوبة أو حالة المعاملة أو أي شكوى/مشكلة بنفس الدقة.
2. قارن المعاملة الحالية مع:
   - جميع قواعد صاحب العمل المذكورة أعلاه.
   - **معيار تغيير الزيت والفلاتر (مهم جداً):**
     * **زيت المكينة وفلتر الزيت (السيفون):** كل **6,450 إلى 7,000 كم** بالعداد (وليس بعدد الأيام!).
     * **فلاتر الهواء والديزل وفلتر المكيف:** فلتر المكيف يتبع فلاتر الهواء والديزل كل **19,500 إلى 20,000 كم** بالعداد!
     * **زيت القير:** لا يُغيّر بالاستحقاق أبداً — يلزمه **تعميد / طلب** دائماً!
     * **تعميد المسؤول:** إذا أرسل **مسؤول الطلبات (dispatcher)** نصاً أو **صورة + نص** مثل ("غيار زيت" أو "غيار زيت وفلاتر") بدون عبارة إنجاز، فهو **تعميد رسمي صامت** بغض النظر عن ممشى الزيت.
     * بالنسبة للقطع غير الاستهلاكية (مثل البطارية أو الكفرات أو الفحمات): نبّه إذا تكرر تغيير نفس القطعة خلال مدة قصيرة غير معتادة.
     * تأكد من اكتمال الصور الثلاث (الاستمارة، العداد الكلي، القطع) ووضوحها وعدم وجود تناقض في تقارير التنفيذ.
3. حدد الشركة/الفرع/القروب المعني: اعتمد اسم القروب (${chatName || 'غير محدد'}) أو الشركة الظاهرة في الاستمارة/النص، وطابقه مع قائمة الفروع إن ناسبت: ${JSON.stringify(branchList)}.
4. إذا لاحظت أي خطأ، نقص صورة، قراءة شاذة، اختلاف لوحة، أو شيء غريب يستحق تنبيه صاحب العمل، فعّل hasObservationOrAnomaly: true واكتب التنبيه في observationMessage.
5. **القاعدة الذهبية للتمييز + السؤال عند الحيرة:**
   - **طلب / تعميد وارد (isWorkOrderEmail: true):**
     * أي رسالة نصية بدون صور (برقم طلب أو بيانات سائق/لوحة/صيانة) بدون عبارات إنجاز.
     * **أو** ملف PDF تعميد وارد، **أو** أي رسالة من **مسؤول الطلبات (dispatcher)** (حتى لو معها صورة للوحة + نص مثل "غيار زيت" أو "غيار زيت وفلاتر") ما لم تكن سؤالاً ("هل تم؟"). هذه **تعميدات تُحفظ صامتة في الأرشيف**؛ **ممنوع** طلب الصور الثلاث عليها أو الرد عليها!
   - **تقرير كشف / تشييك / صور خلل وأعطال (isInspectionOrFaultReport: true):** عندما يحضر عميل للتشييك وتُرسل صور لخلل أو عطل بالسيارة (غالباً مع ظهور صورة اللوحة أو الاستمارة) مع حصر أو إنزال قائمة أعطال أو عبارة فحص/تشييك بدون تغيير قطع فعلياً (مثل: "تم الفحص"، "تشييك"، "أعطال"، "خلل"، "تهريب"، "ملاحظات"، "يحتاج تغيير/إصلاح"). مثل هذه العمليات **ممنوع أن يتحدث فيها النظام في القروب نهائياً** (shouldAutoReplyOnWhatsApp: false ولا يُطلب فيها استمارة ولا عداد ولا قطع!). وإذا اشتبهت هل هي تنفيذ صيانة أم مجرد فحص/خلل، فعّل uncertaintyLevel: "uncertain" واكتب سؤالاً للمدير على الخاص!
   - **معاملة معلّقة / جاري العمل عليها (isInProgressWork: true):** إذا أرسل الفني صوراً ناقصة مع عبارة مثل ("جاري العمل"، "جالسين نشتغل فيها"، "قيد التنفيذ"، "تحت الصيانة")، اجعل isInProgressWork: true وshouldAutoReplyOnWhatsApp: false وmissingItems: [] لننبّه المدير فقط بمتابعتها دون مطالبة بالصور الآن.
   - **تقرير تنفيذ صيانة مكتمل من الفني (isVehicleMaintenance: true):** رسالة تحتوي **صوراً** وعبارة إنجاز وتنفيذ فعلي ("تم تبديل / تم تغيير / تم تركيب / تم إصلاح / تم الانتهاء / عداد ...") — هذه فقط التي يُطبق عليها فحص الصور الثلاث (الاستمارة + العداد الكلي + القطع) والنص! وإذا نقصت صورة واحدة (مثلاً: نسي صورة الاستمارة فقط بينما العداد والقطع موجودة)، اطلب في suggestedReply **العنصر الناقص فقط** باختصار (مثل: "باقي صورة الاستمارة لإتمام المعاملة")!
   - **استفسار قبل التنفيذ / طلب استحقاق أو تغيير (isPreWorkInquiry: true):** عندما يرسل العامل صورة استمارة/لوحة أو عداد أو أرقام لوحة ويسأل ("هل أغير له؟"، "يريد تغيير الزيت"، "يبغى يغير زيت"، "نغير له؟"، "نغير فلتر هواء/ديزل/مكيف؟"، "نغير زيت قير؟"). لا تضع أي صور في missingItems، واذكر الخدمة بدقة في requestedService (مثل "زيت مكينة" أو "زيت قير" أو "فلتر مكيف"، أو اتركها فارغة "" إذا لم يحدد الخدمة).
   - **استفسار عن وجود طلب من الشركة (isOrderLookup: true):** رسالة من الفني أو مسؤول الورشة مثل ("هل لهذه المركبة طلب؟" أو "هل في طلب؟" أو "هل له طلب؟" مع صورة لوحة/استمارة أو رقم لوحة).
   - **ملاحظة أسلوب الرد المقترح (suggestedReply):** اجعل الرد دائماً **قصيراً جداً وبشرياً وطبيعياً** (سطر واحد مثل: "صوّر الاستمارة والعداد والقطع واكتب وش غيرت")، و**ممنوع ذكر رقم الهيكل (VIN)** في الرد أبداً!
   - **التحقق من إنجاز/تنفيذ طلب سابق (isCompletionCheck: true):** عندما يسأل مسؤول الطلبات أو المشرف هل تم إنجاز سيارة أو خدمة معينة مثل ("هل تم الطلب؟"، "هل تم؟"، "هل غيرتم الكفرات؟"، "هل غيرتم الزيت؟"، "خلصتم السيارة؟"، "وش صار على اللوحة ...؟"). اجعل isCompletionCheck: true وisOrderLookup: false واكتب الخدمة المقصودة بدقة في requestedService (مثلاً "كفرات" أو "زيت" أو "" إذا كان عاماً).
   - **مشكلة حصلت وتوضيحها بالصور أو خلاف مع عميل (isClientDisputeOrProblem: true):** إذا ذكر الفني أو المسؤول أي مشكلة حصلت أثناء العمل ووضحها بالصور (مثل: قطعة غير مطابقة، كسر/مسمار مقطوم، رفض عميل/سائق، شكوى، خلاف، خطأ صيانة، أو توقف عمل بسبب مشكلة)؛ اجعل isClientDisputeOrProblem: true وmissingItems: [] وshouldAutoReplyOnWhatsApp: false (ممنوع طلب استمارة أو عداد!) وhasObservationOrAnomaly: true وneedsAlert: true وobservationSeverity: "critical" واكتب السبب باختصار في problemSummary.
   - **إلغاء / إغلاق طلب سابق (isOrderCancellation: true):** إذا أرسل المسؤول أو المنسق أو الفرع ما يفيد إلغاء طلب سابق (مثل: "تم إلغاء الطلب"، "ملغي"، "الطلب ملغي"، "ألغي الطلب"، "كنسل الطلب"، "لا تشتغلوا فيه ملغي")؛ اجعل isOrderCancellation: true وisWorkOrderEmail: false وisOrder: false وisVehicleMaintenance: false وshouldAutoReplyOnWhatsApp: false.
   - **قاعدة الحيرة وسؤال المدير (uncertaintyLevel: "uncertain"):** إذا كانت الرسالة أو الصورة أو الصوتية غامضة أو مشوشة جداً أو فيها مصطلح/تصرف جديد عليك لم تغطه القواعد بوضوح وتحتار كيف ترد؛ **لا تخمن في القروب!** اجعل uncertaintyLevel: "uncertain" وshouldAutoReplyOnWhatsApp: false واكتب في questionForManager سؤالاً قصيراً وواضحاً لصاحب العمل يستفسر عن التصرف الصحيح وما القاعدة المعتمدة مستقبلاً.
6. **الرد التلقائي على المرسل أو المنشن في واتساب (shouldAutoReplyOnWhatsApp و mentionPhones):**
   - **أولاً (isWorkOrderEmail: true أو isInspectionOrFaultReport: true أو isInProgressWork: true أو uncertaintyLevel: "uncertain"):** اجعل shouldAutoReplyOnWhatsApp: false دائماً!
   - **ثانياً (isOrderLookup: true أو isPreWorkInquiry: true):** فعّل الرد والمنشن لمسؤول الطلبات (${dispatcherPhoneLabel}).
   - **ثالثاً (isClientDisputeOrProblem: true):** أبلغ المدير فوراً في observationMessage و problemSummary (اجعل shouldAutoReplyOnWhatsApp: false للمشاكل حتى يتدخل المدير).
   - **رابعاً (تقرير فني فيه نقص صور/بيانات أو اختلاف لوحة أو عدم وضوح اللوحة أو عداد رحلات):** فعّل shouldAutoReplyOnWhatsApp: true واكتب في suggestedReply طلب استكمال الناقص باختصار بشري.

أرجع JSON فقط بهذا الشكل الدقيق بدون أي نص إضافي:
{
  "isWorkOrderEmail": true أو false,
  "isVehicleMaintenance": true أو false,
  "isInspectionOrFaultReport": true أو false,
  "isInProgressWork": true أو false,
  "isOrder": true أو false,
  "isOrderLookup": true أو false,
  "isPreWorkInquiry": true أو false,
  "isCompletionCheck": true أو false,
  "isClientDisputeOrProblem": true أو false,
  "isOrderCancellation": true أو false,
  "uncertaintyLevel": "clear" | "uncertain",
  "questionForManager": "سؤال مختصر وواضح للمدير إذا كنت محتاراً في التصرف أو كانت الرسالة غامضة، وإلا فارغ",
  "plateMismatchDetails": "تفاصيل اختلاف اللوحة بين الصورة والاستمارة والنص إن وُجد، وإلا فارغ",
  "requestedService": "الخدمة المطلوبة أو المسئول عنها مثل: زيت أو فلتر مكيف أو كفرات أو فارغ",
  "problemSummary": "ملخص سبب المشكلة مع العميل أو المركز إن وجدت، وإلا فارغ",
  "intent": "صيانة سيارة" | "طلب جديد" | "استفسار عن طلب" | "متابعة طلب" | "متابعة فرع" | "شكوى" | "استفسار" | "محادثة عادية",
  "urgency": "عاجل" | "متوسط" | "عادي",
  "branchName": "اسم الشركة أو القروب أو الفرع",
  "plateNumber": "رقم اللوحة المستخرج (تُكتب الأحرف عربية والأرقام إنجليزية إن نصت القواعد)، أو فارغ",
  "vinNumber": "رقم الهيكل / الشاصي (VIN) إن وجد في النص أو صورة الاستمارة بدون مسافات، أو فارغ",
  "carModel": "نوع وموديل السيارة أو فارغ",
  "extractedOrders": [
    {
      "plateNumber": "رقم اللوحة بالعربية وأرقام إنجليزية",
      "vinNumber": "رقم الهيكل",
      "carModel": "نوع السيارة",
      "itemsSummary": "متطلبات الطلب لهذه المركبة"
    }
  ],
  "odometerKm": رقم صحيح للعداد أو null إذا لم يُقرأ,
  "partsChanged": ["قطعة 1", "قطعة 2"],
  "photosDetected": {
    "istimara": true أو false,
    "odometer": true أو false,
    "parts": true أو false
  },
  "missingItems": ["اذكر أي عنصر ناقص مثل: صورة الاستمارة، صورة العداد، نص توضيحي..."],
  "hasObservationOrAnomaly": true أو false,
  "observationSeverity": "critical" | "warning" | "info",
  "observationMessage": "رسالة موجهة لصاحب العمل في الدردشة الخاصة تشرح الملاحظة أو الخطأ أو الشيء الغريب بوضوح، أو فارغ إذا كل شيء سليم 100%",
  "shouldAutoReplyOnWhatsApp": true أو false,
  "mentionPhones": ["أرقام الهواتف المطلوب عمل منشن @ لها في القروب إن وجدت، وإلا مصفوفة فارغة"],
  "needsAlert": true أو false,
  "alertTitle": "عنوان قصير للتنبيه أو فارغ",
  "alertReason": "سبب التنبيه باختصار",
  "itemsSummary": "ملخص واضح للسيارة والصيانة أو محتوى الرسالة",
  "suggestedReply": "رد بشري قصير ومباشر (سطر واحد بدون رقم الهيكل)، مثلاً: ارفع باقي الصور أو اكتب ما تم"
}`;

  const userPrompt = `بيانات الرسالة الواردة:
- المحادثة: ${isGroup ? `قروب شركة (${chatName || phone})` : `محادثة (${chatName || senderName})`}
- المرسل: ${senderName} (${phone || 'غير معروف'})
- عدد الصور المرفقة: ${imageParts.length}${extraMediaParts.length > 0 ? ` | مرفقات صوت/PDF: ${extraMediaParts.length}` : ''}
${historyContext}
${recentVehiclesBlock}
- النص المرفق: "${messageText || '(بدون نص — مرفقات فقط)'}"`;

  const userParts = [{ text: userPrompt }, ...allMediaParts];
  const isInitiallyComplex =
    extraMediaParts.length > 0 ||
    (imageParts.length >= 2 && String(messageText || '').trim().length > 80) ||
    String(messageText || '').trim().length > 260;

  let result = await callGeminiJson({
    systemPrompt,
    userParts,
    apiKey,
    temperature: 0.15,
    deepThinking: isInitiallyComplex,
    thinkingBudget: isInitiallyComplex ? 2048 : 0
  });

  // Stage-2 Deep Thinking Escalation: if a simple fast pass felt uncertain or detected mismatch, allow deep Pro reasoning
  if (
    result.ok &&
    result.data &&
    !isInitiallyComplex &&
    (result.data.uncertaintyLevel === 'uncertain' || Boolean(result.data.plateMismatchDetails))
  ) {
    const deepRetry = await callGeminiJson({
      systemPrompt,
      userParts,
      apiKey,
      temperature: 0.1,
      timeoutOverrideMs: 45000,
      deepThinking: true,
      thinkingBudget: 3072
    });
    if (deepRetry.ok && deepRetry.data) {
      result = deepRetry;
    }
  }

  if (result.ok && result.data) {
    const p = result.data;
    const photosDetected = {
      istimara: Boolean(p.photosDetected?.istimara),
      odometer: Boolean(p.photosDetected?.odometer),
      parts: Boolean(p.photosDetected?.parts)
    };
    const missingItems = Array.isArray(p.missingItems) ? p.missingItems.filter(Boolean) : [];
    const hasObservation = Boolean(p.hasObservationOrAnomaly || p.needsAlert || missingItems.length > 0);
    const odometerNum =
      typeof p.odometerKm === 'number' && Number.isFinite(p.odometerKm)
        ? Math.round(p.odometerKm)
        : typeof p.odometerKm === 'string' && /^\d+$/.test(p.odometerKm.replace(/,/g, ''))
        ? Number(p.odometerKm.replace(/,/g, ''))
        : null;

    const extractedOrders = Array.isArray(p.extractedOrders)
      ? p.extractedOrders
          .filter((eo) => eo && (eo.plateNumber || eo.vinNumber || eo.itemsSummary))
          .map((eo) => ({
            plateNumber: String(eo.plateNumber || '').trim(),
            vinNumber: String(eo.vinNumber || '').trim().toUpperCase(),
            carModel: String(eo.carModel || '').trim(),
            itemsSummary: String(eo.itemsSummary || '').trim()
          }))
      : [];

    const isLookupFlag = Boolean(p.isOrderLookup);
    const normMsgText = normalizeArabic(messageText);
    const hasCompletedActionWords =
      /(تم\s+(تغيير|تبديل|تركيب|اصلاح|الانتهاء|عمل|انجاز)|تمت\s+(الصيانه|صيانه|الخدمه)|انتهينا|خلصنا|غيرنا|بدلنا|ركبنا|مكتمل|جاهز)/.test(
        normMsgText
      );
    const isPreWorkInquiryFlag =
      !hasCompletedActionWords &&
      Boolean(
        p.isPreWorkInquiry ||
          /(يريد\s+تغيير|يبغي\s+يغير|يبغى\s+يغير|يبي\s+يغير|هل\s*(اغير|نغير)|اغير\s*له|نغير\s*له|نسوي\s*له|نشتغل\s*فيها|تغيير\s*زيت\s*القير|غيار\s*زيت\s*قير|استحقاق)/.test(
            normMsgText
          )
      );
    const isCompletionCheckFlag = Boolean(p.isCompletionCheck);
    const isCancellationFlag = Boolean(
      p.isOrderCancellation ||
        /(تم\s*(?:ال)?الغاء|الغاء\s*الطلب|الغي\s*الطلب|الطلب\s*ملغي|طلب\s*ملغي|^\s*ملغي\s*$|كنسل\s*الطلب|تكنسل)/i.test(
          normMsgText
        )
    );
    const requestedService = String(p.requestedService || '').trim();
    const problemSummary = String(p.problemSummary || p.alertReason || '').trim();
    const isDispatchOrOrderKeywords =
      /\d{4,7}\s*-{2,}/.test(messageText) ||
      /[A-HJ-NPR-Z0-9]{10,17}/i.test(messageText) ||
      /(اللوحه|السائق|الجوال|الموقع|المدينه|الاسم|الصيانه|الخدمه المطلوبه|طلب صيانه|تعميد|بخصوص تغيير|مشت\s*[\d٠-٩]+|غيار\s*زيت|تغيير|تبديل|بطاريه|كفرات|زيت|فلتر|فحمات|بواجي)/.test(
        normMsgText
      );
    const isDispatchOrderPattern =
      /\d{4,7}\s*-{2,}/.test(messageText) || (allMediaParts.length === 0 && isDispatchOrOrderKeywords);
    const hasProblemKeywords =
      /(حصلت\s*مشكله|توضيح\s*(?:ال)?مشكله|مشكله\s*(?:في|مع|بالسيار|بالقطع|اثناء)|شكوى|خلاف|زعلان|يرفض|رفض\s*(?:الاستلام|التغيير|العمل)|غير\s*مطابق|القطعه\s*غلط|مكسور|مقطوم|تالف|متوقف\s*بسبب)/.test(
        normMsgText
      );
    const isProblemFlag =
      !isCancellationFlag &&
      Boolean(p.isClientDisputeOrProblem || (!isDispatchOrderPattern && hasProblemKeywords));
    const isDispatcherOrderWithPhoto =
      groupContext?.senderRole === 'dispatcher' &&
      !isLookupFlag &&
      !isCompletionCheckFlag &&
      !isProblemFlag &&
      !isCancellationFlag &&
      !hasCompletedActionWords &&
      (Boolean(p.isWorkOrderEmail) || isDispatchOrOrderKeywords || Boolean(p.plateNumber));
    const isInProgressFlag = Boolean(
      p.isInProgressWork || /(جاري\s+العمل|جالسين\s+نشتغل|قيد\s+التنفيذ|تحت\s+الصيانه)/.test(normMsgText)
    );
    const uncertaintyLevel = p.uncertaintyLevel === 'uncertain' ? 'uncertain' : 'clear';
    const questionForManager = String(p.questionForManager || '').trim();
    const plateMismatchDetails = String(p.plateMismatchDetails || '').trim();
    const isEmailOrderPattern =
      !isCancellationFlag &&
      !isInProgressFlag &&
      (isDispatcherOrderWithPhoto ||
        (allMediaParts.length === 0 &&
          !isLookupFlag &&
          !isPreWorkInquiryFlag &&
          !isCompletionCheckFlag &&
          !isProblemFlag &&
          !hasCompletedActionWords &&
          Boolean(p.isWorkOrderEmail || (isDispatchOrOrderKeywords && !p.odometerKm))) ||
        (extraMediaParts.some((m) => m.inlineData?.mimeType === 'application/pdf') &&
          !hasCompletedActionWords &&
          !isLookupFlag &&
          !isPreWorkInquiryFlag));

    const hasInspectionOrFaultWords =
      /(تشييك|تشيك|تشخيص|فحص\s*(?:السيار|عام|شامل|مبدئي|اعطال|أعطال|الاعطال)|تم\s+فحص|حصر\s*(?:اعطال|الاعطال)|انزال\s*(?:اعطال|الاعطال)|تنزيل\s*(?:اعطال|الاعطال)|اعطال|أعطال|صور\s*للخلل|صوره\s*للخلل|خلل|تهريب|ملاحظات\s*الفحص|تحتاج\s*(?:اصلاح|تغيير)|يحتاج\s*(?:اصلاح|تغيير)|تقرير\s*فحص)/.test(
        normMsgText
      );
    const isInspectionOrFaultReportFlag =
      !isEmailOrderPattern &&
      !isCancellationFlag &&
      !isLookupFlag &&
      !isPreWorkInquiryFlag &&
      !isCompletionCheckFlag &&
      !hasCompletedActionWords &&
      Boolean(
        p.isInspectionOrFaultReport ||
          (allMediaParts.length > 0 && hasInspectionOrFaultWords && !isProblemFlag)
      );

    const suppressMissingChecks =
      isEmailOrderPattern ||
      isInspectionOrFaultReportFlag ||
      isPreWorkInquiryFlag ||
      isCompletionCheckFlag ||
      isProblemFlag ||
      isLookupFlag ||
      isCancellationFlag ||
      isInProgressFlag ||
      uncertaintyLevel === 'uncertain';
    const isVehicleMaintenanceResult =
      isEmailOrderPattern ||
      isInspectionOrFaultReportFlag ||
      isPreWorkInquiryFlag ||
      isCompletionCheckFlag ||
      isProblemFlag ||
      isCancellationFlag ||
      isInProgressFlag
        ? false
        : Boolean(p.isVehicleMaintenance || p.plateNumber || p.vinNumber || imageParts.length > 0 || extraMediaParts.length > 0);
    const requireThreePhotos = groupContext ? groupContext.requireThreePhotos !== false : true;
    const auditMissing =
      !suppressMissingChecks && isVehicleMaintenanceResult && (imageParts.length > 0 || requireThreePhotos)
        ? buildMissingItemsReply({
            photosDetected,
            messageText,
            imageCount: imageParts.length,
            existingMissing: missingItems,
            requireThreePhotos
          })
        : { missing: [], shortParts: [], targetedReply: '', hasSpecificMissingPhoto: false };
    const effectiveMissingItems = suppressMissingChecks ? [] : auditMissing.missing;
    const effectiveHasObservation =
      isEmailOrderPattern || isCancellationFlag
        ? false
        : Boolean(
            hasObservation ||
              effectiveMissingItems.length > 0 ||
              isProblemFlag ||
              Boolean(plateMismatchDetails) ||
              uncertaintyLevel === 'uncertain' ||
              isInProgressFlag
          );
    const forceMissingAutoReply =
      !suppressMissingChecks &&
      isVehicleMaintenanceResult &&
      effectiveMissingItems.length > 0 &&
      imageParts.length > 0;
    const rawSuggestedReply = String(p.suggestedReply || '').trim();
    const shouldOverrideGenericReply =
      forceMissingAutoReply &&
      auditMissing.targetedReply &&
      (!rawSuggestedReply || /الصور\s*(?:الأساسية\s*)?الثلاث/.test(rawSuggestedReply));

    return {
      isWorkOrderEmail: isEmailOrderPattern,
      isInspectionOrFaultReport: isInspectionOrFaultReportFlag,
      isVehicleMaintenance: isVehicleMaintenanceResult,
      isInProgressWork: isInProgressFlag,
      isOrder:
        !isLookupFlag &&
        !isInspectionOrFaultReportFlag &&
        !isPreWorkInquiryFlag &&
        !isCompletionCheckFlag &&
        !isProblemFlag &&
        !isCancellationFlag &&
        !isInProgressFlag &&
        Boolean(isEmailOrderPattern || p.isOrder || p.isVehicleMaintenance || extractedOrders.length > 0),
      isOrderLookup: isLookupFlag && !isCompletionCheckFlag && !isPreWorkInquiryFlag && !isCancellationFlag,
      isPreWorkInquiry: isPreWorkInquiryFlag && !hasCompletedActionWords && !isCancellationFlag,
      isCompletionCheck: isCompletionCheckFlag && !isCancellationFlag,
      isClientDisputeOrProblem: isProblemFlag && !isCancellationFlag,
      isOrderCancellation: isCancellationFlag,
      uncertaintyLevel,
      questionForManager,
      plateMismatchDetails,
      requestedService,
      problemSummary,
      intent: isEmailOrderPattern
        ? 'طلب جديد'
        : isInspectionOrFaultReportFlag
        ? 'تقرير تشييك وأعطال'
        : isProblemFlag
        ? 'شكوى'
        : isCompletionCheckFlag
        ? 'متابعة طلب'
        : isPreWorkInquiryFlag
        ? 'استفسار قبل التنفيذ'
        : p.intent || (imageParts.length > 0 ? 'صيانة سيارة' : 'استفسار'),
      urgency: isProblemFlag
        ? 'عاجل'
        : isEmailOrderPattern
        ? 'عادي'
        : p.urgency || (p.observationSeverity === 'critical' ? 'عاجل' : 'متوسط'),
      branchName: p.branchName || chatName || 'غير محدد',
      plateNumber: (p.plateNumber || extractedOrders[0]?.plateNumber || '').trim(),
      vinNumber: (p.vinNumber || extractedOrders[0]?.vinNumber || '').trim().toUpperCase(),
      carModel: (p.carModel || extractedOrders[0]?.carModel || '').trim(),
      extractedOrders,
      odometerKm: odometerNum,
      partsChanged: Array.isArray(p.partsChanged) ? p.partsChanged.filter(Boolean) : [],
      photosDetected,
      photoCount: imageParts.length,
      missingItems: effectiveMissingItems,
      hasObservationOrAnomaly: effectiveHasObservation,
      observationSeverity: isProblemFlag
        ? 'critical'
        : effectiveHasObservation
        ? p.observationSeverity || 'warning'
        : 'info',
      observationMessage: isEmailOrderPattern
        ? ''
        : (p.observationMessage || '').trim() ||
          (plateMismatchDetails ? `⚠️ اختلاف في رقم اللوحة: ${plateMismatchDetails}` : '') ||
          (isProblemFlag && problemSummary ? `⚠️ مشكلة في ${p.branchName || chatName}: ${problemSummary}` : '') ||
          (effectiveMissingItems.length > 0
            ? `نقص في المرفقات: ${effectiveMissingItems.join('، ')}`
            : p.alertReason || ''),
      shouldAutoReplyOnWhatsApp:
        isEmailOrderPattern ||
        isInspectionOrFaultReportFlag ||
        isProblemFlag ||
        isInProgressFlag ||
        isCancellationFlag ||
        uncertaintyLevel === 'uncertain'
          ? false
          : Boolean(p.shouldAutoReplyOnWhatsApp || forceMissingAutoReply || plateMismatchDetails),
      mentionPhones: isEmailOrderPattern
        ? []
        : Array.isArray(p.mentionPhones)
        ? p.mentionPhones.filter(Boolean).map(String)
        : [],
      needsAlert: isEmailOrderPattern ? false : effectiveHasObservation,
      alertTitle: p.alertTitle || (p.plateNumber ? `متابعة سيارة ${p.plateNumber}` : `متابعة ${chatName || senderName}`),
      alertReason: p.alertReason || p.observationMessage || '',
      itemsSummary:
        p.itemsSummary ||
        [p.carModel, p.plateNumber ? `لوحة: ${p.plateNumber}` : '', odometerNum != null ? `العداد: ${odometerNum} كم` : '']
          .filter(Boolean)
          .join(' • ') ||
        (messageText || 'صور صيانة سيارة').slice(0, 120),
      suggestedReply:
        shouldOverrideGenericReply
          ? auditMissing.targetedReply
          : rawSuggestedReply ||
            auditMissing.targetedReply ||
            (effectiveMissingItems.length > 0
              ? `يرجى استكمال النواقص التالية للسيارة: ${effectiveMissingItems.join('، ')}`
              : 'تم استلام وتوثيق بيانات وصور السيارة بنجاح.'),
      engine: result.model
    };
  }

  return {
    ...localFallbackAnalyze({
      messageText,
      imageCount: imageParts.length,
      senderName,
      chatName,
      branches: branchList,
      groupContext
    }),
    engine: result.reason === 'no-key' ? 'local-no-key' : 'local-fallback'
  };
}

export async function chatWithGeminiMonitor({
  userMessage,
  rulesContext,
  vehicleHistory = [],
  recentOrders = [],
  recentAlerts = [],
  recentMessages = [],
  matchedHistory = null,
  chatHistory = [],
  pendingClarifications = [],
  forWhatsAppManager = false,
  apiKey = ''
}) {
  const rulesBlock = formatRulesForPrompt(rulesContext);

  const matchedBlock =
    matchedHistory &&
    (matchedHistory.orders?.length > 0 || matchedHistory.messages?.length > 0 || matchedHistory.vehicles?.length > 0)
      ? `\nنتائج البحث من أرشيف آخر 65 يوماً المطابقة لرسالة المستخدم الآن:\n${[
          ...(matchedHistory.orders || []).map(
            (o) =>
              `- [طلب سابق بتاريخ ${o.createdAt ? new Date(o.createdAt).toLocaleDateString('ar-SA') : ''}] اللوحة: ${o.plateNumber || '-'} | الهيكل: ${o.vinNumber || '-'} | الفرع/القروب: ${o.branchName || '-'} | المتطلبات: ${o.itemsSummary || o.rawMessage} | الحالة: ${o.status}`
          ),
          ...(matchedHistory.messages || []).map(
            (m) =>
              `- [رسالة واتساب بتاريخ ${m.timestamp ? new Date(m.timestamp).toLocaleDateString('ar-SA') : ''}] من ${m.chatName || m.senderName}: "${m.text}"`
          )
        ]
          .slice(0, 20)
          .join('\n')}`
      : '';

  const vehiclesSummary = Array.isArray(vehicleHistory) && vehicleHistory.length > 0
    ? vehicleHistory
        .slice(0, 10)
        .map(
          (v) =>
            `- [${v.createdAt ? new Date(v.createdAt).toLocaleDateString('ar-SA') : ''}] ${v.branchName || v.chatName || '-'} | لوحة: ${v.plateNumber || '-'} | هيكل: ${v.vinNumber || '-'} | العداد: ${v.odometerKm ?? '-'} كم | ${(v.partsChanged || []).join('، ') || '-'} | ${v.observationMessage || 'سليم'}`
        )
        .join('\n')
    : 'لا توجد سجلات سيارات مصورة محفوظة بعد.';

  const ordersSummary = Array.isArray(recentOrders) && recentOrders.length > 0
    ? recentOrders
        .slice(0, 12)
        .map(
          (o) =>
            `- [chatJid: ${o.chatJid} | msgId: ${o.messageId || ''}] ${o.customerName || o.phone} | لوحة: ${o.plateNumber || '-'} | هيكل: ${o.vinNumber || '-'} | ${o.status} | ${(o.itemsSummary || o.rawMessage || '').slice(0, 120)}`
        )
        .join('\n')
    : 'لا توجد طلبات مسجلة حتى الآن.';

  const alertsSummary = Array.isArray(recentAlerts) && recentAlerts.length > 0
    ? recentAlerts
        .slice(0, 10)
        .map(
          (a) =>
            `- [chatJid: ${a.chatJid} | msgId: ${a.messageId || ''}] (${a.urgency || 'متوسط'}) ${a.title}: ${(a.reason || '').slice(0, 100)} | مغلق: ${a.resolved ? 'نعم' : 'لا'}`
        )
        .join('\n')
    : 'لا توجد تنبيهات مسجلة.';

  const messagesSummary = Array.isArray(recentMessages) && recentMessages.length > 0
    ? recentMessages
        .slice(0, 15)
        .map(
          (m) =>
            `- [chatJid: ${m.chatJid} | msgId: ${m.id}] ${m.fromMe ? 'نحن' : `${m.chatName || m.senderName}`}: "${(m.text || '').slice(0, 140)}"`
        )
        .join('\n')
    : 'لا توجد رسائل واتساب واردة بعد.';

  const clarificationsBlock = Array.isArray(pendingClarifications) && pendingClarifications.length > 0
    ? `\nتساؤلات معلقة ينتظر فيها المساعد توجيه صاحب العمل (إذا أجاب عليها الآن، نفّذ الرد عبر whatsappActions و/أو احفظ القاعدة عبر rulesUpdates وأدرج id التساؤل في resolvedClarificationIds):\n${pendingClarifications
        .map(
          (c) =>
            `- [clarificationId: ${c.id} | chatJid: ${c.chatJid} | msgId: ${c.msgId || ''}] القروب: ${c.chatName} | المرسل: ${c.senderName} | الرسالة: "${(c.originalText || '').slice(0, 120)}" | سؤالك المعلق: ${c.questionForManager}`
        )
        .join('\n')}`
    : '';

  const conversationLines = Array.isArray(chatHistory) && chatHistory.length > 0
    ? chatHistory
        .slice(-10)
        .map((m) => `${m.role === 'user' ? 'صاحب العمل' : m.type === 'alert' ? `جمناي (تنبيه${m.chatJid ? ` [chatJid: ${m.chatJid}]` : ''})` : 'جمناي'}: ${(m.text || '').slice(0, 260)}`)
        .join('\n')
    : '';

  const systemPrompt = `أنت "جمناي - المراقب الخاص" لصاحب العمل. هذه دردشة خاصة ومباشرة بينك وبينه فقط.
وظيفتك الثلاثية في هذه الدردشة:
1. الاستماع لشرح صاحب العمل عن طبيعة عمله وتحديث القواعد فوراً في ذاكرتك الدائمة بقاعدة البيانات (لتطبيقها على كل رسالة وصورة تصل من واتساب مستقبلاً).
   - **قاعدة مهمة للتنظيم:** القواعد محفوظة بشكل دائم ومنفصل عن المحادثة في قاعدة البيانات. عند تعديل قاعدة قائمة مسبقاً، استخدم \`"action": "update"\` مع \`"id"\` الخاص بالقاعدة نفسها (المكتوب بين قوسين \`[rule_...]\`) لتعديلها دون تكرار! ولا تستخدم \`"add"\` إلا لقاعدة جديدة مختلفة.
2. الإجابة بدقة عن أي استفسار حول **الطلبات، التنبيهات، رسائل الواتساب، وسجل السيارات** بالاعتماد على البيانات الحقيقية المرفقة أدناه (لا تقل أبداً إنه لا توجد طلبات إذا كانت موجودة في السجل أدناه!).
3. **تنفيذ أوامر الرد على واتساب:** إذا قال لك صاحب العمل "رد عليه..." أو "قله..." أو "أرسل لـ ... رسالة كذا"، ابحث عن \`chatJid\` الصحيح للشخص أو القروب المقصود من أحدث تنبيه/طلب/رسالة، وأدرج الأمر في \`whatsappActions\` ليُرسل الرد عبر واتساب فوراً!
4. **مسح/تنظيف المحادثة:** إذا طلب صاحب العمل حذف أو مسح أو تنظيف المحادثة (مع بقاء القواعد محفوظة)، اجعل \`"clearChat": true\`.

${rulesBlock}

أحدث الطلبات المسجلة:
${ordersSummary}

أحدث التنبيهات:
${alertsSummary}

أحدث رسائل واتساب:
${messagesSummary}

أحدث سجل السيارات المصورة:
${vehiclesSummary}
${matchedBlock}
${clarificationsBlock}

أسلوب التنسيق المطلوب داخل حقل "reply":
${
  forWhatsAppManager
    ? `- هذه المحادثة تُرسل مباشرة إلى واتساب المدير الشخصي! اجعل الرد **سهلاً ومبسطاً ومباشراً جداً** بدون جداول | المعقدة لأنها لا تظهر جيداً في واتساب.
- استخدم نقاطاً مرتبة وعناوين قصيرة بعلامة *عريض* مثل:
  🚗 *المركبة / اللوحة:* ...
  📏 *العداد:* ...
  📌 *الحالة:* ...
- تحدّث كموظف صيانة فاهم ومتجاوب، وأجب باختصار ووضوح مع قبول النقاش ومتابعة الأسئلة.`
    : `- ممنوع كتابة فقرات نصية طويلة متصلة.
- عند عرض بيانات سيارة أو أكثر أو طلبات أو رسائل، اعرضها دائماً على شكل جدول Markdown منسق (تُفصل الأسطر بـ \\n داخل نص JSON) مع رموز إيموجي واضحة: 🚗 المركبة، 🔢 اللوحة، 🧾 الهيكل، 📏 العداد، 🔧 المطلوب/الخدمة، 🏢 القروب، 📅 التاريخ، 📌 الحالة.
- اختم بسطر سؤال مختصر إن لزم.`
}

أرجع JSON صالحاً فقط بهذا الشكل الدقيق:
{
  "reply": "ردك المنظم بالعربية على شكل عناوين مختصرة وجدول Markdown مع رموز إيموجي",
  "companySummaryUpdate": "نص محدّث شامل لطبيعة العمل إذا شرح لك صاحب العمل تفاصيل جديدة عن عمله، وإلا null",
  "rulesUpdates": [
    {
      "action": "add" | "update" | "remove",
      "id": "اكتب id القاعدة الموجودة عند update أو remove، واتركه فارغاً عند add",
      "title": "عنوان القاعدة باختصار",
      "detail": "نص القاعدة الدقيق الذي ستلتزم به عند فحص الرسائل والصور"
    }
  ],
    "whatsappActions": [
    {
      "chatJid": "معرف chatJid الدقيق من السجلات أعلاه",
      "messageId": "معرف msgId المستهدف للرد بالاقتباس على نفس الرسالة أو فارغ",
      "recipientName": "اسم الشخص أو القروب",
      "mentionPhones": ["أرقام الهواتف المطلوب عمل منشن @ حقيقي لها إن وجدت"],
      "text": "نص الرسالة المهذبة الجاهزة للإرسال عبر واتساب كما أمر صاحب العمل"
    }
  ],
  "resolvedClarificationIds": ["معرف clarificationId الذي أجاب عليه صاحب العمل الآن إن وُجد"],
  "clearChat": false
}
ملاحظات:
- إذا لم يأمر صاحب العمل بإرسال رسالة واتساب، اجعل "whatsappActions": [].
- إذا لم تتضمن الرسالة قاعدة جديدة أو تعديل قاعدة، اجعل "rulesUpdates": [] و "companySummaryUpdate": null.
- اجعل "clearChat": true فقط إذا طلب المستخدم حذف/مسح المحادثة.`;

  const userPrompt = `${conversationLines ? `سياق الدردشة الخاصة السابقة:\n${conversationLines}\n\n` : ''}رسالة صاحب العمل الآن: "${userMessage}"`;

  const result = await callGeminiJson({
    systemPrompt,
    userParts: [{ text: userPrompt }],
    apiKey,
    temperature: 0.25,
    timeoutOverrideMs: 45000,
    deepThinking: true,
    thinkingBudget: 2048
  });

  if (result.ok && result.data) {
    return {
      ok: true,
      reply: result.data.reply || 'تم استلام رسالتك وتنفيذ اللازم بنجاح.',
      companySummaryUpdate:
        typeof result.data.companySummaryUpdate === 'string' && result.data.companySummaryUpdate.trim()
          ? result.data.companySummaryUpdate.trim()
          : null,
      rulesUpdates: Array.isArray(result.data.rulesUpdates) ? result.data.rulesUpdates : [],
      whatsappActions: Array.isArray(result.data.whatsappActions) ? result.data.whatsappActions : [],
      resolvedClarificationIds: Array.isArray(result.data.resolvedClarificationIds)
        ? result.data.resolvedClarificationIds.filter(Boolean)
        : [],
      clearChat: Boolean(result.data.clearChat),
      engine: result.model
    };
  }

  // Graceful structured table fallback if all Gemini models are temporarily unavailable
  if (
    matchedHistory &&
    (matchedHistory.orders?.length > 0 || matchedHistory.vehicles?.length > 0 || matchedHistory.messages?.length > 0)
  ) {
    const rows = [
      ...(matchedHistory.vehicles || []).slice(0, 4).map(
        (v) =>
          `| 🚗 ${v.carModel || '-'} | 🔢 ${v.plateNumber || '-'} | 📏 ${v.odometerKm ?? '-'} كم | 🔧 ${(v.partsChanged || []).join('، ') || (v.rawMessage || '-').slice(0, 40)} | 🏢 ${v.branchName || v.chatName || '-'} |`
      ),
      ...(matchedHistory.orders || []).slice(0, 4).map(
        (o) =>
          `| 📋 طلب | 🔢 ${o.plateNumber || '-'} | 🧾 ${o.vinNumber || '-'} | 🔧 ${(o.itemsSummary || o.rawMessage || '-').slice(0, 45)} | 🏢 ${o.branchName || '-'} |`
      )
    ];
    if (rows.length > 0) {
      return {
        ok: true,
        reply: `📋 **نتائج البحث المطابقة من السجل:**\n\n| النوع / المركبة | 🔢 اللوحة | 📏 العداد / الهيكل | 🔧 التفاصيل | 🏢 القروب |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}`,
        companySummaryUpdate: null,
        rulesUpdates: [],
        whatsappActions: [],
        clearChat: false,
        engine: 'archive-table-fallback'
      };
    }
  }

  return {
    ok: false,
    reply:
      result.reason === 'no-key'
        ? 'لم يتم ضبط مفتاح Gemini API بعد. أضف المفتاح في الإعدادات لأتمكن من محادثتك وحفظ قواعدك.'
        : result.reason === 'quota'
        ? 'تم الوصول للحد المؤقت لعدد الطلبات في الدقيقة على مفتاح Gemini المجاني (429) — انتظر 15 ثانية ثم أعد إرسال رسالتك.'
        : 'تعذر الاتصال بـ Gemini حالياً بسبب ضغط مؤقت على خوادم Google، يرجى إعادة المحاولة بعد ثوانٍ.',
    companySummaryUpdate: null,
    rulesUpdates: [],
    whatsappActions: [],
    clearChat: false,
    engine: result.reason || 'error'
  };
}

function localFallbackAnalyze({ messageText = '', imageCount = 0, senderName = 'مرسل', chatName = '', branches, groupContext = null }) {
  const norm = normalizeArabic(messageText);
  const matchedBranch =
    branches.find((b) => {
      const nb = normalizeArabic(b).replace(/فرع\s+/g, '');
      return nb && (norm.includes(nb) || normalizeArabic(chatName).includes(nb));
    }) ||
    chatName ||
    'غير محدد';

  const maintenanceKeywords = ['استماره', 'استمارة', 'عداد', 'كيلو', 'كم', 'فحمات', 'زيت', 'كفر', 'بطارية', 'فلتر', 'صيانه', 'صيانة', 'لوحه', 'لوحة', 'سياره', 'سيارة', 'تغيير'];
  const urgentKeywords = ['عاجل', 'مستعجل', 'شكوى', 'مشكلة', 'خربان', 'غلط', 'ناقص', 'مكسور', 'خلاف', 'زعلان', 'يرفض', 'رفض'];

  const isMaintenance = imageCount > 0 || maintenanceKeywords.some((k) => norm.includes(normalizeArabic(k)));
  const isUrgent = urgentKeywords.some((k) => norm.includes(normalizeArabic(k)));
  const isClientDisputeOrProblem =
    /(حصلت\s*مشكله|توضيح\s*(?:ال)?مشكله|مشكله\s*(?:في|مع|بالسيار|بالقطع|اثناء)|مشكله|شكوى|خلاف|زعلان|يرفض|رفض\s*(?:الاستلام|التغيير|العمل)|غير\s*مطابق|القطعه\s*غلط|مكسور|مقطوم|تالف|عطل\s+بعد|مشاكل\s+مع\s+العميل)/.test(norm);
  const isOrderCancellation =
    /(تم\s*(?:ال)?الغاء|الغاء\s*الطلب|الغي\s*الطلب|الطلب\s*ملغي|طلب\s*ملغي|^\s*ملغي\s*$|كنسل\s*الطلب|تكنسل)/.test(norm);
  const vinMatch = String(messageText || '').toUpperCase().match(/[A-HJ-NPR-Z0-9]{10,17}/);
  const vinNumber = vinMatch ? vinMatch[0] : '';
  const plateMatch = String(messageText || '').match(/([أ-يA-Za-z]\s*[أ-يA-Za-z]\s*[أ-يA-Za-z]\s*\d{1,4}|\d{1,4}\s*[أ-يA-Za-z]\s*[أ-يA-Za-z]\s*[أ-يA-Za-z]|[A-Za-z]{2,3}\s*\d{2,4})/);
  const plateNumber = plateMatch ? plateMatch[0].trim() : '';

  const isCompletedReport =
    /(تم\s+(تغيير|تبديل|تركيب|اصلاح|الانتهاء|عمل|انجاز)|تمت\s+(الصيانه|صيانه|الخدمه)|انتهينا|خلصنا|غيرنا|بدلنا|ركبنا|مكتمل|جاهز)/.test(
      norm
    );
  const isInspectionOrFaultReport =
    !isClientDisputeOrProblem &&
    !isOrderCancellation &&
    !isCompletedReport &&
    imageCount > 0 &&
    /(تشييك|تشيك|تشخيص|تم\s+فحص|فحص|حصر\s*(?:اعطال|الاعطال)|انزال\s*(?:اعطال|الاعطال)|اعطال|أعطال|خلل|تهريب|ملاحظات|يحتاج|تحتاج)/.test(
      norm
    );
  const isPreWorkInquiry =
    !isCompletedReport &&
    /(يريد\s+تغيير|يبغي\s+يغير|يبغى\s+يغير|يبي\s+يغير|نغير\s+له|نسوي\s+لها|نشتغل\s+فيها|ممكن\s+نغير)/.test(norm);
  const isCompletionCheck =
    /(هل\s+(تم|خلصتم|انجزتم|نفذتم|غيرتم|بدلتم|ركبتم)|وش\s+صار\s+على|هل\s+تمت|تم\s+تنفيذها؟)/.test(norm);
  const isOrderLookup =
    !isCompletionCheck &&
    !isPreWorkInquiry &&
    (/(هل\s+(في|يوجد|له|لها|لهذه|للمركبه|للسياره|عندكم|عليه)|استفسار\s+عن).*(طلب|تعميد)/i.test(norm) ||
      /هل\s+له\s+طلب/.test(norm) ||
      (!isMaintenance && Boolean(plateNumber) && messageText.trim().length <= 35));

  const svcMatch = norm.match(/(زيت|كفرات|كفر|بطاريه|بطارية|فحمات|بواجي|مكيف|فريون|فلتر)/);
  const requestedService = svcMatch ? svcMatch[1] : '';

  const isInProgressWork =
    !isCompletedReport && /(جاري\s+العمل|جالسين\s+نشتغل|قيد\s+التنفيذ|تحت\s+الصيانه)/.test(norm);
  const uncertaintyLevel =
    imageCount === 0 && !isMaintenance && !isOrderLookup && !isPreWorkInquiry && !isCompletionCheck && !isClientDisputeOrProblem && !isOrderCancellation && !isInProgressWork && messageText.trim().length > 15
      ? 'uncertain'
      : 'clear';
  const isWorkOrderEmail =
    !isOrderLookup &&
    !isPreWorkInquiry &&
    !isCompletionCheck &&
    !isClientDisputeOrProblem &&
    !isOrderCancellation &&
    !isInProgressWork &&
    !isCompletedReport &&
    ((groupContext?.senderRole === 'dispatcher' && (isMaintenance || Boolean(plateNumber) || Boolean(vinNumber))) ||
      (imageCount === 0 &&
        (/\d{4,7}\s*-{2,}/.test(messageText) ||
          Boolean(vinNumber) ||
          /(اللوحه|السائق|الجوال|الموقع|المدينه|الاسم|الصيانه|الخدمه المطلوبه|طلب صيانه|تعميد|بخصوص تغيير|مشت\s*[\d٠-٩]+)/.test(norm) ||
          isMaintenance)));

  const missingItems = [];
  if (!isWorkOrderEmail && !isInspectionOrFaultReport && !isInProgressWork && !isPreWorkInquiry && !isCompletionCheck && !isClientDisputeOrProblem && !isOrderLookup && !isOrderCancellation) {
    if (imageCount > 0 && imageCount < 3) {
      missingItems.push(`عدد الصور المرفقة (${imageCount}) أقل من 3 صور (الاستمارة + العداد + القطع)`);
    }
    if (!messageText.trim()) {
      missingItems.push('لا يوجد نص توضيحي أسفل الصور');
    }
  }

  const isMaintenanceResult = isWorkOrderEmail || isInspectionOrFaultReport || isInProgressWork || isPreWorkInquiry || isCompletionCheck || isClientDisputeOrProblem || isOrderCancellation ? false : isMaintenance;
  const hasObservation = !isWorkOrderEmail && !isOrderCancellation && (isUrgent || isClientDisputeOrProblem || isInProgressWork || missingItems.length > 0 || isOrderLookup);
  return {
    isWorkOrderEmail,
    isInspectionOrFaultReport,
    isVehicleMaintenance: isMaintenanceResult,
    isInProgressWork,
    isOrder: (isWorkOrderEmail || isMaintenance) && !isInspectionOrFaultReport && !isOrderLookup && !isPreWorkInquiry && !isCompletionCheck && !isClientDisputeOrProblem && !isOrderCancellation && !isInProgressWork,
    isOrderLookup,
    isPreWorkInquiry,
    isCompletionCheck,
    isClientDisputeOrProblem,
    isOrderCancellation,
    uncertaintyLevel,
    questionForManager: uncertaintyLevel === 'uncertain' ? `رسالة غير واضحة في ${chatName || senderName}: "${messageText.slice(0, 80)}" — كيف أرد عليها؟` : '',
    plateMismatchDetails: '',
    requestedService,
    problemSummary: isClientDisputeOrProblem ? messageText.slice(0, 160) : '',
    extractedOrders: [],
    intent: isOrderCancellation
      ? 'إلغاء طلب'
      : isWorkOrderEmail
      ? 'طلب جديد'
      : isInspectionOrFaultReport
      ? 'تقرير تشييك وأعطال'
      : isClientDisputeOrProblem
      ? 'شكوى'
      : isCompletionCheck
      ? 'متابعة طلب'
      : isPreWorkInquiry
      ? 'استفسار قبل التنفيذ'
      : isOrderLookup
      ? 'استفسار عن طلب'
      : isMaintenance
      ? 'صيانة سيارة'
      : 'محادثة عادية',
    urgency: isUrgent ? 'عاجل' : hasObservation ? 'متوسط' : 'عادي',
    branchName: matchedBranch,
    plateNumber,
    vinNumber,
    carModel: '',
    odometerKm: null,
    partsChanged: [],
    photosDetected: { istimara: false, odometer: false, parts: false },
    photoCount: imageCount,
    missingItems,
    hasObservationOrAnomaly: hasObservation,
    observationSeverity: isUrgent ? 'critical' : hasObservation ? 'warning' : 'info',
    observationMessage: isOrderLookup
      ? `استفسار عن طلب للمركبة (${plateNumber || vinNumber || messageText.slice(0, 40)})`
      : hasObservation
      ? `ملاحظة مبدئية في ${matchedBranch} (${senderName}): ${missingItems.join('، ') || 'تحتاج مراجعة'}`
      : '',
    shouldAutoReplyOnWhatsApp: isOrderLookup || (isMaintenanceResult && imageCount > 0 && missingItems.length > 0),
    mentionPhones: isOrderLookup ? ['0539893200'] : [],
    needsAlert: hasObservation,
    alertTitle: hasObservation ? `ملاحظة من ${chatName || senderName}` : '',
    alertReason: missingItems.join('، ') || 'تحتاج مراجعة',
    itemsSummary: (messageText || `${imageCount} صور مرفقة`).slice(0, 120),
    suggestedReply: isOrderLookup
      ? `@966539893200 هل له طلب؟ ${plateNumber ? `(اللوحة: ${plateNumber})` : ''}`.trim()
      : missingItems.length > 0
      ? `يرجى إرسال كافة الصور المطلوبة (الاستمارة، العداد، القطع) مع توضيح ما تم تغييره.`
      : `تم استلام الرسالة بنجاح.`
  };
}
