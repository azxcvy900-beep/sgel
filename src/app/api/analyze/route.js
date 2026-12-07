import { NextResponse } from 'next/server';
import { readAppConfig } from '../../../lib/appConfig';
import { analyzeMessageWithGemini } from '../../../lib/geminiAnalyzer';
import {
  pushOrderToFirebase,
  pushAlertToFirebase,
  pushMessageToFirebase,
  pushVehicleRecordToFirebase,
  pushPrivateChatMessageToFirebase,
  getRulesContextFromFirebase,
  getRecentVehicleRecordsFromFirebase,
  getBranchesFromFirebase,
  lookupPriorVehicleRequestSummary
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const {
      messageText = '',
      images = [],
      senderName = 'مرسل',
      phone = '',
      chatName = '',
      isGroup = false,
      chatJid = '',
      saveToFirebase = true,
      branches: clientBranches,
      apiKey: clientApiKey
    } = body;

    const cleanText = String(messageText || '').trim();
    const imageList = Array.isArray(images) ? images.slice(0, 6) : [];

    if (!cleanText && imageList.length === 0) {
      return NextResponse.json(
        { error: 'يلزم إرسال نص الرسالة أو صورة واحدة على الأقل' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const cfg = readAppConfig();
    const fbBranches = await getBranchesFromFirebase();
    const branches =
      Array.isArray(clientBranches) && clientBranches.length > 0
        ? clientBranches
        : fbBranches || cfg.branches;
    const apiKey = (clientApiKey || cfg.geminiApiKey || '').trim();

    const [rulesContext, vehicleHistory] = await Promise.all([
      getRulesContextFromFirebase(),
      getRecentVehicleRecordsFromFirebase(25)
    ]);

    const analysis = await analyzeMessageWithGemini({
      messageText: cleanText,
      images: imageList,
      senderName,
      phone,
      chatName: chatName || senderName,
      isGroup: Boolean(isGroup),
      branches,
      rulesContext,
      vehicleHistory,
      apiKey
    });

    const now = Date.now();
    const msgId = `msg_${now}_${Math.random().toString(36).slice(2, 5)}`;
    const resolvedJid = chatJid || (phone ? `${phone.replace(/[^\d]/g, '')}@s.whatsapp.net` : 'manual@local');

    // 2-Step 65-day lookup for prior vehicle requests (VIN / plate)
    if (analysis.isOrderLookup && (analysis.plateNumber || analysis.vinNumber || cleanText)) {
      const priorLookup = await lookupPriorVehicleRequestSummary({
        plateNumber: analysis.plateNumber,
        vinNumber: analysis.vinNumber,
        queryText: cleanText,
        excludeMsgIds: [msgId],
        maxAgeDays: 65
      });
      if (priorLookup.found && priorLookup.bestMatch) {
        const bm = priorLookup.bestMatch;
        analysis.matchedPriorRequest = priorLookup.summaryText;
        analysis.suggestedReply = `✅ يوجد طلب ساري لهذه المركبة بتاريخ ${bm.dateStr} (منذ ${bm.daysAgo} يوم):\n${bm.text}`;
        analysis.hasObservationOrAnomaly = true;
        analysis.observationSeverity = 'info';
        analysis.alertTitle = `طلب ساري موجود (${analysis.plateNumber || analysis.vinNumber || chatName})`;
        analysis.observationMessage = `تم العثور على طلب سابق للمركبة خلال آخر 65 يوماً:\n${priorLookup.summaryText}`;
      }
    }

    let savedOrder = null;
    let savedAlert = null;
    let savedVehicle = null;
    let savedPrivateNotice = null;

    if (saveToFirebase) {
      await pushMessageToFirebase({
        id: msgId,
        chatJid: resolvedJid,
        chatName: chatName || senderName,
        isGroup: Boolean(isGroup),
        senderName,
        phone,
        text: cleanText || `[${imageList.length} صور مرفقة]`,
        photoCount: imageList.length,
        timestamp: now,
        fromMe: false,
        analysis
      });

      if (
        !analysis.isWorkOrderEmail &&
        !analysis.isOrderLookup &&
        (analysis.isVehicleMaintenance || imageList.length > 0)
      ) {
        savedVehicle = {
          id: `veh_${now}_${Math.random().toString(36).slice(2, 5)}`,
          messageId: msgId,
          chatJid: resolvedJid,
          chatName: chatName || senderName,
          branchName: analysis.branchName || chatName || 'غير محدد',
          senderName,
          plateNumber: analysis.plateNumber || '',
          vinNumber: analysis.vinNumber || '',
          carModel: analysis.carModel || '',
          odometerKm: analysis.odometerKm ?? null,
          partsChanged: analysis.partsChanged || [],
          photosDetected: analysis.photosDetected || { istimara: false, odometer: false, parts: false },
          photoCount: imageList.length,
          missingItems: analysis.missingItems || [],
          hasObservationOrAnomaly: Boolean(analysis.hasObservationOrAnomaly),
          observationSeverity: analysis.observationSeverity || 'info',
          observationMessage: analysis.observationMessage || '',
          rawMessage: cleanText,
          engine: analysis.engine || '',
          createdAt: now
        };
        await pushVehicleRecordToFirebase(savedVehicle);
      }

      if (analysis.isOrder && !analysis.isOrderLookup) {
        const ordersToSave =
          Array.isArray(analysis.extractedOrders) && analysis.extractedOrders.length > 0
            ? analysis.extractedOrders
            : [
                {
                  plateNumber: analysis.plateNumber || '',
                  vinNumber: analysis.vinNumber || '',
                  carModel: analysis.carModel || '',
                  itemsSummary: analysis.itemsSummary || cleanText || 'معاملة صيانة سيارة'
                }
              ];

        for (let oi = 0; oi < ordersToSave.length; oi++) {
          const eo = ordersToSave[oi];
          const ordItem = {
            id: `ord_${now + oi}_${Math.random().toString(36).slice(2, 5)}`,
            messageId: msgId,
            chatJid: resolvedJid,
            customerName: chatName ? `${chatName} (${senderName})` : senderName,
            phone,
            plateNumber: eo.plateNumber || '',
            vinNumber: eo.vinNumber || '',
            carModel: eo.carModel || '',
            itemsSummary: eo.itemsSummary || cleanText || 'معاملة صيانة سيارة',
            rawMessage: cleanText,
            branchName: analysis.branchName || chatName || 'غير محدد',
            urgency: analysis.urgency || 'متوسط',
            status: analysis.hasObservationOrAnomaly ? 'يحتاج تدخل' : 'جديد',
            suggestedReply: analysis.suggestedReply || '',
            replied: false,
            createdAt: now + oi
          };
          await pushOrderToFirebase(ordItem);
          if (oi === 0) savedOrder = ordItem;
        }
      }

      if (analysis.needsAlert) {
        savedAlert = {
          id: `alt_${now}_${Math.random().toString(36).slice(2, 5)}`,
          messageId: msgId,
          chatJid: resolvedJid,
          senderName: chatName ? `${chatName} — ${senderName}` : senderName,
          phone,
          title: analysis.alertTitle || `ملاحظة: ${chatName || senderName}`,
          reason: analysis.observationMessage || analysis.alertReason || analysis.intent,
          branchName: analysis.branchName || chatName || 'غير محدد',
          urgency: analysis.urgency || 'متوسط',
          suggestedReply: analysis.suggestedReply || '',
          resolved: false,
          createdAt: now
        };
        await pushAlertToFirebase(savedAlert);
      }

      // Post proactive alert or incoming message summary straight into Private Chat with Gemini!
      const isAlertNotice = Boolean(analysis.hasObservationOrAnomaly && analysis.observationMessage);
      savedPrivateNotice = {
        id: `pchat_${now}_${Math.random().toString(36).slice(2, 5)}`,
        role: 'assistant',
        type: isAlertNotice ? 'alert' : 'incoming',
        severity: isAlertNotice ? (analysis.observationSeverity || 'warning') : 'info',
        chatJid: resolvedJid,
        title: isAlertNotice
          ? (analysis.alertTitle || `تنبيه تلقائي (${analysis.branchName || chatName || 'واتساب'})`)
          : `📩 رسالة جديدة من ${chatName || senderName}`,
        text: isAlertNotice
          ? analysis.observationMessage
          : `النص: "${cleanText || `[${imageList.length} صور]`}"\nالتصنيف: ${analysis.intent} (${analysis.branchName || 'غير محدد'})${analysis.suggestedReply ? `\nالرد المقترح: ${analysis.suggestedReply}` : ''}`,
        branchName: analysis.branchName || chatName || '',
        plateNumber: analysis.plateNumber || '',
        carModel: analysis.carModel || '',
        odometerKm: analysis.odometerKm ?? null,
        missingItems: analysis.missingItems || [],
        suggestedReply: analysis.suggestedReply || '',
        resolved: false,
        createdAt: now
      };
      await pushPrivateChatMessageToFirebase(savedPrivateNotice);
    }

    return NextResponse.json(
      {
        ok: true,
        analysis,
        savedOrder,
        savedAlert,
        savedVehicle,
        savedPrivateNotice
      },
      { headers: CORS_HEADERS }
    );
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: CORS_HEADERS });
  }
}
