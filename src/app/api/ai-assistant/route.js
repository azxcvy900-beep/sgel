import { NextResponse } from 'next/server';

function normalize(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .trim();
}

function extractTirePattern(str) {
  if (!str) return null;
  const match = str.match(/(\b\d{3})[\s.\-/]?(\d{2})[\s.\-/]?(\d{2}\b)/);
  if (match) {
    return `${match[1]}/${match[2]}/${match[3]}`;
  }
  return null;
}

// Extract timestamp from product.createdAt or id like "p_1796150000000"
function getProductTimestamp(p) {
  if (p?.updatedAt && !isNaN(Number(p.updatedAt))) return Number(p.updatedAt);
  if (p?.createdAt && !isNaN(Number(p.createdAt))) return Number(p.createdAt);
  if (typeof p?.id === 'string' && p.id.startsWith('p_')) {
    const ts = Number(p.id.slice(2));
    if (!isNaN(ts) && ts > 1700000000000) return ts;
  }
  return null;
}

// Convert spoken Arabic numbers to digits (e.g. "واحد اثنين ثلاثة اربعة" -> "1234")
function parseSpokenPin(text) {
  if (!text) return '';
  const clean = text.trim();
  const directDigits = clean.match(/\b\d{4,8}\b/);
  if (directDigits) return directDigits[0];

  const wordMap = {
    'صفر': '0', 'واحد': '1', 'اثنين': '2', 'ثنين': '2', 'ثلاثة': '3', 'تلاتة': '3', 'ثلاثه': '3',
    'اربعة': '4', 'اربعه': '4', 'خمسة': '5', 'خمسه': '5', 'ستة': '6', 'سته': '6',
    'سبعة': '7', 'سبعه': '7', 'ثمانية': '8', 'ثمانيه': '8', 'تسعة': '9', 'تسعه': '9'
  };

  let result = '';
  const tokens = clean.split(/[\s,،\-]+/);
  for (const t of tokens) {
    const norm = normalize(t);
    if (wordMap[norm]) {
      result += wordMap[norm];
    } else if (/^\d+$/.test(t)) {
      result += t;
    }
  }
  return result;
}

// Format date in readable Arabic/Riyadh time for AI context
function formatRelativeDate(ts) {
  if (!ts) return 'غير مؤرخ (قديم/تجريبي)';
  const diffMs = Date.now() - ts;
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);
  const iso = new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  if (diffHours < 1) return `منذ دقائق (${iso})`;
  if (diffHours < 24) return `منذ ${diffHours} ساعة (${iso})`;
  return `منذ ${diffDays} يوم (${iso})`;
}

// ============================================================================
// REAL GEMINI AI CALLER
// ============================================================================
async function callGeminiAI({ message, context, history, apiKey }) {
  const products = context?.products || [];
  const companies = context?.companies || [];
  const nowStr = new Date().toISOString();

  const formattedProducts = products.slice(0, 200).map((p) => ({
    name: p.name,
    code: p.code || '',
    prices: p.prices || {},
    addedOrUpdated: formatRelativeDate(getProductTimestamp(p)),
    timestampMs: getProductTimestamp(p)
  }));

  const systemInstruction = `أنت "الموظف الذكي" لمركز إدارة وتسعير المنتجات والشركات.
الوقت الحالي (UTC): ${nowStr}

مهمتك:
تتصرف كموظف محترف وذكي جداً يحفظ كل المنتجات والشركات والأسعار في المركز، ويفهم كلام المستخدم بالعامية أو الفصحى، مع تذكر سياق المحادثة السابقة.

قواعد العمل الصارمة:
1. نطاق العمل فقط: أجب فقط عن أمور المركز (المنتجات، الأسعار، الشركات، التواريخ، المقارنات، النواقص، الإضافة، التعديل، الحذف). إذا خرج المستخدم عن العمل تماماً (طبخ، سياسة، نكت...) اعتذر باختصار ولطف.
2. الدقة المطلقة (قاعدة الأمان): إذا كان السعر null أو غير موجود أو 0 لشركة معينة، قل بوضوح: "السعر غير محدد لهذه الشركة - راجع الإدارة" ولا تخمن أو تعطي صفراً.
3. الذكاء في البحث والمقارنة والتاريخ:
   - افهم الأسماء المختصرة أو الملتصقة (مثل "225/70/17جدة" أو "2257017 جده" أو "حلول الطاقة" لـ "حلول خط الطاقة").
   - إذا تشابهت شركتان بنفس الاسم المختصر، توقف ونبه المستخدم ليحدد أيهما يقصد.
   - إذا سأل عن "المنتجات المضافة" أو "المضافة آخر يومين" أو "اليوم": افحص الحقل addedOrUpdated و timestampMs مقارنة بالوقت الحالي (${Date.now()}) وأعطه المنتجات المضافة فعلياً في تلك الفترة، وإذا لم توجد منتجات مؤرخة في تلك الفترة أخبره بوضوح واعرض له أحدث المنتجات المضافة إن وجدت.
   - إذا سأل "من أرخص شركة" أو "ما النواقص / غير محدد": حلل الأسعار وأجبه بدقة.
   - إذا ذكر منتجاً بدون شركة: اعرض أسعاره لكل الشركات. إذا ذكر شركة بدون منتج: اعرض منتجاتها المسعرة.
4. التعديل والإضافة والحذف (تتطلب كلمة مرور من المستخدم لاحقاً):
   - إذا طلب المستخدم إضافة منتج (مع شركة وسعر)، أو تعديل سعر، أو إضافة شركة، أو حذف منتج/شركة:
     لا تنفذ فوراً! أرجع "action" مع "requiresPin": true، واطلب منه كلمة المرور بعبارة واضحة مثل: "عُلِم! يرجى إعطائي كلمة المرور لتأكيد [تفاصيل العملية]."
   - إذا كان المنتج جديداً لشركة غير موجودة بعد في قائمة الشركات، اكتب اسم الشركة كما ذكره المستخدم وسيتم إضافتها تلقائياً مع المنتج عند التأكيد.
5. إغلاق المحادثة:
   - إذا طلب إغلاق المحادثة أو ودعك ("اقفل", "اغلق", "مع السلامة", "خلاص شكرا"): أرجع action: {"type": "CLOSE_ASSISTANT"}.

البيانات الحالية الحية من قاعدة البيانات:
- الشركات المسجلة (${companies.length}): ${JSON.stringify(companies)}
- المنتجات (${products.length}): ${JSON.stringify(formattedProducts)}

يجب أن يكون ردك بصيغة JSON فقط بدون أي نص خارج JSON، بالشكل التالي:
{
  "replyText": "ردك الواضح والموجز بالعربية",
  "action": null أو {
    "type": "ADD_PRODUCT" | "UPDATE_PRICE" | "ADD_COMPANY" | "DELETE_PRODUCT" | "DELETE_COMPANY" | "SEARCH_PRICE" | "CLOSE_ASSISTANT",
    "productName": "اسم المنتج إن وجد",
    "productCode": "الكود إن وجد",
    "company": "اسم الشركة المطابق من القائمة أو الاسم الجديد",
    "price": 0,
    "requiresPin": true أو false
  }
}`;

  const contents = [];
  if (Array.isArray(history) && history.length > 0) {
    for (const h of history.slice(-10)) {
      if (!h?.text) continue;
      contents.push({
        role: h.sender === 'user' ? 'user' : 'model',
        parts: [{ text: h.text }]
      });
    }
  }
  contents.push({
    role: 'user',
    parts: [{ text: message }]
  });

  const candidateModels = ['gemini-3.8-flash', 'gemini-3.8-pro', 'gemini-3.0-flash', 'gemini-2.0-flash'];
  let lastError = null;

  for (const model of candidateModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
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
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && typeof parsed.replyText === 'string') {
            return { ...parsed, source: model };
          }
        } catch {
          if (rawText) {
            return { replyText: rawText, action: null, source: model };
          }
        }
      } else {
        const errText = await res.text();
        lastError = `[${model}] ${res.status}: ${errText}`;
        if (res.status === 429) {
          // Daily quota exhausted on this key; no point hammering remaining models on same quota
          break;
        }
      }
    } catch (e) {
      lastError = e.message;
    }
  }

  console.warn('Gemini unavailable, falling back to local engine:', lastError);
  return null;
}

// ============================================================================
// SMART LOCAL ENGINE (Fallback when Gemini key missing or quota exceeded)
// ============================================================================
function matchCompanies(query, companies) {
  const normQ = normalize(query).replace(/شركة\s+/g, '');
  return companies.filter((c) => {
    const normC = normalize(c).replace(/شركة\s+/g, '');
    if (!normC) return false;
    if (normQ.includes(normC) || (normQ.length >= 3 && normC.includes(normQ))) return true;
    const cWords = normC.split(/\s+/).filter((w) => w.length > 1);
    const hits = cWords.filter((cw) => normQ.includes(cw)).length;
    return cWords.length > 0 && hits >= Math.min(cWords.length, 2);
  });
}

function matchProduct(query, products) {
  const normQ = normalize(query);
  const tirePattern = extractTirePattern(query);

  return products.find((p) => {
    const pNorm = normalize(p.name);
    const pCode = normalize(p.code || '');
    if (tirePattern && (pNorm.includes(tirePattern) || pCode.includes(tirePattern))) return true;
    if (normQ.includes(pNorm) || (pCode && normQ.includes(pCode))) return true;
    const qTokens = normQ.split(/[\s,،]+/).filter((t) => t.length > 2);
    return qTokens.some((t) => pNorm.includes(t));
  });
}

function processSmartFallback(message, context, history = []) {
  const products = context?.products || [];
  const companies = context?.companies || [];
  const rawMsg = (message || '').trim();
  const normMsg = normalize(rawMsg);

  // 1. VOICE COMMAND: Close / Exit Conversation
  const closeCommands = ['اغلق', 'اقفل', 'قفل', 'انهاء', 'مع السلامه', 'خروج', 'سكر'];
  if (closeCommands.some((w) => normMsg.includes(w))) {
    return {
      replyText: 'مع السلامة، أنا دائماً في خدمتك.',
      action: { type: 'CLOSE_ASSISTANT' }
    };
  }

  // 2. RECENTLY ADDED / TIME-FILTERED PRODUCTS ("المنتجات المضافة", "اخر يومين", "اليوم", "امس")
  const asksAboutAdded =
    normMsg.includes('مضاف') ||
    normMsg.includes('اضيف') ||
    normMsg.includes('جديد') ||
    normMsg.includes('اخر يوم') ||
    normMsg.includes('اليوم') ||
    normMsg.includes('امس') ||
    normMsg.includes('حديث');

  if (asksAboutAdded && (normMsg.includes('منتج') || normMsg.includes('كفر') || normMsg.includes('قطع') || normMsg.includes('مضاف'))) {
    const now = Date.now();
    let daysLimit = null;
    if (normMsg.includes('يومين')) daysLimit = 2;
    else if (normMsg.includes('اليوم')) daysLimit = 1;
    else if (normMsg.includes('اسبوع')) daysLimit = 7;
    else {
      const dayMatch = normMsg.match(/(\d+)\s*(?:يوم|ايام)/);
      if (dayMatch) daysLimit = Number(dayMatch[1]);
    }

    const datedProducts = products
      .map((p) => ({ ...p, _ts: getProductTimestamp(p) }))
      .filter((p) => p._ts !== null)
      .sort((a, b) => b._ts - a._ts);

    const filtered = daysLimit
      ? datedProducts.filter((p) => now - p._ts <= daysLimit * 24 * 60 * 60 * 1000)
      : datedProducts;

    if (filtered.length > 0) {
      const list = filtered.slice(0, 10).map((p) => {
        const pricedCount = Object.values(p.prices || {}).filter((v) => v !== null && v !== undefined && v !== '' && v !== 0).length;
        return `• ${p.name} (${formatRelativeDate(p._ts)}) — مسعر لـ ${pricedCount} شركة`;
      });
      return {
        replyText: `${daysLimit ? `المنتجات المضافة خلال آخر ${daysLimit} يوم` : 'المنتجات المضافة حديثاً'} (${filtered.length}):\n${list.join('\n')}`,
        action: null
      };
    }

    // No timestamped products found in that range -> show helpful summary
    if (products.length > 0) {
      const sample = products.slice(0, 8).map((p) => `• ${p.name} (${p.code || 'بدون كود'})`).join('\n');
      return {
        replyText: daysLimit
          ? `لا توجد منتجات مؤرخة أضيفت خلال آخر ${daysLimit} يوم. المنتجات الموجودة حالياً في النظام (${products.length}) منها:\n${sample}`
          : `المنتجات المسجلة حالياً (${products.length}):\n${sample}`,
        action: null
      };
    }
    return { replyText: 'لا توجد أي منتجات مسجلة في النظام حالياً.', action: null };
  }

  // 3. INQUIRY: List all companies
  if (
    normMsg.includes('شرك') &&
    (normMsg.includes('مسجل') || normMsg.includes('ما هي') || normMsg.includes('ماهي') || normMsg.includes('قائم') || normMsg.includes('عندي') || normMsg.includes('لدي') || normMsg.includes('اعطني') || normMsg.includes('كل') || normMsg.includes('جميع') || normMsg.includes('كم'))
  ) {
    if (companies.length === 0) {
      return { replyText: 'لا توجد أي شركات مسجلة في النظام حالياً.', action: null };
    }
    const cList = companies.map((c, i) => `${i + 1}. ${c}`).join('\n');
    return {
      replyText: `الشركات المسجلة في المركز (${companies.length} شركات):\n${cList}`,
      action: null
    };
  }

  // 4. INQUIRY: List all products
  if (
    normMsg.includes('منتج') &&
    (normMsg.includes('مسجل') || normMsg.includes('ما هي') || normMsg.includes('ماهي') || normMsg.includes('قائم') || normMsg.includes('عندي') || normMsg.includes('لدي') || normMsg.includes('اعطني') || normMsg.includes('كل') || normMsg.includes('جميع') || normMsg.includes('كم'))
  ) {
    if (products.length === 0) {
      return { replyText: 'لا توجد أي منتجات مسجلة في النظام حالياً.', action: null };
    }
    const pSample = products.slice(0, 10).map((p) => `• ${p.name} (${p.code || ''})`).join('\n');
    return {
      replyText: `لديك ${products.length} منتج مسجل في النظام:\n${pSample}${products.length > 10 ? `\n...و ${products.length - 10} منتجات أخرى.` : ''}`,
      action: null
    };
  }

  // 5. Filter strictly out-of-scope chit chat
  const strictlyNonBusiness = ['نكتة', 'نكت', 'قصة', 'طبخ', 'اكل', 'سياسة', 'دين', 'كورة', 'شخبارك'];
  if (strictlyNonBusiness.some((w) => normMsg.includes(w))) {
    return {
      replyText: 'عذراً، أنا مخصص فقط لإدارة وتسعير منتجات وشركات المركز.',
      action: null
    };
  }

  // 6. Intelligent Compound Action: ADD / UPDATE PRODUCT & PRICE
  const isAddOrUpdate = normMsg.includes('اضف') || normMsg.includes('سجل') || normMsg.includes('عدل') || normMsg.includes('غير') || normMsg.includes('حط') || normMsg.includes('خلي');

  if (isAddOrUpdate) {
    const priceMatch = rawMsg.match(/\b\d+(?:\.\d+)?\b/);
    const price = priceMatch ? Number(priceMatch[0]) : null;

    let companyName = null;
    const matchedExisting = matchCompanies(rawMsg, companies);
    if (matchedExisting.length === 1) {
      companyName = matchedExisting[0];
    } else {
      const compRegex = /(?:شركة|شركه|لشركة|لشركه)\s+([\u0621-\u064A\w\s]+?)(?=\s+\d|\s+سعر|\s+بـ|\s+بسعر|\s+قبل|$)/i;
      const compMatch = rawMsg.match(compRegex);
      if (compMatch && compMatch[1]) companyName = compMatch[1].trim();
    }

    const tirePattern = extractTirePattern(rawMsg);
    let prodName = rawMsg
      .replace(/اضف|أضف|سجل|عدل|غير|حط|خلي|المنتج|منتج|و\s*الشركة|و\s*الشركه/gi, '')
      .replace(new RegExp(`(?:ل?شركة|ل?شركه)\\s+${companyName || ''}`, 'gi'), '')
      .replace(companyName ? new RegExp(companyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : '', '')
      .replace(/\b\d+(?:\.\d+)?\b/g, '')
      .replace(/قبل الضريبة|شامل الضريبة|ريال|بسعر|بـ|سعر/gi, '')
      .trim();

    prodName = prodName.replace(/^[\s,،\-]+|[\s,،\-]+$/g, '');
    if (tirePattern && !prodName.includes(tirePattern)) {
      prodName = `${prodName} ${tirePattern}`.trim();
    }

    if (prodName && (companyName || price !== null)) {
      const finalComp = companyName || companies[0] || 'الشركة العامة';
      const finalPrice = price || 0;
      const existingProd = matchProduct(prodName, products);
      const actionType = existingProd && (normMsg.includes('عدل') || normMsg.includes('غير') || normMsg.includes('خلي'))
        ? 'UPDATE_PRICE'
        : 'ADD_PRODUCT';

      return {
        replyText: `عُلِم! يرجى إعطائي كلمة المرور لتأكيد ${actionType === 'UPDATE_PRICE' ? 'تحديث سعر' : 'إضافة'} "${existingProd ? existingProd.name : prodName}" لـ "${finalComp}" بسعر ${finalPrice} ريال.`,
        action: {
          type: actionType,
          productName: existingProd ? existingProd.name : prodName,
          company: finalComp,
          price: finalPrice,
          requiresPin: true
        }
      };
    }

    if (normMsg.includes('شرك') && !prodName) {
      const cMatch = rawMsg.replace(/اضف|أضف|سجل|شركه|شركة|جديده|جديدة/gi, '').trim();
      if (cMatch) {
        return {
          replyText: `عُلِم! يرجى إعطائي كلمة المرور لتأكيد إضافة شركة "${cMatch}".`,
          action: { type: 'ADD_COMPANY', company: cMatch, requiresPin: true }
        };
      }
    }
  }

  // 7. SMART QUERY LOGIC (Including follow-up context from previous message!)
  const matchedCompanies = matchCompanies(rawMsg, companies);
  if (matchedCompanies.length > 1) {
    return {
      replyText: `⚠️ تنبيه: الاسم ينطبق على أكثر من شركة: (${matchedCompanies.join(' - ')}). يرجى التحديد لتجنب الخطأ.`,
      action: null
    };
  }
  const matchedCompany = matchedCompanies[0];
  let matchedProduct = matchProduct(rawMsg, products);

  // Follow-up context: if user only mentioned a company ("ولشركة الرياض كم؟"), look at last user/AI message for the product
  if (matchedCompany && !matchedProduct && Array.isArray(history) && history.length > 0) {
    for (let i = history.length - 1; i >= Math.max(0, history.length - 4); i--) {
      const prevProd = matchProduct(history[i]?.text || '', products);
      if (prevProd) {
        matchedProduct = prevProd;
        break;
      }
    }
  }

  // Cheapest / Most expensive company for a product
  if (matchedProduct && (normMsg.includes('ارخص') || normMsg.includes('اقل') || normMsg.includes('اغلى') || normMsg.includes('اعلى'))) {
    const priced = companies
      .map((c) => ({ c, p: Number(matchedProduct.prices?.[c]) }))
      .filter((x) => !isNaN(x.p) && x.p > 0)
      .sort((a, b) => a.p - b.p);

    if (priced.length === 0) {
      return { replyText: `لا توجد أسعار محددة لمنتج ${matchedProduct.name} لدى أي شركة حتى الآن.`, action: null };
    }
    const target = normMsg.includes('اغلى') || normMsg.includes('اعلى') ? priced[priced.length - 1] : priced[0];
    return {
      replyText: `${normMsg.includes('اغلى') || normMsg.includes('اعلى') ? 'أغلى' : 'أرخص'} سعر لـ ${matchedProduct.name} هو لدى "${target.c}" بسعر ${target.p} ريال.`,
      action: null
    };
  }

  // Missing prices query
  if (normMsg.includes('ناقص') || normMsg.includes('بدون سعر') || normMsg.includes('غير محدد')) {
    if (matchedCompany) {
      const missing = products.filter((p) => {
        const v = p.prices?.[matchedCompany];
        return v === null || v === undefined || v === '' || v === 0;
      });
      return {
        replyText: missing.length === 0
          ? `جميع المنتجات مسعرة لدى "${matchedCompany}".`
          : `يوجد ${missing.length} منتج غير محدد السعر لدى "${matchedCompany}"، منها:\n${missing.slice(0, 8).map((p) => `• ${p.name}`).join('\n')}`,
        action: null
      };
    }
  }

  // Product AND Company
  if (matchedProduct && matchedCompany) {
    const price = matchedProduct.prices?.[matchedCompany];
    if (price !== null && price !== undefined && price !== '' && price !== 0) {
      return {
        replyText: `سعر ${matchedProduct.name} لدى "${matchedCompany}" هو ${price} ريال.`,
        action: { type: 'SEARCH_PRICE', productName: matchedProduct.name, company: matchedCompany, price }
      };
    }
    return {
      replyText: `⚠️ السعر غير محدد لـ ${matchedProduct.name} لدى "${matchedCompany}"، يرجى مراجعة الإدارة.`,
      action: null
    };
  }

  // Product Only -> Show all companies
  if (matchedProduct && !matchedCompany) {
    const list = companies.map((c) => {
      const p = matchedProduct.prices?.[c];
      return p ? `• ${c}: ${p} ريال` : `• ${c}: (غير محدد)`;
    });
    return {
      replyText: `أسعار ${matchedProduct.name} لجميع الشركات:\n${list.join('\n')}`,
      action: null
    };
  }

  // Company Only -> Show company's products
  if (matchedCompany && !matchedProduct) {
    const list = products
      .filter((p) => p.prices?.[matchedCompany])
      .map((p) => `• ${p.name}: ${p.prices[matchedCompany]} ريال`);

    if (list.length === 0) {
      return {
        replyText: `لا توجد أسعار مسجلة لشركة "${matchedCompany}" حتى الآن.`,
        action: null
      };
    }
    return {
      replyText: `منتجات وأسعار "${matchedCompany}" (${list.length} منتج):\n${list.slice(0, 10).join('\n')}`,
      action: null
    };
  }

  return {
    replyText: 'تفضل بسؤالك: يمكنك الاستفسار عن أسعار أي منتج، أو المنتجات المضافة مؤخراً، أو الشركات، أو طلب إضافة وتعديل.',
    action: null
  };
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { message, context, pinProvided, history, apiKey: clientApiKey } = body;

    const adminPin = context?.adminPin || '1234';
    const pendingActionFromClient = context?.pendingAction || null;
    const rawMsg = (message || '').trim();

    // 1. Deterministic PIN check when awaiting confirmation (never delegate PIN security to LLM)
    if (pendingActionFromClient) {
      const extractedPin = parseSpokenPin(rawMsg);
      const normMsg = normalize(rawMsg);
      // Allow user to cancel pending action
      if (normMsg.includes('الغ') || normMsg.includes('تراجع') || normMsg.includes('لا خلاص')) {
        return NextResponse.json({
          replyText: 'تم إلغاء العملية المطلوبة. تفضل كيف أساعدك؟',
          action: { type: 'CANCEL_PENDING' }
        });
      }
      if (extractedPin || pinProvided) {
        const finalPin = extractedPin || pinProvided;
        if (finalPin === adminPin) {
          return NextResponse.json({
            replyText: 'عُلِم! تم تأكيد كلمة المرور وجاري الحفظ في قاعدة البيانات السحابية.',
            action: {
              ...pendingActionFromClient,
              executeNow: true,
              pinSuccess: true
            }
          });
        }
        return NextResponse.json({
          replyText: 'عذراً، كلمة المرور غير صحيحة. لم يتم الحفظ في قاعدة البيانات.',
          action: {
            pinSuccess: false,
            errorMsg: 'رمز التأكيد غير صحيح'
          }
        });
      }
    }

    // 2. Try Real Gemini AI first for genuine natural language understanding
    const apiKey = (clientApiKey || process.env.GEMINI_API_KEY || process.env.NEXT_PUBLIC_GEMINI_API_KEY || '').trim();
    if (apiKey) {
      const aiResult = await callGeminiAI({ message: rawMsg, context, history, apiKey });
      if (aiResult) {
        return NextResponse.json(aiResult);
      }
    }

    // 3. Seamless Smart Fallback if Gemini is unconfigured or daily quota is exceeded
    return NextResponse.json(processSmartFallback(rawMsg, context, history));
  } catch (error) {
    return NextResponse.json({
      replyText: `حدث خطأ في النظام: ${error.message}`,
      error: error.message
    }, { status: 500 });
  }
}
