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
  pushMessageToFirebase
} from './src/lib/firebaseServer.js';

const baileys = baileysPkg.default || baileysPkg;
const makeWASocket = baileys.makeWASocket || baileys.default;
const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;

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
    messages: [],
    logs: [],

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
          const vRes = await fetchLatestBaileysVersion();
          version = vRes.version;
        } catch {
          version = undefined;
        }

        const sock = makeWASocket({
          ...(version ? { version } : {}),
          auth: state,
          logger: pino({ level: 'silent' }),
          browser: ['راصد واتساب الذكي', 'Chrome', '120.0.0'],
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
            if (!text) continue;

            const msgId = (msg.key?.id || `wa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
            if (this.messages.some((m) => m.id === msgId)) continue;

            const fromMe = Boolean(msg.key?.fromMe);
            const isGroup = chatJid.endsWith('@g.us');
            const phone = chatJid.split('@')[0];
            const senderName = msg.pushName || (fromMe ? 'أنا' : phone);
            const ts = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();

            const record = {
              id: msgId,
              chatJid,
              senderName,
              phone,
              text,
              timestamp: ts,
              fromMe,
              isGroup,
              analysis: null
            };

            this.messages = [record, ...this.messages].slice(0, 150);
            pushMessageToFirebase(record);

            // Auto-analyze incoming customer messages with Gemini AI
            if (!fromMe && type === 'notify') {
              const cfg = readAppConfig();
              if (cfg.autoAnalyze) {
                const recent = this.messages
                  .filter((m) => m.chatJid === chatJid && m.id !== msgId)
                  .slice(0, 5)
                  .reverse();

                const analysis = await analyzeMessageWithGemini({
                  messageText: text,
                  senderName,
                  phone,
                  chatName: senderName,
                  isGroup,
                  branches: cfg.branches,
                  recentMessages: recent,
                  apiKey: cfg.geminiApiKey
                });

                record.analysis = analysis;
                this.messages = this.messages.map((m) => (m.id === msgId ? { ...m, analysis } : m));
                pushMessageToFirebase(record);

                if (analysis.isOrder) {
                  const orderObj = {
                    id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                    messageId: msgId,
                    chatJid,
                    customerName: senderName,
                    phone,
                    itemsSummary: analysis.itemsSummary || text,
                    rawMessage: text,
                    branchName: analysis.branchName || 'غير محدد',
                    urgency: analysis.urgency || 'متوسط',
                    status: 'جديد',
                    suggestedReply: analysis.suggestedReply || '',
                    replied: false,
                    createdAt: Date.now()
                  };
                  await pushOrderToFirebase(orderObj);
                  this.addLog(`طلب جديد مستخرج من ${senderName} (${orderObj.branchName})`);
                }

                if (analysis.needsAlert) {
                  const alertObj = {
                    id: `alt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                    messageId: msgId,
                    chatJid,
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
                  await pushAlertToFirebase(alertObj);
                  this.addLog(`تنبيه (${alertObj.urgency}): ${alertObj.title}`);
                }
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
