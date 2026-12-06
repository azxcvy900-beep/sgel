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
  getBranchesFromFirebase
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
    pendingBatches: new Map(),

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
          syncFullHistory: false
        });

        this.sock = sock;

        sock.ev.on('creds.update', saveCreds);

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
                } catch {}
              }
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

            const record = {
              id: msgId,
              chatJid,
              chatName,
              senderName,
              phone,
              text: text || (hasImage ? '[صورة مرفقة]' : ''),
              photoCount: imageData ? 1 : 0,
              timestamp: ts,
              fromMe,
              isGroup,
              analysis: null
            };

            this.messages = [record, ...this.messages].slice(0, 150);
            pushMessageToFirebase(record);

            // Batch consecutive photos + text from the same sender/chat (1.2s for text, 3.5s for photos)
            const isFreshAppend = type === 'append' && ts >= (this.startedAt - 15000);
            if (!fromMe && (type === 'notify' || isFreshAppend)) {
              const cfg = readAppConfig();
              if (cfg.autoAnalyze) {
                const batchKey = `${chatJid}::${phone}`;
                const existingBatch = this.pendingBatches.get(batchKey);
                if (existingBatch?.timer) {
                  clearTimeout(existingBatch.timer);
                }

                const batch = existingBatch || {
                  chatJid,
                  chatName,
                  isGroup,
                  senderName,
                  phone,
                  texts: [],
                  images: [],
                  msgIds: [],
                  timer: null
                };

                if (text) batch.texts.push(text);
                if (imageData && batch.images.length < 6) batch.images.push(imageData);
                batch.msgIds.push(msgId);

                const waitMs = batch.images.length > 0 ? 3500 : 1200;

                batch.timer = setTimeout(async () => {
                  this.pendingBatches.delete(batchKey);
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
                    this.messages = this.messages.map((m) =>
                      batch.msgIds.includes(m.id) ? { ...m, analysis } : m
                    );
                    const updatedRec = this.messages.find((m) => m.id === primaryId);
                    if (updatedRec) pushMessageToFirebase(updatedRec);

                    const now = Date.now();
                    if (analysis.isVehicleMaintenance || batch.images.length > 0 || analysis.plateNumber) {
                      await pushVehicleRecordToFirebase({
                        id: `veh_${now}_${Math.random().toString(36).slice(2, 5)}`,
                        messageId: primaryId,
                        chatJid: batch.chatJid,
                        chatName: batch.chatName,
                        branchName: analysis.branchName || batch.chatName || 'غير محدد',
                        senderName: batch.senderName,
                        plateNumber: analysis.plateNumber || '',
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

                    let autoRepliedOnWhatsApp = false;
                    let autoReplySentText = '';
                    if (
                      analysis.shouldAutoReplyOnWhatsApp &&
                      analysis.suggestedReply &&
                      this.sock &&
                      this.status === 'connected'
                    ) {
                      try {
                        await this.sendMessage(batch.chatJid, analysis.suggestedReply);
                        autoRepliedOnWhatsApp = true;
                        autoReplySentText = analysis.suggestedReply;
                        this.addLog(`تم تنبيه المرسل تلقائياً على واتساب (${batch.chatName})`);
                      } catch (autoErr) {
                        this.addLog(`تعذر إرسال التنبيه التلقائي على واتساب: ${autoErr.message}`);
                      }
                    }

                    if (analysis.isOrder) {
                      const orderObj = {
                        id: `ord_${now}_${Math.random().toString(36).slice(2, 5)}`,
                        messageId: primaryId,
                        chatJid: batch.chatJid,
                        customerName: batch.isGroup ? `${batch.chatName} (${batch.senderName})` : batch.senderName,
                        phone: batch.phone,
                        itemsSummary: analysis.itemsSummary || combinedText || `${batch.images.length} صور صيانة`,
                        rawMessage: combinedText,
                        branchName: analysis.branchName || batch.chatName || 'غير محدد',
                        urgency: analysis.urgency || 'متوسط',
                        status: analysis.hasObservationOrAnomaly ? 'يحتاج تدخل' : 'جديد',
                        suggestedReply: analysis.suggestedReply || '',
                        replied: autoRepliedOnWhatsApp,
                        sentReply: autoReplySentText,
                        createdAt: now
                      };
                      await pushOrderToFirebase(orderObj);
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
                }, waitMs);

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

    async sendMessage(jid, text) {
      if (!this.sock || this.status !== 'connected') {
        throw new Error('الواتساب غير متصل حالياً. يرجى ربط الحساب أولاً.');
      }
      const targetJid = jid.includes('@') ? jid : `${jid.replace(/[^\d]/g, '')}@s.whatsapp.net`;
      await this.sock.sendMessage(targetJid, { text });

      const sentRecord = {
        id: `sent_${Date.now()}`,
        chatJid: targetJid,
        senderName: 'أنا',
        phone: targetJid.split('@')[0],
        text,
        timestamp: Date.now(),
        fromMe: true,
        isGroup: targetJid.endsWith('@g.us'),
        analysis: null
      };
      this.messages = [sentRecord, ...this.messages].slice(0, 150);
      pushMessageToFirebase(sentRecord);
      this.addLog(`تم إرسال رد إلى ${sentRecord.phone}`);
      return sentRecord;
    }
  };

  // Auto-resume existing WhatsApp session on startup if .wa-auth already exists
  if (fs.existsSync(AUTH_DIR) && fs.readdirSync(AUTH_DIR).length > 0) {
    setTimeout(() => {
      manager.connect().catch(() => {});
    }, 1000);
  }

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
