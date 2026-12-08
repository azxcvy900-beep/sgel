import http from 'http';
import fs from 'fs';
import path from 'path';
import next from 'next';
import pino from 'pino';
import QRCode from 'qrcode';
import * as baileysPkg from '@whiskeysockets/baileys';
import { readAppConfig } from './src/lib/appConfig.js';
import { analyzeMessageWithGemini } from './src/lib/geminiAnalyzer.js';
import {
  pushOrderToFirebase,
  pushAlertToFirebase,
  pushMessageToFirebase,
  pushVehicleRecordToFirebase,
  pushPrivateChatMessageToFirebase,
  getRulesContextFromFirebase,
  getRecentVehicleRecordsFromFirebase,
  getBranchesFromFirebase,
  lookupPriorVehicleRequestSummary,
  pruneOldRecordsFromFirebase
} from './src/lib/firebaseServer.js';

const makeWASocket = baileysPkg.makeWASocket || baileysPkg.default;
const useMultiFileAuthState = baileysPkg.useMultiFileAuthState || baileysPkg.default?.useMultiFileAuthState;
const DisconnectReason = baileysPkg.DisconnectReason || baileysPkg.default?.DisconnectReason;
const fetchLatestBaileysVersion = baileysPkg.fetchLatestBaileysVersion || baileysPkg.default?.fetchLatestBaileysVersion;
const fetchLatestWaWebVersion = baileysPkg.fetchLatestWaWebVersion || baileysPkg.default?.fetchLatestWaWebVersion;
const downloadMediaMessage = baileysPkg.downloadMediaMessage || baileysPkg.default?.downloadMediaMessage;

const dev = process.env.NODE_ENV !== 'production';
const port = parseInt(process.env.PORT || '3000', 10);
const AUTH_DIR = path.join(process.cwd(), '.wa-auth');

function extractTextFromMessage(msg) {
  const m = msg?.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    ''
  ).trim();
}

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.length === 10 && digits.startsWith('05')) return `966${digits.slice(1)}`;
  if (digits.length === 9 && digits.startsWith('5')) return `966${digits}`;
  return digits;
}

function isShortAckOnly(text) {
  const clean = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[!?.،,\s]+/g, ' ')
    .trim();
  if (!clean) return false;
  const ackSet = new Set([
    'ابشر',
    'حاضر',
    'تم',
    'تمام',
    'اوك',
    'اوكي',
    'ok',
    'okay',
    'طيب',
    'ماشي',
    'زين',
    'ان شاء الله',
    'باذن الله',
    'شكرا',
    'شكراً',
    'يعطيك العافيه',
    'يعطيك العافية',
    'تسلم',
    '👍',
    '👌',
    '✅'
  ]);
  return ackSet.has(clean);
}

function prepareWhatsAppMentions(text, explicitPhones = [], groupParticipants = []) {
  let finalText = String(text || '');
  const mentionMap = new Map(); // normalizedDigits -> resolvedJid

  const resolveJidForDigits = (normDigits) => {
    if (!normDigits) return null;
    if (Array.isArray(groupParticipants) && groupParticipants.length > 0) {
      const matched = groupParticipants.find((p) => {
        const pidDigits = normalizePhoneDigits(String(p?.id || '').split('@')[0].split(':')[0]);
        const pPhoneDigits = normalizePhoneDigits(String(p?.phoneNumber || '').split('@')[0].split(':')[0]);
        return pidDigits === normDigits || pPhoneDigits === normDigits;
      });
      if (matched?.id) return matched.id;
    }
    return `${normDigits}@s.whatsapp.net`;
  };

  // Normalize any @05... or @+966... inside text to @966... and register mention
  finalText = finalText.replace(/@(\+?[\d]{9,15})/g, (_full, numPart) => {
    const norm = normalizePhoneDigits(numPart);
    if (!norm) return _full;
    mentionMap.set(norm, resolveJidForDigits(norm));
    return `@${norm}`;
  });

  // Also include explicitPhones from Gemini / rules
  for (const p of Array.isArray(explicitPhones) ? explicitPhones : []) {
    const norm = normalizePhoneDigits(p);
    if (!norm) continue;
    mentionMap.set(norm, resolveJidForDigits(norm));
    if (!finalText.includes(`@${norm}`)) {
      finalText = `@${norm} ${finalText}`.trim();
    }
  }

  return {
    finalText,
    mentions: Array.from(mentionMap.values()).filter(Boolean)
  };
}

function createWhatsAppManager() {
  const manager = {
    status: 'disconnected', // 'disconnected' | 'connecting' | 'qr' | 'connected'
    qrDataUrl: null,
    lastError: null,
    phoneInfo: null,
    sock: null,
    manualDisconnect: false,
    startedAt: Date.now(),
    messages: [],
    logs: [],
    groupNames: new Map(),
    groupParticipants: new Map(),
    rawMsgsById: new Map(),
    typingUntil: new Map(),
    pendingBatches: new Map(),
    incompleteCases: new Map(),
    botSentIds: new Set(),
    analysisQueue: Promise.resolve(),

    addLog(text) {
      const entry = { time: new Date().toLocaleTimeString('ar-SA'), text };
      this.logs = [entry, ...this.logs].slice(0, 30);
    },

    getPublicState() {
      return {
        status: this.status,
        qrDataUrl: this.qrDataUrl,
        lastError: this.lastError,
        phoneInfo: this.phoneInfo,
        messages: this.messages,
        logs: this.logs
      };
    },

    async connect() {
      if (this.status === 'connecting' || this.status === 'connected') {
        return this.getPublicState();
      }

      this.manualDisconnect = false;
      this.lastError = null;
      this.status = 'connecting';
      this.qrDataUrl = null;
      this.addLog('جارٍ بدء الاتصال بخادم واتساب ويب...');

      try {
        if (!fs.existsSync(AUTH_DIR)) {
          fs.mkdirSync(AUTH_DIR, { recursive: true });
        }

        const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
        let version;
        try {
          if (typeof fetchLatestWaWebVersion === 'function') {
            const wRes = await fetchLatestWaWebVersion();
            if (wRes?.version && wRes?.isLatest) version = wRes.version;
          }
          if (!version && typeof fetchLatestBaileysVersion === 'function') {
            const vRes = await fetchLatestBaileysVersion();
            version = vRes?.version;
          }
        } catch {
          version = undefined;
        }

        const sock = makeWASocket({
          ...(version ? { version } : {}),
          auth: state,
          logger: pino({ level: 'silent' }),
          browser: ['Ubuntu', 'Chrome', '22.04'],
          syncFullHistory: true
        });

        this.sock = sock;

        sock.ev.on('creds.update', saveCreds);

        // Index synced historical WhatsApp messages (up to last 65 days) for VIN/plate lookup
        sock.ev.on('messaging-history.set', async ({ messages: histMsgs = [], chats: histChats = [] }) => {
          for (const ch of histChats) {
            if (ch?.id && ch?.name && ch.id.endsWith('@g.us')) {
              this.groupNames.set(ch.id, ch.name);
            }
          }
          const cutoffMs = Date.now() - 65 * 24 * 60 * 60 * 1000;
          const usable = histMsgs
            .map((hm) => {
              const chatJid = hm.key?.remoteJid || '';
              const text = extractTextFromMessage(hm);
              const ts = hm.messageTimestamp ? Number(hm.messageTimestamp) * 1000 : 0;
              if (!chatJid || !text || !ts || ts < cutoffMs) return null;
              if (chatJid === 'status@broadcast' || chatJid.endsWith('@newsletter')) return null;
              const msgId = (hm.key?.id || `hist_${ts}_${Math.random().toString(36).slice(2, 5)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
              const senderJid = hm.key?.participant || chatJid;
              const phone = senderJid.split('@')[0];
              return {
                id: msgId,
                chatJid,
                chatName: this.groupNames.get(chatJid) || hm.pushName || phone,
                senderName: hm.pushName || phone,
                phone,
                text,
                photoCount: 0,
                timestamp: ts,
                fromMe: Boolean(hm.key?.fromMe),
                isGroup: chatJid.endsWith('@g.us'),
                analysis: null
              };
            })
            .filter(Boolean)
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 250);

          if (usable.length > 0) {
            const existingIds = new Set(this.messages.map((m) => m.id));
            const newOnes = usable.filter((u) => !existingIds.has(u.id));
            this.messages = [...this.messages, ...newOnes]
              .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
              .slice(0, 500);

            this.addLog(`تمت فهرسة ${newOnes.length} رسالة سابقة من أرشيف واتساب للبحث`);
            for (const item of newOnes.slice(0, 120)) {
              await pushMessageToFirebase(item);
            }
          }
        });

        sock.ev.on('presence.update', ({ id: pChatJid, presences }) => {
          if (!pChatJid || !presences) return;
          for (const [participantJid, info] of Object.entries(presences)) {
            if (info?.lastKnownPresence === 'composing') {
              const pDigits = participantJid.split('@')[0].split(':')[0];
              this.typingUntil.set(`${pChatJid}::${pDigits}`, Date.now() + 18000);
            }
          }
        });

        sock.ev.on('connection.update', async (update) => {
          const { connection, lastDisconnect, qr } = update;

          if (qr) {
            try {
              this.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
              this.status = 'qr';
              this.addLog('تم توليد رمز QR — يرجى مسحه من تطبيق واتساب في جوالك');
            } catch (err) {
              this.lastError = 'فشل رسم رمز QR: ' + err.message;
            }
          }

          if (connection === 'open') {
            this.status = 'connected';
            this.qrDataUrl = null;
            this.lastError = null;
            const rawId = sock.user?.id || '';
            const phoneNum = rawId.split(':')[0].split('@')[0];
            this.phoneInfo = {
              name: sock.user?.name || 'حسابي',
              number: phoneNum
            };
            this.addLog(`تم الربط بنجاح مع الرقم: +${phoneNum}`);
          }

          if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const isLoggedOut = statusCode === DisconnectReason?.loggedOut;

            this.sock = null;
            this.qrDataUrl = null;

            if (isLoggedOut || this.manualDisconnect) {
              this.status = 'disconnected';
              this.phoneInfo = null;
              if (isLoggedOut && fs.existsSync(AUTH_DIR)) {
                fs.rmSync(AUTH_DIR, { recursive: true, force: true });
              }
              this.addLog(isLoggedOut ? 'تم تسجيل الخروج من واتساب' : 'تم قطع الاتصال يدوياً');
            } else {
              this.status = 'connecting';
              this.addLog('انقطع الاتصال مؤقتاً — جارٍ إعادة المحاولة...');
              setTimeout(() => {
                if (!this.manualDisconnect) {
                  this.status = 'disconnected';
                  this.connect();
                }
              }, 3500);
            }
          }
        });

        sock.ev.on('messages.upsert', async ({ messages: incoming, type }) => {
          if (type !== 'notify' && type !== 'append') return;

          for (const msg of incoming) {
            const chatJid = msg.key?.remoteJid || '';
            if (!chatJid || chatJid === 'status@broadcast' || chatJid.endsWith('@newsletter')) continue;

            const text = extractTextFromMessage(msg);
            const hasImage = Boolean(msg?.message?.imageMessage);
            if (!text && !hasImage) continue;

            const msgId = (msg.key?.id || `wa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
            if (this.messages.some((m) => m.id === msgId)) continue;

            const fromMe = Boolean(msg.key?.fromMe);
            const isGroup = chatJid.endsWith('@g.us');
            const senderJid = msg.key?.participant || chatJid;
            const phone = senderJid.split('@')[0];
            const senderName = msg.pushName || (fromMe ? 'أنا' : phone);
            const ts = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();

            let chatName = senderName;
            if (isGroup) {
              if (this.groupNames.has(chatJid)) {
                chatName = this.groupNames.get(chatJid);
              } else {
                try {
                  const meta = await sock.groupMetadata(chatJid);
                  if (meta?.subject) {
                    chatName = meta.subject;
                    this.groupNames.set(chatJid, meta.subject);
                  }
                  if (Array.isArray(meta?.participants)) {
                    this.groupParticipants.set(chatJid, meta.participants);
                  }
                } catch {}
              }
            }

            // Store raw Baileys message for exact quote-reply later
            this.rawMsgsById.set(msgId, msg);
            if (this.rawMsgsById.size > 250) {
              const firstKey = this.rawMsgsById.keys().next().value;
              if (firstKey) this.rawMsgsById.delete(firstKey);
            }

            let imageData = null;
            if (hasImage && typeof downloadMediaMessage === 'function') {
              try {
                const buf = await downloadMediaMessage(msg, 'buffer', {});
                if (buf && buf.length > 0) {
                  imageData = {
                    mimeType: msg.message.imageMessage.mimetype || 'image/jpeg',
                    base64: Buffer.from(buf).toString('base64')
                  };
                }
              } catch (dlErr) {
                this.addLog(`تعذر تنزيل صورة من ${chatName}: ${dlErr.message}`);
              }
            }

            const quotedStub = msg?.key?.id
              ? {
                  key: {
                    remoteJid: msg.key.remoteJid,
                    fromMe: Boolean(msg.key.fromMe),
                    id: msg.key.id,
                    ...(msg.key.participant ? { participant: msg.key.participant } : {})
                  },
                  text: text.slice(0, 140)
                }
              : null;

            const record = {
              id: msgId,
              chatJid,
              chatName,
              senderName,
              phone,
              text: text || (hasImage ? '[صورة مرفقة]' : ''),
              photoCount: imageData ? 1 : 0,
              quotedStub,
              timestamp: ts,
              fromMe,
              isGroup,
              analysis: null
            };

            this.messages = [record, ...this.messages].slice(0, 500);
            pushMessageToFirebase(record);

            // Batch consecutive photos + text from the same sender/chat & respect typing presence
            const isFreshAppend = type === 'append' && ts >= (this.startedAt - 15000);
            if (!fromMe && (type === 'notify' || isFreshAppend)) {
              const cfg = readAppConfig();
              if (cfg.autoAnalyze) {
                if (!hasImage && isShortAckOnly(text)) {
                  this.addLog(`تم تجاهل رد تأكيد مختصر من ${senderName}: "${text}"`);
                  continue;
                }
                if (typeof sock.presenceSubscribe === 'function') {
                  sock.presenceSubscribe(chatJid).catch(() => {});
                }
                const batchKey = `${chatJid}::${phone}`;
                let existingBatch = this.pendingBatches.get(batchKey);
                // Do not merge multiple separate full text orders (e.g. 10 vehicle emails) from the same sender into 1 batch
                if (
                  existingBatch &&
                  !hasImage &&
                  existingBatch.images.length === 0 &&
                  text.length > 25 &&
                  existingBatch.texts.join(' ').length > 25
                ) {
                  if (existingBatch.timer) clearTimeout(existingBatch.timer);
                  const detachedKey = `${batchKey}::detached_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
                  existingBatch.activeKey = detachedKey;
                  this.pendingBatches.delete(batchKey);
                  this.pendingBatches.set(detachedKey, existingBatch);
                  if (typeof existingBatch.flushFn === 'function') {
                    existingBatch.flushFn(150);
                  }
                  existingBatch = null;
                } else if (existingBatch?.timer) {
                  clearTimeout(existingBatch.timer);
                }

                const quotedStanzaId =
                  msg?.message?.extendedTextMessage?.contextInfo?.stanzaId ||
                  msg?.message?.imageMessage?.contextInfo?.stanzaId ||
                  '';

                // Check if this completes a recent incomplete vehicle transaction (within 25 mins)
                let seedIncomplete = null;
                if (!existingBatch) {
                  const prevCase = this.incompleteCases.get(batchKey);
                  if (prevCase && Date.now() - prevCase.updatedAt < 25 * 60 * 1000) {
                    const isExplicitReplyToBot = quotedStanzaId && this.botSentIds.has(quotedStanzaId);
                    const prevDigits = String(prevCase.plateNumber || '').replace(/[^\d]/g, '');
                    const hasSamePlateDigits = prevDigits.length >= 3 && text.includes(prevDigits);
                    const fillsMissingText = !hasImage && prevCase.images?.length > 0 && prevCase.texts?.length === 0;
                    const addsMorePhotos = hasImage && (prevCase.images?.length || 0) < 6;
                    if (isExplicitReplyToBot || hasSamePlateDigits || fillsMissingText || addsMorePhotos) {
                      seedIncomplete = prevCase;
                    }
                  }
                }

                const batch = existingBatch || {
                  activeKey: batchKey,
                  chatJid,
                  chatName,
                  isGroup,
                  senderName,
                  phone,
                  texts: seedIncomplete ? [...(seedIncomplete.texts || [])] : [],
                  images: seedIncomplete ? [...(seedIncomplete.images || [])] : [],
                  msgIds: [],
                  rawMsgs: [],
                  primaryRawMsg: seedIncomplete?.primaryRawMsg || null,
                  resumeVehicleId: seedIncomplete?.vehicleId || null,
                  wasResumed: Boolean(seedIncomplete),
                  typingExtensions: 0,
                  flushFn: null,
                  timer: null
                };

                if (text) batch.texts.push(text);
                if (imageData && batch.images.length < 6) batch.images.push(imageData);
                batch.msgIds.push(msgId);
                batch.rawMsgs.push(msg);
                // Prefer quoting the newest image message if present, else latest message
                if (hasImage && (!batch.primaryRawMsg || !batch.primaryRawMsg.message?.imageMessage)) {
                  batch.primaryRawMsg = msg;
                } else if (!batch.primaryRawMsg) {
                  batch.primaryRawMsg = msg;
                }

                // Wait 18s if photos arrived without caption yet so technician isn't interrupted while typing
                const waitMs =
                  batch.images.length > 0 && batch.texts.length === 0
                    ? 18000
                    : batch.images.length > 0
                    ? 6000
                    : 2500;

                const scheduleFlush = (delayMs) => {
                  batch.timer = setTimeout(async () => {
                    const typingExp = this.typingUntil.get(batchKey) || 0;
                    if (typingExp > Date.now() && batch.typingExtensions < 5) {
                      batch.typingExtensions += 1;
                      this.addLog(`المرسل (${batch.senderName}) ما زال يكتب — انتظار استكمال الرسالة...`);
                      scheduleFlush(8000);
                      return;
                    }
                    this.pendingBatches.delete(batch.activeKey || batchKey);
                    this.analysisQueue = this.analysisQueue
                      .then(async () => {
                        try {
                    const freshCfg = readAppConfig();
                    const [fbBranches, rulesContext, vehicleHistory] = await Promise.all([
                      getBranchesFromFirebase(),
                      getRulesContextFromFirebase(),
                      getRecentVehicleRecordsFromFirebase(25)
                    ]);
                    const combinedText = batch.texts.join('\n').trim();
                    const recent = this.messages
                      .filter((m) => m.chatJid === batch.chatJid && !batch.msgIds.includes(m.id))
                      .slice(0, 5)
                      .reverse();

                    const analysis = await analyzeMessageWithGemini({
                      messageText: combinedText,
                      images: batch.images,
                      senderName: batch.senderName,
                      phone: batch.phone,
                      chatName: batch.chatName,
                      isGroup: batch.isGroup,
                      branches: fbBranches || freshCfg.branches,
                      recentMessages: recent,
                      rulesContext,
                      vehicleHistory,
                      apiKey: freshCfg.geminiApiKey
                    });

                    const primaryId = batch.msgIds[batch.msgIds.length - 1];

                    // 2-Step Lookup across last 90 days if technician asked "هل له طلب" or sent plate/VIN lookup
                    let priorLookup = { found: false, summaryText: '', bestMatch: null };
                    if (analysis.isOrderLookup && (analysis.plateNumber || analysis.vinNumber || combinedText)) {
                      priorLookup = await lookupPriorVehicleRequestSummary({
                        plateNumber: analysis.plateNumber,
                        vinNumber: analysis.vinNumber,
                        queryText: combinedText,
                        excludeMsgIds: batch.msgIds,
                        maxAgeDays: 80
                      });
                      const label = [
                        analysis.plateNumber ? `اللوحة: ${analysis.plateNumber}` : '',
                        analysis.vinNumber ? `الهيكل: ${analysis.vinNumber}` : ''
                      ]
                        .filter(Boolean)
                        .join(' | ');

                      if (priorLookup.found && priorLookup.bestMatch) {
                        const bm = priorLookup.bestMatch;
                        const isOlderThanMonth = (bm.daysAgo || 0) >= 30;
                        const mentionPhones =
                          analysis.mentionPhones?.length > 0 ? analysis.mentionPhones : ['0539893200'];
                        if (isOlderThanMonth) {
                          analysis.mentionPhones = mentionPhones;
                        }
                        analysis.matchedPriorRequest = priorLookup.summaryText;
                        analysis.suggestedReply = isOlderThanMonth
                          ? `@${normalizePhoneDigits(mentionPhones[0])} هل الطلب ساري؟ (منذ ${bm.daysAgo} يوم)`
                          : `نعم، هذا هو الطلب 👆`;
                        analysis.shouldAutoReplyOnWhatsApp = true;
                        analysis.hasObservationOrAnomaly = true;
                        analysis.observationSeverity = isOlderThanMonth ? 'warning' : 'info';
                        analysis.alertTitle = isOlderThanMonth
                          ? `طلب قديم (${bm.daysAgo} يوم) — بانتظار تأكيد السريان`
                          : `طلب ساري موجود (${analysis.plateNumber || analysis.vinNumber || batch.chatName})`;
                        analysis.observationMessage = isOlderThanMonth
                          ? `تم العثور على طلب قديم منذ ${bm.daysAgo} يوماً (أكثر من شهر)، وتمت الإشارة للمسؤول للتأكد هل الطلب ساري:\n${priorLookup.summaryText}`
                          : `تم العثور على طلب حديث للمركبة (منذ ${bm.daysAgo} يوم — أقل من شهر):\n${priorLookup.summaryText}`;
                      } else {
                        const mentionPhones =
                          analysis.mentionPhones?.length > 0 ? analysis.mentionPhones : ['0539893200'];
                        analysis.mentionPhones = mentionPhones;
                        const mentionTag = `@${normalizePhoneDigits(mentionPhones[0])} `;
                        const unclearPlate = !analysis.plateNumber && !analysis.vinNumber;
                        analysis.suggestedReply = unclearPlate
                          ? `انتظر ⏳ ${mentionTag}لم تتضح اللوحة في الصورة، هل يوجد طلب لهذه المركبة؟`
                          : `انتظر ⏳ ${mentionTag}هل يوجد طلب لهذه المركبة؟${label ? ` (${label})` : ''}`;
                        analysis.shouldAutoReplyOnWhatsApp = true;
                        analysis.hasObservationOrAnomaly = true;
                        analysis.observationSeverity = 'warning';
                        analysis.alertTitle = `بانتظار رد المسؤول (${analysis.plateNumber || analysis.vinNumber || batch.chatName})`;
                        analysis.observationMessage = unclearPlate
                          ? `لم تتضح اللوحة في الصورة المرفقة — تم توجيه الاستفسار للمسؤول في القروب.`
                          : `لم يُعثر على إيميل/طلب مسجل للمركبة — تم إبلاغ الفني بالانتظار والإشارة لمدير الصيانة.`;
                      }
                    }

                    this.messages = this.messages.map((m) =>
                      batch.msgIds.includes(m.id) ? { ...m, analysis } : m
                    );
                    const updatedRec = this.messages.find((m) => m.id === primaryId);
                    if (updatedRec) pushMessageToFirebase(updatedRec);

                    const now = Date.now();
                    let savedVehicleId = batch.resumeVehicleId || null;
                    if (
                      !analysis.isWorkOrderEmail &&
                      !analysis.isOrderLookup &&
                      (analysis.isVehicleMaintenance || batch.images.length > 0)
                    ) {
                      savedVehicleId = savedVehicleId || `veh_${now}_${Math.random().toString(36).slice(2, 5)}`;
                      await pushVehicleRecordToFirebase({
                        id: savedVehicleId,
                        messageId: primaryId,
                        chatJid: batch.chatJid,
                        chatName: batch.chatName,
                        branchName: analysis.branchName || batch.chatName || 'غير محدد',
                        senderName: batch.senderName,
                        plateNumber: analysis.plateNumber || '',
                        vinNumber: analysis.vinNumber || '',
                        carModel: analysis.carModel || '',
                        odometerKm: analysis.odometerKm ?? null,
                        partsChanged: analysis.partsChanged || [],
                        photosDetected: analysis.photosDetected || { istimara: false, odometer: false, parts: false },
                        photoCount: batch.images.length,
                        missingItems: analysis.missingItems || [],
                        hasObservationOrAnomaly: Boolean(analysis.hasObservationOrAnomaly),
                        observationSeverity: analysis.observationSeverity || 'info',
                        observationMessage: analysis.observationMessage || '',
                        rawMessage: combinedText,
                        engine: analysis.engine || '',
                        createdAt: now
                      });
                    }

                    // Remember incomplete car transactions for 25 minutes so follow-up photos/text auto-merge
                    const stillIncomplete =
                      (batch.images.length > 0 || analysis.isVehicleMaintenance) &&
                      !analysis.isOrderLookup &&
                      ((analysis.missingItems && analysis.missingItems.length > 0) || !combinedText);

                    if (stillIncomplete) {
                      this.incompleteCases.set(batchKey, {
                        updatedAt: now,
                        vehicleId: savedVehicleId,
                        images: batch.images.slice(0, 6),
                        texts: [...batch.texts],
                        plateNumber: analysis.plateNumber || '',
                        vinNumber: analysis.vinNumber || '',
                        primaryRawMsg: batch.primaryRawMsg || batch.rawMsgs[batch.rawMsgs.length - 1]
                      });
                    } else {
                      this.incompleteCases.delete(batchKey);
                    }

                    let autoRepliedOnWhatsApp = false;
                    let autoReplySentText = '';
                    if (
                      analysis.shouldAutoReplyOnWhatsApp &&
                      analysis.suggestedReply &&
                      this.sock &&
                      this.status === 'connected'
                    ) {
                      try {
                        const inquiryRawMsg = batch.primaryRawMsg || batch.rawMsgs[batch.rawMsgs.length - 1];
                        if (analysis.isOrderLookup && priorLookup.found && priorLookup.bestMatch) {
                          const bm = priorLookup.bestMatch;
                          const isOlderThanMonth = (bm.daysAgo || 0) >= 30;
                          let origQuoted =
                            this.rawMsgsById.get(bm.messageId) ||
                            (bm.quotedStub?.key
                              ? { key: bm.quotedStub.key, message: { conversation: bm.quotedStub.text || bm.text || 'طلب مركبة' } }
                              : null);

                          // Reconstruct valid Baileys quote key for older stored messages (handling @lid vs @s.whatsapp.net)
                          if (!origQuoted && bm.messageId && bm.chatJid) {
                            let participantJid;
                            if (bm.chatJid.endsWith('@g.us') && bm.phone) {
                              const parts = this.groupParticipants.get(bm.chatJid) || [];
                              const matchedP = parts.find((p) =>
                                String(p?.id || '').split('@')[0].split(':')[0] === bm.phone
                              );
                              if (matchedP?.id) {
                                participantJid = matchedP.id;
                              } else {
                                participantJid =
                                  bm.phone.length >= 14 && !bm.phone.startsWith('966')
                                    ? `${bm.phone}@lid`
                                    : `${bm.phone}@s.whatsapp.net`;
                              }
                            }
                            origQuoted = {
                              key: {
                                remoteJid: bm.chatJid,
                                fromMe: false,
                                id: bm.messageId,
                                ...(participantJid ? { participant: participantJid } : {})
                              },
                              message: { conversation: bm.text || 'طلب مركبة' }
                            };
                          }

                          const sameChatQuoted = origQuoted && bm.chatJid === batch.chatJid ? origQuoted : inquiryRawMsg;

                          if (isOlderThanMonth) {
                            const mentionPhones =
                              analysis.mentionPhones?.length > 0 ? analysis.mentionPhones : ['0539893200'];
                            const sent1 = await this.sendMessage(
                              batch.chatJid,
                              `نعم ✅ (طلب قديم منذ ${bm.daysAgo} يوم)`,
                              { quotedMsg: inquiryRawMsg }
                            );
                            await new Promise((r) => setTimeout(r, 700));
                            const msg2Text =
                              origQuoted && bm.chatJid === batch.chatJid
                                ? `@${normalizePhoneDigits(mentionPhones[0])} هذا طلبها — هل الطلب ساري؟`
                                : `@${normalizePhoneDigits(mentionPhones[0])} هل هذا الطلب ساري؟ (بتاريخ ${bm.dateStr}):\n${bm.text}`;
                            const sent2 = await this.sendMessage(batch.chatJid, msg2Text, {
                              quotedMsg: sameChatQuoted,
                              mentionPhones
                            });
                            autoRepliedOnWhatsApp = true;
                            autoReplySentText = `${sent1.text} -> ${sent2.text}`;
                            this.addLog(`طلب عمره ${bm.daysAgo} يوم — تم منشن المسؤول هل الطلب ساري (${batch.chatName})`);
                          } else {
                            // < 30 days: 1) quote technician ("نعم ✅"), 2) quote original company order ("هذا طلبها 👆")
                            const sent1 = await this.sendMessage(batch.chatJid, 'نعم ✅', {
                              quotedMsg: inquiryRawMsg
                            });
                            await new Promise((r) => setTimeout(r, 700));
                            const msg2Text =
                              origQuoted && bm.chatJid === batch.chatJid
                                ? 'هذا طلبها 👆'
                                : `هذا طلبها (${bm.dateStr}):\n${bm.text}`;
                            const sent2 = await this.sendMessage(batch.chatJid, msg2Text, {
                              quotedMsg: sameChatQuoted
                            });
                            autoRepliedOnWhatsApp = true;
                            autoReplySentText = `${sent1.text} -> ${sent2.text}`;
                            this.addLog(`تم الرد بـ "نعم" ثم التشيير على الطلب الأصلي بـ "هذا طلبها" (${batch.chatName})`);
                          }
                        } else {
                          const sentRec = await this.sendMessage(batch.chatJid, analysis.suggestedReply, {
                            quotedMsg: inquiryRawMsg,
                            mentionPhones: analysis.mentionPhones || []
                          });
                          autoRepliedOnWhatsApp = true;
                          autoReplySentText = sentRec.text || analysis.suggestedReply;
                          this.addLog(`تم تنبيه المرسل بالرد المقتبس على واتساب (${batch.chatName})`);
                        }
                      } catch (autoErr) {
                        this.addLog(`تعذر إرسال التنبيه التلقائي على واتساب: ${autoErr.message}`);
                      }
                    }

                    if (analysis.isOrder && !analysis.isOrderLookup) {
                      const primaryMsgObj = batch.primaryRawMsg || batch.rawMsgs[batch.rawMsgs.length - 1];
                      const primaryQuotedStub = primaryMsgObj?.key?.id
                        ? {
                            key: {
                              remoteJid: primaryMsgObj.key.remoteJid,
                              fromMe: Boolean(primaryMsgObj.key.fromMe),
                              id: primaryMsgObj.key.id,
                              ...(primaryMsgObj.key.participant ? { participant: primaryMsgObj.key.participant } : {})
                            },
                            text: combinedText.slice(0, 140)
                          }
                        : null;

                      const ordersToSave =
                        Array.isArray(analysis.extractedOrders) && analysis.extractedOrders.length > 0
                          ? analysis.extractedOrders
                          : [
                              {
                                plateNumber: analysis.plateNumber || '',
                                vinNumber: analysis.vinNumber || '',
                                carModel: analysis.carModel || '',
                                itemsSummary: analysis.itemsSummary || combinedText || `${batch.images.length} صور صيانة`
                              }
                            ];

                      for (let oi = 0; oi < ordersToSave.length; oi++) {
                        const eo = ordersToSave[oi];
                        const orderObj = {
                          id: `ord_${now + oi}_${Math.random().toString(36).slice(2, 5)}`,
                          messageId: primaryId,
                          quotedStub: primaryQuotedStub,
                          chatJid: batch.chatJid,
                          customerName: batch.isGroup ? `${batch.chatName} (${batch.senderName})` : batch.senderName,
                          phone: batch.phone,
                          plateNumber: eo.plateNumber || '',
                          vinNumber: eo.vinNumber || '',
                          carModel: eo.carModel || '',
                          itemsSummary: eo.itemsSummary || combinedText || `${batch.images.length} صور صيانة`,
                          rawMessage: combinedText,
                          branchName: analysis.branchName || batch.chatName || 'غير محدد',
                          urgency: analysis.urgency || 'متوسط',
                          status: analysis.hasObservationOrAnomaly ? 'يحتاج تدخل' : 'جديد',
                          suggestedReply: analysis.suggestedReply || '',
                          replied: autoRepliedOnWhatsApp,
                          sentReply: autoReplySentText,
                          createdAt: now + oi
                        };
                        await pushOrderToFirebase(orderObj);
                      }
                    }

                    if (analysis.needsAlert) {
                      await pushAlertToFirebase({
                        id: `alt_${now}_${Math.random().toString(36).slice(2, 5)}`,
                        messageId: primaryId,
                        chatJid: batch.chatJid,
                        senderName: batch.isGroup ? `${batch.chatName} — ${batch.senderName}` : batch.senderName,
                        phone: batch.phone,
                        title: analysis.alertTitle || `متابعة: ${batch.chatName}`,
                        reason: analysis.observationMessage || analysis.alertReason || analysis.intent,
                        branchName: analysis.branchName || batch.chatName || 'غير محدد',
                        urgency: analysis.urgency || 'متوسط',
                        suggestedReply: analysis.suggestedReply || '',
                        sentReply: autoReplySentText,
                        resolved: false,
                        createdAt: now
                      });
                    }

                    const isAlertNotice = Boolean(analysis.hasObservationOrAnomaly && analysis.observationMessage);
                    await pushPrivateChatMessageToFirebase({
                      id: `pchat_${now}_${Math.random().toString(36).slice(2, 5)}`,
                      role: 'assistant',
                      type: isAlertNotice ? 'alert' : 'incoming',
                      severity: isAlertNotice ? (analysis.observationSeverity || 'warning') : 'info',
                      chatJid: batch.chatJid,
                      title: isAlertNotice
                        ? (analysis.alertTitle || `تنبيه من ${batch.chatName}`)
                        : `📩 رسالة جديدة من ${batch.isGroup ? batch.chatName : batch.senderName}`,
                      text: isAlertNotice
                        ? analysis.observationMessage
                        : `المرسل: ${batch.senderName}\nالنص: "${combinedText || `[${batch.images.length} صور]`}"\nالتصنيف: ${analysis.intent} (${analysis.branchName || 'غير محدد'})${analysis.suggestedReply ? `\nالرد المقترح: ${analysis.suggestedReply}` : ''}`,
                      branchName: analysis.branchName || batch.chatName || '',
                      plateNumber: analysis.plateNumber || '',
                      carModel: analysis.carModel || '',
                      odometerKm: analysis.odometerKm ?? null,
                      missingItems: analysis.missingItems || [],
                      suggestedReply: analysis.suggestedReply || '',
                      autoRepliedOnWhatsApp,
                      autoReplySentText,
                      resolved: false,
                      createdAt: now
                    });
                    this.addLog(
                      isAlertNotice
                        ? `ملاحظة في الدردشة الخاصة: ${analysis.alertTitle || batch.chatName}`
                        : `تم إبلاغك في الدردشة الخاصة برسالة من ${batch.chatName}`
                    );
                        } catch (batchErr) {
                          this.addLog(`خطأ أثناء تحليل دفعة ${batch.chatName}: ${batchErr.message}`);
                        }
                      })
                      .catch(() => {});
                  }, delayMs);
                };

                batch.flushFn = scheduleFlush;
                scheduleFlush(waitMs);

                this.pendingBatches.set(batchKey, batch);
              }
            }
          }
        });
      } catch (err) {
        this.status = 'disconnected';
        this.lastError = err.message;
        this.addLog('خطأ أثناء تشغيل واتساب ويب: ' + err.message);
      }

      return this.getPublicState();
    },

    async logout() {
      this.manualDisconnect = true;
      try {
        if (this.sock) {
          await this.sock.logout();
        }
      } catch {}
      this.sock = null;
      this.status = 'disconnected';
      this.qrDataUrl = null;
      this.phoneInfo = null;
      if (fs.existsSync(AUTH_DIR)) {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      }
      this.addLog('تم تسجيل الخروج ومسح الجلسة');
      return this.getPublicState();
    },

    async sendMessage(jid, text, options = {}) {
      if (!this.sock || this.status !== 'connected') {
        throw new Error('الواتساب غير متصل حالياً. يرجى ربط الحساب أولاً.');
      }
      const targetJid = jid.includes('@') ? jid : `${normalizePhoneDigits(jid)}@s.whatsapp.net`;

      let participants = this.groupParticipants.get(targetJid) || [];
      if (targetJid.endsWith('@g.us') && participants.length === 0) {
        try {
          const meta = await this.sock.groupMetadata(targetJid);
          if (Array.isArray(meta?.participants)) {
            participants = meta.participants;
            this.groupParticipants.set(targetJid, participants);
          }
        } catch {}
      }

      const { finalText, mentions } = prepareWhatsAppMentions(
        text,
        options.mentionPhones || [],
        participants
      );

      const quotedMsg =
        options.quotedMsg || (options.messageId ? this.rawMsgsById.get(options.messageId) : undefined);

      const msgPayload = { text: finalText };
      if (mentions.length > 0) {
        msgPayload.mentions = mentions;
      }

      const sentInfo = await this.sock.sendMessage(
        targetJid,
        msgPayload,
        quotedMsg ? { quoted: quotedMsg } : undefined
      );
      if (sentInfo?.key?.id) {
        this.botSentIds.add(sentInfo.key.id);
      }

      const sentRecord = {
        id: `sent_${Date.now()}`,
        chatJid: targetJid,
        senderName: 'أنا',
        phone: targetJid.split('@')[0],
        text: finalText,
        mentions,
        quotedMessageId: quotedMsg?.key?.id || null,
        timestamp: Date.now(),
        fromMe: true,
        isGroup: targetJid.endsWith('@g.us'),
        analysis: null
      };
      this.messages = [sentRecord, ...this.messages].slice(0, 150);
      pushMessageToFirebase(sentRecord);
      this.addLog(`تم إرسال رد إلى ${sentRecord.phone}${mentions.length ? ' (مع منشن)' : ''}`);
      return sentRecord;
    }
  };

  // Auto-resume existing WhatsApp session on startup if .wa-auth already exists
  if (fs.existsSync(AUTH_DIR) && fs.readdirSync(AUTH_DIR).length > 0) {
    setTimeout(() => {
      manager.connect().catch(() => {});
    }, 1000);
  }

  // Run 80-day Firebase auto-cleanup shortly after startup and every 12 hours
  const runAutoPrune = async () => {
    try {
      const res = await pruneOldRecordsFromFirebase(80);
      if (res.deletedTotal > 0) {
        manager.addLog(`تنظيف تلقائي: تم حذف ${res.deletedTotal} سجل أقدم من 80 يوماً`);
      }
    } catch {}
  };
  setTimeout(runAutoPrune, 12000);
  setInterval(runAutoPrune, 12 * 60 * 60 * 1000);

  return manager;
}

if (!globalThis.__waManager) {
  globalThis.__waManager = createWhatsAppManager();
}

const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = http.createServer((req, res) => {
    handle(req, res);
  });

  server.listen(port, () => {
    console.log(`> Smart WhatsApp + Gemini Monitor ready on http://localhost:${port}`);
  });
});
