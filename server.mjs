import http from 'http';
import fs from 'fs';
import path from 'path';
import next from 'next';
import pino from 'pino';
import QRCode from 'qrcode';
import * as baileysPkg from '@whiskeysockets/baileys';
import { readAppConfig } from './src/lib/appConfig.js';
import { analyzeMessageWithGemini, chatWithGeminiMonitor } from './src/lib/geminiAnalyzer.js';
import {
  pushOrderToFirebase,
  pushAlertToFirebase,
  pushMessageToFirebase,
  pushVehicleRecordToFirebase,
  pushPrivateChatMessageToFirebase,
  getRulesContextFromFirebase,
  saveRulesContextToFirebase,
  getRecentVehicleRecordsFromFirebase,
  getRecentOrdersFromFirebase,
  getRecentAlertsFromFirebase,
  getRecentMessagesFromFirebase,
  getRecentPrivateChatFromFirebase,
  getBranchesFromFirebase,
  searchActiveRequestsInFirebase,
  lookupPriorVehicleRequestSummary,
  lookupVehicleExecutionByService,
  checkServiceEligibilityInFirebase,
  cancelMatchingOrdersInFirebase,
  pruneOldRecordsFromFirebase,
  closeMatchingOpenOrdersInFirebase,
  auditVehicleHistoryInFirebase,
  getOpenOrdersGroupedByChat,
  buildDailyManagerSummaryText,
  getManagerSettingsFromFirebase,
  getGroupRolesConfigFromFirebase,
  getSchedulerStateFromFirebase,
  patchSchedulerStateInFirebase,
  pushPendingClarificationToFirebase,
  getOpenClarificationsFromFirebase,
  resolveClarificationsInFirebase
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
    pendingInquiries: new Map(),
    botSentIds: new Set(),
    reconnectTimer: null,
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

    async getJoinedGroups() {
      if (!this.sock || this.status !== 'connected') return [];
      const dict = await this.sock.groupFetchAllParticipating();
      const out = [];
      for (const [jid, meta] of Object.entries(dict || {})) {
        if (!jid.endsWith('@g.us')) continue;
        const name = meta?.subject || jid;
        this.groupNames.set(jid, name);
        if (Array.isArray(meta?.participants)) {
          this.groupParticipants.set(jid, meta.participants);
        }
        const participants = (meta?.participants || []).map((p) => {
          const rawPhone = p?.phoneNumber || p?.jid || p?.id || '';
          return {
            id: p?.id || '',
            phone: normalizePhoneDigits(String(rawPhone).split('@')[0].split(':')[0]),
            isAdmin: p?.admin === 'admin' || p?.admin === 'superadmin'
          };
        });
        out.push({
          jid,
          name,
          participantCount: participants.length,
          participants
        });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    },

    resolveQuotedMessage(bm, targetChatJid, fallbackMsg) {
      if (!bm) return fallbackMsg;
      let origQuoted =
        this.rawMsgsById.get(bm.messageId) ||
        (bm.quotedStub?.key
          ? { key: bm.quotedStub.key, message: { conversation: bm.quotedStub.text || bm.text || bm.summary || 'رسالة سابقة' } }
          : null);

      if (!origQuoted && bm.messageId && bm.chatJid) {
        let participantJid;
        if (bm.chatJid.endsWith('@g.us') && bm.phone) {
          const parts = this.groupParticipants.get(bm.chatJid) || [];
          const matchedP = parts.find(
            (p) => String(p?.id || '').split('@')[0].split(':')[0] === bm.phone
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
          message: { conversation: bm.text || bm.summary || 'رسالة سابقة' }
        };
      }
      return origQuoted && bm.chatJid === targetChatJid ? origQuoted : fallbackMsg;
    },

    async connect() {
      if (this.status === 'connecting' || this.status === 'connected') {
        return this.getPublicState();
      }
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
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
              if (!this.reconnectTimer) {
                this.reconnectTimer = setTimeout(() => {
                  this.reconnectTimer = null;
                  if (!this.manualDisconnect) {
                    this.status = 'disconnected';
                    this.connect();
                  }
                }, 4000);
              }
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
            const hasAudio = Boolean(msg?.message?.audioMessage);
            const docMsg = msg?.message?.documentMessage || msg?.message?.documentWithCaptionMessage?.message?.documentMessage;
            const hasPdf = Boolean(docMsg && /pdf/i.test(`${docMsg.mimetype || ''} ${docMsg.fileName || ''}`));
            if (!text && !hasImage && !hasAudio && !hasPdf) continue;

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
            let mediaAttachment = null;
            if ((hasImage || hasAudio || hasPdf) && typeof downloadMediaMessage === 'function') {
              try {
                const buf = await downloadMediaMessage(msg, 'buffer', {});
                if (buf && buf.length > 0 && buf.length <= 12 * 1024 * 1024) {
                  if (hasImage) {
                    imageData = {
                      mimeType: msg.message.imageMessage.mimetype || 'image/jpeg',
                      base64: Buffer.from(buf).toString('base64')
                    };
                  } else if (hasAudio) {
                    mediaAttachment = {
                      mimeType: msg.message.audioMessage.mimetype || 'audio/ogg',
                      base64: Buffer.from(buf).toString('base64')
                    };
                  } else if (hasPdf) {
                    mediaAttachment = {
                      mimeType: 'application/pdf',
                      base64: Buffer.from(buf).toString('base64')
                    };
                  }
                }
              } catch (dlErr) {
                this.addLog(`تعذر تنزيل مرفق من ${chatName}: ${dlErr.message}`);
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
              text: text || (hasAudio ? '[رسالة صوتية]' : hasPdf ? '[ملف PDF]' : hasImage ? '[صورة مرفقة]' : ''),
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

            // Check if this is a direct WhatsApp message from the configured Manager (interactive 2-way discussion)
            if (!isGroup && (type === 'notify' || isFreshAppend) && text && !this.botSentIds.has(msg.key?.id)) {
              const localCfg = readAppConfig();
              let fbSettings = null;
              try {
                fbSettings = await getManagerSettingsFromFirebase();
              } catch {}
              const managerPhone = normalizePhoneDigits(fbSettings?.managerPhone || localCfg.managerPhone || '');
              const ownPhone = normalizePhoneDigits(this.phoneInfo?.number || '');
              const candidates = [phone, msg.key?.remoteJidAlt, msg.key?.senderPn, chatJid]
                .filter(Boolean)
                .map((x) => normalizePhoneDigits(String(x).split('@')[0]));
              const isFromManager = Boolean(managerPhone) && candidates.includes(managerPhone);
              const isAllowedSelf = !fromMe || (managerPhone && ownPhone && managerPhone === ownPhone);

              if (isFromManager && isAllowedSelf) {
                const rawReplyTarget = msg;
                const mgrText = text;
                this.analysisQueue = this.analysisQueue
                  .then(async () => {
                    try {
                      const apiKey = localCfg.geminiApiKey || '';
                      const mgrMsgId = `pchat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
                      await pushPrivateChatMessageToFirebase({
                        id: mgrMsgId,
                        role: 'user',
                        type: 'chat',
                        text: mgrText,
                        source: 'whatsapp-manager',
                        createdAt: Date.now()
                      });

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
                        searchActiveRequestsInFirebase({ queryText: mgrText, maxAgeDays: 80 }),
                        getRecentPrivateChatFromFirebase(14),
                        getOpenClarificationsFromFirebase(8)
                      ]);

                      const aiRes = await chatWithGeminiMonitor({
                        userMessage: mgrText,
                        rulesContext,
                        vehicleHistory,
                        recentOrders,
                        recentAlerts,
                        recentMessages,
                        matchedHistory,
                        chatHistory,
                        pendingClarifications,
                        forWhatsAppManager: true,
                        apiKey
                      });

                      if (Array.isArray(aiRes.resolvedClarificationIds) && aiRes.resolvedClarificationIds.length > 0) {
                        await resolveClarificationsInFirebase(aiRes.resolvedClarificationIds);
                      }

                      // Apply rule updates if manager instructed any
                      if (aiRes.companySummaryUpdate || (Array.isArray(aiRes.rulesUpdates) && aiRes.rulesUpdates.length > 0)) {
                        let updatedItems = [...(rulesContext.items || [])];
                        let updatedSummary = aiRes.companySummaryUpdate || rulesContext.companySummary || '';
                        for (const upd of aiRes.rulesUpdates || []) {
                          const action = String(upd.action || 'add').toLowerCase();
                          if (action === 'remove' && upd.id) {
                            updatedItems = updatedItems.filter((r) => r.id !== upd.id);
                          } else if (action === 'update' && upd.id) {
                            const idx = updatedItems.findIndex((r) => r.id === upd.id);
                            if (idx >= 0) {
                              updatedItems[idx] = {
                                ...updatedItems[idx],
                                title: upd.title || updatedItems[idx].title,
                                detail: upd.detail || updatedItems[idx].detail,
                                updatedAt: Date.now()
                              };
                            }
                          } else if (upd.title || upd.detail) {
                            updatedItems.push({
                              id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                              title: upd.title || 'قاعدة عمل',
                              detail: upd.detail || upd.title,
                              active: true,
                              createdAt: Date.now()
                            });
                          }
                        }
                        await saveRulesContextToFirebase({ companySummary: updatedSummary, items: updatedItems });
                      }

                      // Execute WhatsApp actions if manager ordered sending to a group/person
                      for (const act of aiRes.whatsappActions || []) {
                        if (act?.chatJid && act?.text && this.status === 'connected') {
                          try {
                            await this.sendMessage(act.chatJid, act.text, {
                              messageId: act.messageId || undefined,
                              mentionPhones: act.mentionPhones || []
                            });
                          } catch {}
                        }
                      }

                      const replyText = aiRes.reply || 'تم استلام رسالتك.';
                      if (this.sock && this.status === 'connected') {
                        await this.sendMessage(chatJid, replyText, { quotedMsg: rawReplyTarget });
                      }
                      await pushPrivateChatMessageToFirebase({
                        id: `pchat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                        role: 'assistant',
                        type: 'chat',
                        text: replyText,
                        source: 'whatsapp-manager',
                        createdAt: Date.now()
                      });
                      this.addLog(`تم الرد على نقاش المدير عبر واتساب (${managerPhone})`);
                    } catch (mgrErr) {
                      this.addLog(`خطأ أثناء الرد على واتساب المدير: ${mgrErr.message}`);
                    }
                  })
                  .catch(() => {});
                continue;
              }
            }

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
                  mediaAttachments: [],
                  msgIds: [],
                  rawMsgs: [],
                  quotedStanzaIds: [],
                  primaryRawMsg: seedIncomplete?.primaryRawMsg || null,
                  resumeVehicleId: seedIncomplete?.vehicleId || null,
                  wasResumed: Boolean(seedIncomplete),
                  typingExtensions: 0,
                  flushFn: null,
                  timer: null
                };

                if (text) batch.texts.push(text);
                if (imageData && batch.images.length < 6) batch.images.push(imageData);
                if (mediaAttachment && (batch.mediaAttachments?.length || 0) < 3) {
                  batch.mediaAttachments = [...(batch.mediaAttachments || []), mediaAttachment];
                }
                batch.msgIds.push(msgId);
                batch.rawMsgs.push(msg);
                if (quotedStanzaId && !batch.quotedStanzaIds.includes(quotedStanzaId)) {
                  batch.quotedStanzaIds.push(quotedStanzaId);
                }
                // Prefer quoting the newest image message if present, else latest message
                if (hasImage && (!batch.primaryRawMsg || !batch.primaryRawMsg.message?.imageMessage)) {
                  batch.primaryRawMsg = msg;
                } else if (!batch.primaryRawMsg) {
                  batch.primaryRawMsg = msg;
                }

                // Fast batch flush: 600ms for short text inquiries, 1.2s when image+text ready, 7.5s waiting on image caption
                const isQuickTextInquiry =
                  !hasImage && /(هل|كم|وش|تغيير|غيار|ملغي|الغاء|تم\s|كفر|زيت|قير|بطار)/.test(text);
                const waitMs =
                  batch.images.length > 0 && batch.texts.length === 0
                    ? 7500
                    : batch.images.length > 0
                    ? 1200
                    : isQuickTextInquiry
                    ? 600
                    : 1500;

                const scheduleFlush = (delayMs) => {
                  batch.timer = setTimeout(async () => {
                    const typingExp = this.typingUntil.get(batchKey) || 0;
                    if (typingExp > Date.now() && batch.typingExtensions < 2) {
                      batch.typingExtensions += 1;
                      this.addLog(`المرسل (${batch.senderName}) ما زال يكتب — انتظار استكمال الرسالة...`);
                      scheduleFlush(4000);
                      return;
                    }
                    this.pendingBatches.delete(batch.activeKey || batchKey);
                    this.analysisQueue = this.analysisQueue
                      .then(async () => {
                        try {
                    const freshCfg = readAppConfig();
                    const [fbBranches, rulesContext, vehicleHistory, groupRolesCfg] = await Promise.all([
                      getBranchesFromFirebase(),
                      getRulesContextFromFirebase(),
                      getRecentVehicleRecordsFromFirebase(25),
                      getGroupRolesConfigFromFirebase().catch(() => null)
                    ]);
                    const combinedText = batch.texts.join('\n').trim();
                    const recent = this.messages
                      .filter((m) => m.chatJid === batch.chatJid && !batch.msgIds.includes(m.id))
                      .slice(0, 5)
                      .reverse();

                    // Identify sender's role among the 3 parties (dispatcher, coordinator, group_supervisor, technician)
                    const groupRule = groupRolesCfg?.groups?.[batch.chatJid] || null;
                    const groupParts = this.groupParticipants.get(batch.chatJid) || [];
                    const rawSenderTokens = [
                      batch.phone,
                      ...(batch.rawMsgs || []).flatMap((rm) => [
                        rm?.key?.participant,
                        rm?.key?.senderPn,
                        rm?.key?.remoteJidAlt
                      ])
                    ]
                      .filter(Boolean)
                      .map((x) => normalizePhoneDigits(String(x).split('@')[0].split(':')[0]))
                      .filter(Boolean);
                    for (const tok of [...rawSenderTokens]) {
                      const matchedP = groupParts.find(
                        (p) => normalizePhoneDigits(String(p?.id || '').split('@')[0].split(':')[0]) === tok
                      );
                      if (matchedP?.phoneNumber || matchedP?.jid) {
                        rawSenderTokens.push(
                          normalizePhoneDigits(String(matchedP.phoneNumber || matchedP.jid).split('@')[0].split(':')[0])
                        );
                      }
                    }
                    const senderDigitSet = new Set(rawSenderTokens);
                    const dispatcherPhones = (groupRolesCfg?.dispatcherPhones || ['966539893200']).map(normalizePhoneDigits).filter(Boolean);
                    const coordinatorPhones = (groupRolesCfg?.coordinatorPhones || []).map(normalizePhoneDigits).filter(Boolean);
                    const supervisorPhones = (groupRule?.supervisors || []).map((s) => normalizePhoneDigits(s?.phone)).filter(Boolean);

                    let senderRole = 'technician';
                    if (dispatcherPhones.some((p) => senderDigitSet.has(p))) {
                      senderRole = 'dispatcher';
                    } else if (coordinatorPhones.some((p) => senderDigitSet.has(p))) {
                      senderRole = 'coordinator';
                    } else if (supervisorPhones.some((p) => senderDigitSet.has(p))) {
                      senderRole = 'group_supervisor';
                    }
                    const activeDispatcherPhone = dispatcherPhones[0] || '966539893200';
                    const groupContext = batch.isGroup
                      ? {
                          city: groupRule?.city || '',
                          supervisors: groupRule?.supervisors || [],
                          requireThreePhotos: groupRule?.requireThreePhotos !== false,
                          customNote: groupRule?.customNote || '',
                          senderRole,
                          dispatcherPhones: [activeDispatcherPhone]
                        }
                      : null;

                    const analysis = await analyzeMessageWithGemini({
                      messageText: combinedText,
                      images: batch.images,
                      mediaAttachments: batch.mediaAttachments || [],
                      senderName: batch.senderName,
                      phone: batch.phone,
                      chatName: batch.chatName,
                      isGroup: batch.isGroup,
                      branches: fbBranches || freshCfg.branches,
                      recentMessages: recent,
                      rulesContext,
                      vehicleHistory,
                      groupContext,
                      apiKey: freshCfg.geminiApiKey
                    });

                    if (groupRule?.city && (!analysis.branchName || analysis.branchName === 'غير محدد' || analysis.branchName === batch.chatName)) {
                      analysis.branchName = groupRule.city;
                    }

                    // Silent coordination rule: text-only administrative messages from dispatcher or coordinators stay silent
                    // (except order lookups, completion checks, or urgent client/branch problems)
                    if (
                      batch.images.length === 0 &&
                      !analysis.isOrderLookup &&
                      !analysis.isCompletionCheck &&
                      !analysis.isClientDisputeOrProblem &&
                      (senderRole === 'dispatcher' || senderRole === 'coordinator')
                    ) {
                      analysis.shouldAutoReplyOnWhatsApp = false;
                      analysis.missingItems = [];
                      analysis.hasObservationOrAnomaly = false;
                      analysis.needsAlert = false;
                    }

                    const primaryId = batch.msgIds[batch.msgIds.length - 1];

                    // 0) Handle explicit order cancellation ("تم الغاء الطلب" / "ملغي") — lock out cancelled order immediately
                    if (analysis.isOrderCancellation) {
                      this.pendingInquiries.delete(batchKey);
                      const cancelRes = await cancelMatchingOrdersInFirebase({
                        quotedMessageIds: batch.quotedStanzaIds || [],
                        plateNumber: analysis.plateNumber,
                        vinNumber: analysis.vinNumber,
                        chatJid: batch.chatJid,
                        cancelledBy: batch.senderName,
                        cancelledAt: Date.now()
                      });
                      analysis.shouldAutoReplyOnWhatsApp = false;
                      analysis.missingItems = [];
                      analysis.isOrder = false;
                      analysis.isVehicleMaintenance = false;
                      analysis.isWorkOrderEmail = false;
                      if (cancelRes.cancelledCount > 0) {
                        const cancelledPlates = cancelRes.cancelledOrders.map((c) => c.plateNumber).filter(Boolean).join('، ');
                        analysis.hasObservationOrAnomaly = true;
                        analysis.observationSeverity = 'info';
                        analysis.alertTitle = `تم إلغاء ${cancelRes.cancelledCount} طلب (${cancelledPlates || batch.chatName})`;
                        analysis.observationMessage = `تم إغلاق وإلغاء الطلب بناءً على رسالة ${batch.senderName}: "${combinedText.slice(0, 100)}"`;
                        this.addLog(`تم إلغاء وإغلاق ${cancelRes.cancelledCount} طلب (${cancelledPlates || batch.chatName})`);
                      } else {
                        analysis.hasObservationOrAnomaly = false;
                      }
                    }

                    // Parse standalone numeric odometer from short text if Gemini didn't set odometerKm
                    let resolvedOdometerKm = analysis.odometerKm;
                    if (resolvedOdometerKm == null && combinedText) {
                      const westernDigits = combinedText.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
                      const odoMatch = westernDigits.match(/(?:عداد|ماشيه|ماشي|km|كم)?\s*[:=]?\s*(\d{4,7})\s*(?:كم|km)?/i);
                      if (odoMatch && (batch.rawMsgs.length === 1 || /\b(عداد|ماشي|كم|km)\b/i.test(westernDigits) || /^\s*\d{4,7}\s*$/.test(westernDigits.trim()))) {
                        const candidateKm = Number(odoMatch[1].replace(/,/g, ''));
                        if (Number.isFinite(candidateKm) && candidateKm >= 1000 && candidateKm <= 2000000) {
                          resolvedOdometerKm = candidateKm;
                          analysis.odometerKm = candidateKm;
                        }
                      }
                    }

                    // Merge 25-minute multi-turn inquiry follow-up (e.g. worker replying with odometer or service name)
                    let combinedServiceQuery = combinedText;
                    const pendingInq = this.pendingInquiries.get(batchKey);
                    const hasCompletedWords = /(تم\s+(تغيير|تبديل|تركيب|اصلاح|فحص|الانتهاء|عمل|انجاز)|تمت\s+(الصيانه|صيانه|الخدمه)|انتهينا|خلصنا|غيرنا|بدلنا|ركبنا|مكتمل|جاهز)/.test(
                      combinedText
                    );
                    if (
                      pendingInq &&
                      Date.now() - pendingInq.updatedAt < 25 * 60 * 1000 &&
                      !analysis.isWorkOrderEmail &&
                      !analysis.isCompletionCheck &&
                      !analysis.isClientDisputeOrProblem &&
                      !hasCompletedWords &&
                      (!analysis.plateNumber || analysis.plateNumber === pendingInq.plateNumber)
                    ) {
                      analysis.plateNumber = analysis.plateNumber || pendingInq.plateNumber;
                      analysis.vinNumber = analysis.vinNumber || pendingInq.vinNumber;
                      analysis.requestedService = analysis.requestedService || pendingInq.requestedService;
                      combinedServiceQuery = [pendingInq.queryText, combinedText].filter(Boolean).join(' ');
                      analysis.isPreWorkInquiry = true;
                      analysis.isVehicleMaintenance = false;
                      analysis.isOrder = false;
                      analysis.missingItems = [];
                    }

                    const plateOnlyLabel = analysis.plateNumber || '';

                    // 1) Reverse Check: Dispatcher asks "هل تم الطلب؟ / هل غيرتم الكفرات؟" (service-aware matching!)
                    let execCheckResult = { foundExact: false, exactMatch: null, otherExecutions: [], askedLabel: '' };
                    if (analysis.isCompletionCheck && (analysis.plateNumber || analysis.vinNumber || combinedText)) {
                      execCheckResult = await lookupVehicleExecutionByService({
                        plateNumber: analysis.plateNumber,
                        vinNumber: analysis.vinNumber,
                        requestedService: analysis.requestedService,
                        queryText: combinedText,
                        excludeMsgIds: batch.msgIds,
                        maxAgeDays: 80
                      });

                      if (execCheckResult.foundExact && execCheckResult.exactMatch) {
                        const em = execCheckResult.exactMatch;
                        analysis.suggestedReply =
                          em.chatJid === batch.chatJid
                            ? `نعم، تقصد هذا؟ 👆`
                            : `نعم تم التنفيذ (${em.dateStr} — ${em.catLabels}):\n${em.summary}`;
                        analysis.shouldAutoReplyOnWhatsApp = true;
                        analysis.hasObservationOrAnomaly = true;
                        analysis.observationSeverity = 'info';
                        analysis.alertTitle = `تأكيد تنفيذ (${analysis.plateNumber || analysis.vinNumber || batch.chatName})`;
                        analysis.observationMessage = `سأل مسؤول الطلبات عن التنفيذ وتمت مطابقة السجل والصور (${em.catLabels} — بتاريخ ${em.dateStr}).`;
                      } else {
                        const supList = supervisorPhones.length > 0 ? supervisorPhones : [];
                        const supTags = supList.map((p) => `@${normalizePhoneDigits(p)}`).join(' ');
                        if (supList.length > 0) analysis.mentionPhones = supList;

                        const otherNote =
                          execCheckResult.otherExecutions.length > 0 && execCheckResult.askedLabel
                            ? ` (الموجود فقط: ${execCheckResult.otherExecutions[0].catLabels} بتاريخ ${execCheckResult.otherExecutions[0].dateStr})`
                            : '';

                        analysis.suggestedReply = `${supTags ? `${supTags} ` : ''}لم يُسجل تنفيذ${execCheckResult.askedLabel ? ` (${execCheckResult.askedLabel})` : ''}${otherNote} — هل تم الطلب وأين الصور؟`;
                        analysis.shouldAutoReplyOnWhatsApp = true;
                        analysis.hasObservationOrAnomaly = true;
                        analysis.needsAlert = true;
                        analysis.observationSeverity = 'warning';
                        analysis.alertTitle = `استفسار عن تنفيذ غير مسجل (${analysis.plateNumber || batch.chatName})`;
                        analysis.observationMessage = `سأل مسؤول الطلبات "${combinedText.slice(0, 80)}" ولم يظهر تنفيذ مطابق للخدمة المطلوبة${otherNote} — تم التوجيه لمسؤولي الفرع.`;
                      }
                    }

                    // 2) Unified Worker Inquiry: تعميد أولاً (خلال 30 يوم) ثم الاستحقاق (6,450->7,000 زيت | 19,500->20,000 فلاتر | زيت القير تعميد)
                    let priorLookup = { found: false, summaryText: '', bestMatch: null };
                    const isWorkerOrderOrPreWork =
                      (analysis.isPreWorkInquiry || analysis.isOrderLookup) &&
                      !analysis.isCompletionCheck &&
                      !analysis.isWorkOrderEmail &&
                      !analysis.isClientDisputeOrProblem &&
                      !analysis.isOrderCancellation;

                    if (isWorkerOrderOrPreWork) {
                      if (analysis.plateNumber || analysis.vinNumber || combinedServiceQuery) {
                        priorLookup = await lookupPriorVehicleRequestSummary({
                          plateNumber: analysis.plateNumber,
                          vinNumber: analysis.vinNumber,
                          queryText: combinedServiceQuery,
                          excludeMsgIds: batch.msgIds,
                          maxAgeDays: 80
                        });
                      }

                      if (priorLookup.found && priorLookup.bestMatch) {
                        this.pendingInquiries.delete(batchKey);
                        const bm = priorLookup.bestMatch;
                        const isOlderThanMonth = (bm.daysAgo || 0) >= 30;
                        const mentionPhones = [activeDispatcherPhone];
                        if (isOlderThanMonth) {
                          analysis.mentionPhones = mentionPhones;
                        }
                        analysis.matchedPriorRequest = priorLookup.summaryText;
                        analysis.suggestedReply = isOlderThanMonth
                          ? `@${normalizePhoneDigits(mentionPhones[0])} هل الطلب ساري أم أغلق؟ (منذ ${bm.daysAgo} يوم)`
                          : `نعم، هذا طلبها 👆`;
                        analysis.shouldAutoReplyOnWhatsApp = true;
                        analysis.hasObservationOrAnomaly = true;
                        analysis.observationSeverity = isOlderThanMonth ? 'warning' : 'info';
                        analysis.alertTitle = isOlderThanMonth
                          ? `طلب قديم (${bm.daysAgo} يوم) — بانتظار تأكيد السريان`
                          : `تعميد ساري موجود (${analysis.plateNumber || analysis.vinNumber || batch.chatName})`;
                        analysis.observationMessage = isOlderThanMonth
                          ? `تم العثور على طلب قديم منذ ${bm.daysAgo} يوماً (أكثر من شهر)، وتمت الإشارة للمسؤول هل الطلب ساري أم أغلق:\n${priorLookup.summaryText}`
                          : `تم العثور على تعميد ساري للمركبة (منذ ${bm.daysAgo} يوم — أقل من شهر، بغض النظر عن الممشى):\n${priorLookup.summaryText}`;
                      } else {
                        const isPlainOrderOnlyQuestion =
                          analysis.isOrderLookup &&
                          !analysis.isPreWorkInquiry &&
                          resolvedOdometerKm == null &&
                          !/(اغير|نغير|تغيير|غيار|استحقاق|زيت|فلتر|فلاتر|قير)/.test(combinedServiceQuery);

                        if (isPlainOrderOnlyQuestion) {
                          this.pendingInquiries.delete(batchKey);
                          const mentionPhones = [activeDispatcherPhone];
                          analysis.mentionPhones = mentionPhones;
                          const mentionTag = `@${normalizePhoneDigits(mentionPhones[0])} `;
                          const unclearPlate = !analysis.plateNumber && !analysis.vinNumber;
                          if (priorLookup.recentCancelled) {
                            analysis.suggestedReply = `لا، الطلب السابق ملغي ❌ — ${mentionTag}هل فيه طلب جديد؟`;
                          } else {
                            analysis.suggestedReply = unclearPlate
                              ? `انتظر ${mentionTag}لم تتضح اللوحة، هل لها طلب؟`
                              : `انتظر ${mentionTag}هل لها طلب؟ (${plateOnlyLabel})`;
                          }
                          analysis.shouldAutoReplyOnWhatsApp = true;
                          analysis.hasObservationOrAnomaly = true;
                          analysis.needsAlert = true;
                          analysis.observationSeverity = 'warning';
                          analysis.alertTitle = priorLookup.recentCancelled
                            ? `استفسار عن طلب ملغي (${analysis.plateNumber || batch.chatName})`
                            : `بانتظار رد مسؤول الطلبات (${analysis.plateNumber || analysis.vinNumber || batch.chatName})`;
                          analysis.observationMessage = priorLookup.recentCancelled
                            ? `الطلب السابق لهذه المركبة تم إلغاؤه بتاريخ ${priorLookup.recentCancelled.dateStr} — تم إبلاغ العامل وسؤال مسؤول الطلبات.`
                            : unclearPlate
                            ? `لم تتضح اللوحة في الصورة المرفقة — تم توجيه الاستفسار لمسؤول الطلبات في القروب.`
                            : `لم يُعثر على تعميد مسجل للمركبة — تم إبلاغ العامل بالانتظار والإشارة لمسؤول الطلبات.`;
                        } else {
                          const fbSetPre = await getManagerSettingsFromFirebase().catch(() => null);
                          const oilMinKm = Number(fbSetPre?.oilMinKm || freshCfg.oilMinKm || 6450);
                          const elig = await checkServiceEligibilityInFirebase({
                            plateNumber: analysis.plateNumber,
                            vinNumber: analysis.vinNumber,
                            odometerKm: resolvedOdometerKm,
                            requestedService: analysis.requestedService,
                            queryText: combinedServiceQuery,
                            excludeMsgId: primaryId,
                            oilMinKm,
                            oilTargetKm: 7000,
                            filterMinKm: 19500,
                            filterTargetKm: 20000,
                            maxAgeDays: 80
                          });

                          const dispTag = `@${normalizePhoneDigits(activeDispatcherPhone)}`;

                          if (!analysis.plateNumber && !analysis.vinNumber && resolvedOdometerKm == null) {
                            this.pendingInquiries.delete(batchKey);
                            analysis.mentionPhones = [activeDispatcherPhone];
                            analysis.suggestedReply = `انتظر ${dispTag} لم تتضح اللوحة، هل لها طلب؟`;
                            analysis.shouldAutoReplyOnWhatsApp = true;
                            analysis.hasObservationOrAnomaly = true;
                            analysis.observationSeverity = 'warning';
                          } else if (elig.status === 'needs_service') {
                            this.pendingInquiries.set(batchKey, {
                              updatedAt: Date.now(),
                              plateNumber: analysis.plateNumber || '',
                              vinNumber: analysis.vinNumber || '',
                              requestedService: '',
                              queryText: combinedServiceQuery,
                              awaiting: 'service'
                            });
                            analysis.suggestedReply =
                              elig.currKm == null
                                ? 'وش الخدمة المطلوبة وكم العداد؟'
                                : 'وش الخدمة المطلوبة؟';
                            analysis.shouldAutoReplyOnWhatsApp = true;
                            analysis.hasObservationOrAnomaly = false;
                          } else if (elig.status === 'requires_taameed') {
                            this.pendingInquiries.delete(batchKey);
                            analysis.mentionPhones = [activeDispatcherPhone];
                            analysis.suggestedReply = elig.isGearbox
                              ? `زيت القير لازم له تعميد — ${dispTag} هل نغيره؟`
                              : `${dispTag} ${elig.askedLabel || 'هذه الخدمة'} تحتاج تعميد — هل لها طلب؟`;
                            analysis.shouldAutoReplyOnWhatsApp = true;
                            analysis.hasObservationOrAnomaly = true;
                            analysis.needsAlert = true;
                            analysis.observationSeverity = 'warning';
                            analysis.alertTitle = `طلب تعميد (${elig.isGearbox ? 'زيت قير' : elig.askedLabel}) — ${analysis.plateNumber || batch.chatName}`;
                            analysis.observationMessage = analysis.suggestedReply;
                          } else if (elig.status === 'needs_odometer') {
                            this.pendingInquiries.set(batchKey, {
                              updatedAt: Date.now(),
                              plateNumber: analysis.plateNumber || '',
                              vinNumber: analysis.vinNumber || '',
                              requestedService: elig.askedLabel || analysis.requestedService || '',
                              queryText: combinedServiceQuery,
                              awaiting: 'odometer'
                            });
                            analysis.suggestedReply = 'كم العداد الحالي؟';
                            analysis.shouldAutoReplyOnWhatsApp = true;
                            analysis.hasObservationOrAnomaly = false;
                          } else {
                            this.pendingInquiries.delete(batchKey);
                            let needsDispatcher = false;
                            const replyParts = [];
                            for (const r of elig.results || []) {
                              if (r.state === 'eligible') {
                                replyParts.push(`نعم، غيّر ${r.label} استحقاق ✅`);
                              } else if (r.state === 'not_eligible') {
                                needsDispatcher = true;
                                replyParts.push(
                                  `تبقى على ${r.label} ${r.remainingKm.toLocaleString('en-US')} كم — هل نغير له؟`
                                );
                              } else if (r.state === 'no_history') {
                                needsDispatcher = true;
                                replyParts.push(`ما عندنا سجل تغيير سابق (${r.label}) — هل نغير له؟`);
                              } else if (r.state === 'odometer_mismatch') {
                                needsDispatcher = true;
                                replyParts.push(
                                  `العداد الحالي (${r.currKm.toLocaleString('en-US')} كم) أقل من السابق (${r.prevKm.toLocaleString('en-US')} كم) — للمراجعة`
                                );
                              }
                            }
                            if (needsDispatcher) {
                              analysis.mentionPhones = [activeDispatcherPhone];
                              analysis.suggestedReply = `${dispTag} ${replyParts.join('\n')}`;
                              analysis.needsAlert = true;
                              analysis.observationSeverity = 'warning';
                            } else {
                              analysis.suggestedReply = replyParts.join('\n') || 'نعم، غيّر له استحقاق ✅';
                              analysis.observationSeverity = 'info';
                            }
                            analysis.shouldAutoReplyOnWhatsApp = true;
                            analysis.hasObservationOrAnomaly = true;
                            analysis.alertTitle = `فحص استحقاق (${analysis.plateNumber || analysis.vinNumber || batch.chatName})`;
                            analysis.observationMessage = analysis.suggestedReply;
                          }
                        }
                      }
                    }

                    this.messages = this.messages.map((m) =>
                      batch.msgIds.includes(m.id) ? { ...m, analysis } : m
                    );
                    const updatedRec = this.messages.find((m) => m.id === primaryId);
                    if (updatedRec) pushMessageToFirebase(updatedRec);

                    const now = Date.now();
                    let savedVehicleId = batch.resumeVehicleId || null;
                    let closedOrderCount = 0;

                    // Deterministic vehicle history audit (oil >= 6,500 km normal, < 6,500 km alert, odometer regression, non-oil repeats)
                    if (
                      !analysis.isWorkOrderEmail &&
                      !analysis.isInspectionOrFaultReport &&
                      !analysis.isInProgressWork &&
                      !analysis.isOrderLookup &&
                      !analysis.isPreWorkInquiry &&
                      !analysis.isCompletionCheck &&
                      !analysis.isOrderCancellation &&
                      (analysis.plateNumber || analysis.vinNumber)
                    ) {
                      const fbSettingsAudit = await getManagerSettingsFromFirebase().catch(() => null);
                      const minOilKm = Number(fbSettingsAudit?.oilMinKm || freshCfg.oilMinKm || 6450);
                      const audit = await auditVehicleHistoryInFirebase({
                        plateNumber: analysis.plateNumber,
                        vinNumber: analysis.vinNumber,
                        odometerKm: analysis.odometerKm,
                        partsChanged: analysis.partsChanged,
                        rawMessage: combinedText,
                        minOilKm,
                        excludeMsgId: primaryId,
                        nowMs: now
                      });

                      // Respect 6,500-7,000 km oil standard: suppress false time-based oil alerts if distance >= minOilKm
                      if (
                        audit.oilChangeNormal &&
                        analysis.hasObservationOrAnomaly &&
                        (analysis.missingItems || []).length === 0 &&
                        /(زيت|oil)/i.test(analysis.observationMessage || '') &&
                        !/(عداد\s*(الرحلات|أقل|تراجع)|غير واضح|ناقصة|مختلفة)/.test(analysis.observationMessage || '')
                      ) {
                        analysis.hasObservationOrAnomaly = false;
                        analysis.needsAlert = false;
                        analysis.observationMessage = '';
                      }

                      if (audit.anomalies.length > 0) {
                        const auditMsgs = audit.anomalies.map((a) => a.message).join('\n');
                        analysis.observationMessage = analysis.observationMessage
                          ? `${analysis.observationMessage}\n${auditMsgs}`
                          : auditMsgs;
                        analysis.hasObservationOrAnomaly = true;
                        analysis.needsAlert = true;
                        if (audit.anomalies.some((a) => a.severity === 'critical')) {
                          analysis.observationSeverity = 'critical';
                        } else if (!analysis.observationSeverity || analysis.observationSeverity === 'info') {
                          analysis.observationSeverity = 'warning';
                        }
                        if (!analysis.alertTitle || !analysis.alertReason) {
                          analysis.alertTitle = audit.anomalies[0].title;
                          analysis.alertReason = audit.anomalies[0].message;
                        }
                      }
                    }

                    if (
                      !analysis.isWorkOrderEmail &&
                      !analysis.isInspectionOrFaultReport &&
                      !analysis.isInProgressWork &&
                      !analysis.isOrderLookup &&
                      !analysis.isPreWorkInquiry &&
                      !analysis.isCompletionCheck &&
                      !analysis.isClientDisputeOrProblem &&
                      !analysis.isOrderCancellation &&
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

                    // Plate mismatch guard between vehicle photo, istimara, and written text
                    if (analysis.plateMismatchDetails && !analysis.isWorkOrderEmail && !analysis.isOrderCancellation) {
                      analysis.hasObservationOrAnomaly = true;
                      analysis.needsAlert = true;
                      analysis.observationSeverity = 'critical';
                      analysis.alertTitle = `اختلاف رقم اللوحة (${batch.chatName})`;
                      analysis.observationMessage = `⚠️ ${analysis.plateMismatchDetails}`;
                      if (analysis.isInspectionOrFaultReport) {
                        analysis.shouldAutoReplyOnWhatsApp = false;
                        analysis.uncertaintyLevel = 'uncertain';
                        analysis.questionForManager =
                          analysis.questionForManager ||
                          `تقرير تشييك/أعطال فيه اختلاف باللوحة (${analysis.plateMismatchDetails}) — هل أنبههم في القروب أم أكتفي بتسجيله؟`;
                      } else {
                        analysis.shouldAutoReplyOnWhatsApp = true;
                        analysis.suggestedReply = `⚠️ اللوحة المكتوبة تختلف عن الاستمارة/الصورة (${analysis.plateMismatchDetails}) — تأكد وعدّلها`;
                      }
                    }

                    // Remember incomplete car transactions for 25 minutes so follow-up photos/text auto-merge
                    const stillIncomplete =
                      (batch.images.length > 0 || analysis.isVehicleMaintenance) &&
                      !analysis.isInspectionOrFaultReport &&
                      !analysis.isOrderLookup &&
                      !analysis.isPreWorkInquiry &&
                      !analysis.isCompletionCheck &&
                      !analysis.isClientDisputeOrProblem &&
                      !analysis.isOrderCancellation &&
                      !analysis.isInProgressWork &&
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
                      // Auto-close matching open work orders once completed maintenance photos & text are submitted
                      if (
                        !analysis.isWorkOrderEmail &&
                        !analysis.isInspectionOrFaultReport &&
                        !analysis.isOrderLookup &&
                        !analysis.isPreWorkInquiry &&
                        !analysis.isCompletionCheck &&
                        !analysis.isClientDisputeOrProblem &&
                        !analysis.isOrderCancellation &&
                        !analysis.isInProgressWork &&
                        (analysis.plateNumber || analysis.vinNumber) &&
                        (batch.images.length > 0 || analysis.isVehicleMaintenance)
                      ) {
                        const closeRes = await closeMatchingOpenOrdersInFirebase({
                          plateNumber: analysis.plateNumber,
                          vinNumber: analysis.vinNumber,
                          chatJid: batch.chatJid,
                          completedVehicleId: savedVehicleId,
                          completedSummary: analysis.itemsSummary || combinedText,
                          closedAt: now
                        });
                        closedOrderCount = closeRes.closedCount || 0;
                        if (closedOrderCount > 0) {
                          this.addLog(
                            `تم إغلاق ${closedOrderCount} طلب مفتوح تلقائياً للمركبة (${analysis.plateNumber || analysis.vinNumber})`
                          );
                        }
                      }

                      // React with ✅ on completed, valid maintenance transactions (without noisy group messages)
                      if (
                        !analysis.isWorkOrderEmail &&
                        !analysis.isInspectionOrFaultReport &&
                        !analysis.isOrderLookup &&
                        !analysis.isPreWorkInquiry &&
                        !analysis.isCompletionCheck &&
                        !analysis.isClientDisputeOrProblem &&
                        !analysis.isOrderCancellation &&
                        !analysis.isInProgressWork &&
                        !analysis.hasObservationOrAnomaly &&
                        analysis.isVehicleMaintenance &&
                        batch.images.length > 0 &&
                        this.sock &&
                        this.status === 'connected'
                      ) {
                        const reactTarget = batch.primaryRawMsg || batch.rawMsgs[batch.rawMsgs.length - 1];
                        if (reactTarget?.key?.id) {
                          this.sock
                            .sendMessage(batch.chatJid, { react: { text: '✅', key: reactTarget.key } })
                            .then(() => this.addLog(`تم التفاعل بـ ✅ على معاملة مكتملة (${batch.chatName})`))
                            .catch(() => {});
                        }
                      }
                    }

                    let autoRepliedOnWhatsApp = false;
                    let autoReplySentText = '';
                    if (
                      !analysis.isInspectionOrFaultReport &&
                      !analysis.isInProgressWork &&
                      !analysis.isClientDisputeOrProblem &&
                      analysis.shouldAutoReplyOnWhatsApp &&
                      analysis.suggestedReply &&
                      this.sock &&
                      this.status === 'connected'
                    ) {
                      try {
                        const inquiryRawMsg = batch.primaryRawMsg || batch.rawMsgs[batch.rawMsgs.length - 1];
                        if (analysis.isCompletionCheck && execCheckResult.foundExact && execCheckResult.exactMatch) {
                          const execQuoted = this.resolveQuotedMessage(execCheckResult.exactMatch, batch.chatJid, inquiryRawMsg);
                          const sentRec = await this.sendMessage(batch.chatJid, analysis.suggestedReply, {
                            quotedMsg: execQuoted
                          });
                          autoRepliedOnWhatsApp = true;
                          autoReplySentText = sentRec.text || analysis.suggestedReply;
                          this.addLog(`تم تأكيد التنفيذ والتشيير على صوره بـ "تقصد هذا؟" (${batch.chatName})`);
                        } else if (isWorkerOrderOrPreWork && priorLookup.found && priorLookup.bestMatch) {
                          const bm = priorLookup.bestMatch;
                          const isOlderThanMonth = (bm.daysAgo || 0) >= 30;
                          const sameChatQuoted = this.resolveQuotedMessage(bm, batch.chatJid, inquiryRawMsg);
                          const hasSameChatQuote = sameChatQuoted !== inquiryRawMsg;

                          if (isOlderThanMonth) {
                            const mentionPhones =
                              analysis.mentionPhones?.length > 0 ? analysis.mentionPhones : [activeDispatcherPhone];
                            const sent1 = await this.sendMessage(
                              batch.chatJid,
                              `نعم ✅ (طلب قديم منذ ${bm.daysAgo} يوم)`,
                              { quotedMsg: inquiryRawMsg }
                            );
                            await new Promise((r) => setTimeout(r, 700));
                            const msg2Text = hasSameChatQuote
                              ? `@${normalizePhoneDigits(mentionPhones[0])} هل الطلب ساري أم أغلق؟`
                              : `@${normalizePhoneDigits(mentionPhones[0])} هل هذا الطلب ساري أم أغلق؟ (بتاريخ ${bm.dateStr}):\n${bm.text}`;
                            const sent2 = await this.sendMessage(batch.chatJid, msg2Text, {
                              quotedMsg: sameChatQuoted,
                              mentionPhones
                            });
                            autoRepliedOnWhatsApp = true;
                            autoReplySentText = `${sent1.text} -> ${sent2.text}`;
                            this.addLog(`طلب عمره ${bm.daysAgo} يوم — تم منشن المسؤول هل ساري أم أغلق (${batch.chatName})`);
                          } else {
                            // < 30 days: 1) quote worker ("نعم ✅"), 2) quote original تعميد ("نعم، هذا طلبها 👆")
                            const sent1 = await this.sendMessage(batch.chatJid, 'نعم ✅', {
                              quotedMsg: inquiryRawMsg
                            });
                            await new Promise((r) => setTimeout(r, 700));
                            const msg2Text = hasSameChatQuote
                              ? 'نعم، هذا طلبها 👆'
                              : `نعم، هذا طلبها (${bm.dateStr}):\n${bm.text}`;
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
                          status: analysis.isWorkOrderEmail
                            ? 'مفتوح'
                            : analysis.hasObservationOrAnomaly
                            ? 'يحتاج تدخل'
                            : closedOrderCount > 0 || !stillIncomplete
                            ? 'مكتمل'
                            : 'مفتوح',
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
                        title: analysis.isClientDisputeOrProblem
                          ? `⚠️ مشكلة في فرع ${analysis.branchName || batch.chatName}`
                          : analysis.alertTitle || `متابعة: ${batch.chatName}`,
                        reason: analysis.observationMessage || analysis.problemSummary || analysis.alertReason || analysis.intent,
                        branchName: analysis.branchName || batch.chatName || 'غير محدد',
                        urgency: analysis.urgency || 'متوسط',
                        suggestedReply: analysis.suggestedReply || '',
                        sentReply: autoReplySentText,
                        resolved: false,
                        createdAt: now
                      });
                    }

                    // Immediate WhatsApp escalation to Manager when a client-center dispute or problem occurs in any group
                    if (analysis.isClientDisputeOrProblem && this.sock && this.status === 'connected') {
                      try {
                        const fbSetDisp = await getManagerSettingsFromFirebase().catch(() => null);
                        const mgrPhone = normalizePhoneDigits(fbSetDisp?.managerPhone || freshCfg.managerPhone || '');
                        if (mgrPhone) {
                          const branchLbl = analysis.branchName || batch.chatName || 'غير محدد';
                          const reasonLbl = analysis.problemSummary || analysis.observationMessage || combinedText.slice(0, 180);
                          const escalateText = [
                            `⚠️ *تنبيه مشكلة في فرع (${branchLbl})*`,
                            `• *القروب:* ${batch.chatName}`,
                            `• *المرسل:* ${batch.senderName}`,
                            `• *السبب:* ${reasonLbl}`
                          ].join('\n');
                          await this.sendMessage(mgrPhone, escalateText);
                          this.addLog(`تم إرسال تنبيه مشكلة فوري لواتساب المدير (${branchLbl})`);
                        }
                      } catch {}
                    }

                    // Manager Uncertainty Loop ("اسألني عندما تحتار"): escalate ambiguous cases directly to Manager WhatsApp
                    const isHandledDeterministically =
                      analysis.isWorkOrderEmail ||
                      analysis.isOrderCancellation ||
                      analysis.isOrderLookup ||
                      analysis.isPreWorkInquiry ||
                      analysis.isCompletionCheck ||
                      analysis.isClientDisputeOrProblem ||
                      analysis.isInProgressWork;
                    if (
                      analysis.uncertaintyLevel === 'uncertain' &&
                      analysis.questionForManager &&
                      !isHandledDeterministically &&
                      this.sock &&
                      this.status === 'connected'
                    ) {
                      try {
                        const clarId = `clar_${now}_${Math.random().toString(36).slice(2, 5)}`;
                        await pushPendingClarificationToFirebase({
                          id: clarId,
                          chatJid: batch.chatJid,
                          chatName: batch.chatName,
                          senderName: batch.senderName,
                          msgId: primaryId,
                          originalText: (combinedText || '[مرفقات]').slice(0, 200),
                          questionForManager: analysis.questionForManager,
                          resolved: false,
                          createdAt: now
                        });
                        const fbSetUnc = await getManagerSettingsFromFirebase().catch(() => null);
                        const mgrPhone = normalizePhoneDigits(fbSetUnc?.managerPhone || freshCfg.managerPhone || '');
                        if (mgrPhone) {
                          const askMgrText = [
                            `🤔 *أحتاج توجيهك — حالة غير واضحة في (${batch.chatName})*`,
                            `• *المرسل:* ${batch.senderName}`,
                            `• *الرسالة:* "${(combinedText || '[صورة/صوت/ملف]').slice(0, 140)}"`,
                            `• *سؤالي:* ${analysis.questionForManager}`,
                            '',
                            `💬 _رد عليّ هنا كيف أرد عليهم أو ما القاعدة المعتمدة مستقبلاً._`
                          ].join('\n');
                          await this.sendMessage(mgrPhone, askMgrText);
                          this.addLog(`تم إرسال استفسار للمدير بسبب حيرة في رسالة (${batch.chatName})`);
                        }
                      } catch {}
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

    async resolveSendTargets(jid) {
      const raw = String(jid || '').trim();
      if (!raw) return [];
      if (raw.endsWith('@g.us') || raw.endsWith('@lid')) return [raw];

      const normDigits = normalizePhoneDigits(raw.split('@')[0].split(':')[0]);
      if (!normDigits) return [raw];

      const targets = [];
      const addTarget = (t) => {
        if (t && !targets.includes(t)) targets.push(t);
      };

      // 1) Check already-cached group participants for exact @lid mapping (required by WhatsApp for LID DMs)
      for (const parts of this.groupParticipants.values()) {
        const matched = (parts || []).find((p) => {
          const pNum = normalizePhoneDigits(String(p?.phoneNumber || p?.jid || p?.id || '').split('@')[0].split(':')[0]);
          return pNum === normDigits;
        });
        if (matched?.id) addTarget(matched.id);
      }

      // 2) If not in cache yet (e.g. fresh startup), load joined groups or query onWhatsApp
      if (targets.length === 0 && this.sock) {
        try {
          await this.getJoinedGroups();
          for (const parts of this.groupParticipants.values()) {
            const matched = (parts || []).find((p) => {
              const pNum = normalizePhoneDigits(String(p?.phoneNumber || p?.jid || p?.id || '').split('@')[0].split(':')[0]);
              return pNum === normDigits;
            });
            if (matched?.id) addTarget(matched.id);
          }
        } catch {}
      }

      if (targets.length === 0 && this.sock && typeof this.sock.onWhatsApp === 'function') {
        try {
          const waRes = await Promise.race([
            this.sock.onWhatsApp(normDigits),
            new Promise((r) => setTimeout(() => r([]), 5000))
          ]);
          const first = Array.isArray(waRes) ? waRes[0] : null;
          if (first?.lid) addTarget(first.lid);
          if (first?.jid) addTarget(first.jid);
        } catch {}
      }

      addTarget(`${normDigits}@s.whatsapp.net`);
      return targets;
    },

    async sendMessage(jid, text, options = {}) {
      if (!this.sock || this.status !== 'connected') {
        throw new Error('الواتساب غير متصل حالياً. يرجى ربط الحساب أولاً.');
      }
      const candidateTargets = await this.resolveSendTargets(jid);
      const primaryTarget = candidateTargets[0] || (jid.includes('@') ? jid : `${normalizePhoneDigits(jid)}@s.whatsapp.net`);

      let participants = this.groupParticipants.get(primaryTarget) || [];
      if (primaryTarget.endsWith('@g.us') && participants.length === 0) {
        try {
          const meta = await this.sock.groupMetadata(primaryTarget);
          if (Array.isArray(meta?.participants)) {
            participants = meta.participants;
            this.groupParticipants.set(primaryTarget, participants);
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

      let sentInfo = null;
      let usedTarget = primaryTarget;
      let lastSendErr = null;
      for (const cand of candidateTargets) {
        try {
          sentInfo = await this.sock.sendMessage(
            cand,
            msgPayload,
            quotedMsg ? { quoted: quotedMsg } : undefined
          );
          usedTarget = cand;
          break;
        } catch (err) {
          lastSendErr = err;
        }
      }
      if (!sentInfo && lastSendErr) {
        throw lastSendErr;
      }
      if (sentInfo?.key?.id) {
        this.botSentIds.add(sentInfo.key.id);
      }

      const sentRecord = {
        id: `sent_${Date.now()}`,
        chatJid: usedTarget,
        senderName: 'أنا',
        phone: usedTarget.split('@')[0],
        text: finalText,
        mentions,
        quotedMessageId: quotedMsg?.key?.id || null,
        timestamp: Date.now(),
        fromMe: true,
        isGroup: usedTarget.endsWith('@g.us'),
        analysis: null
      };
      this.messages = [sentRecord, ...this.messages].slice(0, 150);
      pushMessageToFirebase(sentRecord);
      this.addLog(`تم إرسال رد إلى ${sentRecord.phone}${mentions.length ? ' (مع منشن)' : ''}`);
      return sentRecord;
    },

    async sendFridayOpenOrdersReport({ force = false } = {}) {
      if (!this.sock || this.status !== 'connected') {
        return { ok: false, reason: 'الواتساب غير متصل حالياً', sentGroups: 0 };
      }
      const groups = await getOpenOrdersGroupedByChat({ maxAgeDays: 80 });
      if (groups.length === 0) {
        this.addLog('تقرير الجمعة: لا توجد طلبات مفتوحة في القروبات حالياً.');
        return { ok: true, sentGroups: 0, message: 'لا توجد طلبات مفتوحة لإرسالها.' };
      }

      let sentGroups = 0;
      const nowMs = Date.now();
      for (const grp of groups) {
        const lines = grp.orders.slice(0, 25).map((o, idx) => {
          const daysOpen = Math.max(0, Math.round((nowMs - (o.createdAt || nowMs)) / (24 * 60 * 60 * 1000)));
          const idLabel = o.plateNumber
            ? `لوحة: *${o.plateNumber}*`
            : o.vinNumber
            ? `هيكل: *${o.vinNumber}*`
            : `طلب`;
          const summary = (o.itemsSummary || o.rawMessage || '').replace(/\s+/g, ' ').trim().slice(0, 65);
          return `${idx + 1}. 🚗 ${idLabel}${o.carModel ? ` (${o.carModel})` : ''} — ${summary} _(منذ ${daysOpen} يوم)_`;
        });
        const extra = grp.orders.length > 25 ? `\n... وعدد ${grp.orders.length - 25} طلبات أخرى.` : '';
        const textMsg = [
          `📋 *تذكير الجمعة — الطلبات المفتوحة*`,
          `توجد *${grp.orders.length}* طلبات ما زالت مفتوحة ولم تُغلق بعد في هذا القروب:`,
          '',
          ...lines,
          extra,
          '',
          `يرجى إرسال الصور الثلاث + النص التوضيحي فور التنفيذ لإغلاق الطلب تلقائياً.`
        ]
          .filter(Boolean)
          .join('\n');

        try {
          await this.sendMessage(grp.chatJid, textMsg);
          sentGroups += 1;
          await new Promise((r) => setTimeout(r, 1200));
        } catch (err) {
          this.addLog(`تعذر إرسال تقرير الجمعة إلى ${grp.branchName}: ${err.message}`);
        }
      }

      const todayKey = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Riyadh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
      await patchSchedulerStateInFirebase({ lastFridayReportDate: todayKey, lastFridayForce: Boolean(force) });
      this.addLog(`تم إرسال تقرير الطلبات المفتوحة إلى ${sentGroups} قروب.`);
      return { ok: true, sentGroups };
    },

    async sendDailyManagerReport({ force = false } = {}) {
      if (!this.sock || this.status !== 'connected') {
        return { ok: false, reason: 'الواتساب غير متصل حالياً' };
      }
      const localCfg = readAppConfig();
      const fbSettings = await getManagerSettingsFromFirebase().catch(() => null);
      const managerPhone = normalizePhoneDigits(fbSettings?.managerPhone || localCfg.managerPhone || '');
      if (!managerPhone) {
        return { ok: false, reason: 'لم يتم تحديد رقم واتساب المدير في الإعدادات بعد.' };
      }
      const summaryText = await buildDailyManagerSummaryText();
      await this.sendMessage(managerPhone, summaryText);
      const todayKey = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Riyadh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
      await patchSchedulerStateInFirebase({ lastDailyReportDate: todayKey, lastDailyForce: Boolean(force) });
      this.addLog(`تم إرسال الملخص اليومي لواتساب المدير (${managerPhone}).`);
      return { ok: true, managerPhone };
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

  // Scheduled employee jobs: Friday Open-Orders Reminder + Daily Manager Summary (Asia/Riyadh)
  const checkScheduledReports = async () => {
    try {
      if (manager.status !== 'connected') return;
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Riyadh',
        weekday: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hour12: false
      }).formatToParts(now);
      const getPart = (t) => parts.find((p) => p.type === t)?.value || '';
      const weekday = getPart('weekday');
      const todayKey = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
      const hourNum = Number(getPart('hour'));

      const localCfg = readAppConfig();
      const fbSettings = await getManagerSettingsFromFirebase().catch(() => null);
      const schedState = await getSchedulerStateFromFirebase().catch(() => ({}));

      const fridayEnabled = fbSettings?.fridayReportEnabled ?? localCfg.fridayReportEnabled ?? true;
      const fridayHour = Number(fbSettings?.fridayReportHour ?? localCfg.fridayReportHour ?? 16);
      if (fridayEnabled && weekday === 'Fri' && hourNum >= fridayHour && schedState.lastFridayReportDate !== todayKey) {
        await manager.sendFridayOpenOrdersReport();
      }

      const dailyEnabled = fbSettings?.dailyReportEnabled ?? localCfg.dailyReportEnabled ?? true;
      const dailyHour = Number(fbSettings?.dailyReportHour ?? localCfg.dailyReportHour ?? 21);
      const mgrPhone = normalizePhoneDigits(fbSettings?.managerPhone || localCfg.managerPhone || '');
      if (dailyEnabled && mgrPhone && hourNum >= dailyHour && schedState.lastDailyReportDate !== todayKey) {
        await manager.sendDailyManagerReport();
      }
    } catch (schedErr) {
      manager.addLog(`خطأ في مجدول التقارير: ${schedErr.message}`);
    }
  };
  setTimeout(checkScheduledReports, 25000);
  setInterval(checkScheduledReports, 5 * 60 * 1000);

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
