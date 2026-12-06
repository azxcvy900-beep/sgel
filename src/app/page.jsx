'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { ref, onValue, set, update, off } from 'firebase/database';
import { rtdb } from '../firebase/config';
import {
  Bell,
  Package,
  Building2,
  QrCode,
  Send,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Volume2,
  VolumeX,
  RefreshCw,
  LogOut,
  Plus,
  Trash2,
  MessageSquare,
  KeyRound,
  FlaskConical,
  Clock,
  Phone,
  Bot,
  Car,
  Camera,
  ShieldAlert,
  BookOpen,
  Search,
  Upload,
  Copy,
  X
} from 'lucide-react';

const ORDER_STATUSES = ['جديد', 'قيد المتابعة', 'يحتاج تدخل', 'مكتمل'];

const SAMPLE_TEST_MESSAGES = [
  {
    sender: 'أبو فهد',
    phone: '966501234567',
    text: 'السلام عليكم، أبغى طلب 4 كفرات برجستون مقاس 225/70/17 لفرع جدة ضروري اليوم'
  },
  {
    sender: 'شركة النخبة',
    phone: '966559876543',
    text: 'وين طلبي رقم 402 في فرع الرياض؟ متأخر من أمس ولا أحد رد علي!'
  },
  {
    sender: 'خالد العتيبي',
    phone: '966541112233',
    text: 'ممكن أعرف أوقات الدوام في فرع الدمام وهل متوفر عندكم تركيب؟'
  }
];

function playAlertChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {}
}

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short'
  });
}

function urgencyBadgeClass(urgency) {
  if (urgency === 'عاجل') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (urgency === 'متوسط') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
}

function fileToResizedBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve({ mimeType: file.type || 'image/jpeg', base64: reader.result });
      img.onload = () => {
        const maxDim = 1024;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ mimeType: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', 0.8) });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function statusBadgeClass(status) {
  if (status === 'مكتمل') return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (status === 'يحتاج تدخل') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (status === 'قيد المتابعة') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40';
}

export default function WhatsAppMonitorDashboard() {
  const [activeTab, setActiveTab] = useState('chat'); // 'chat' | 'vehicles' | 'alerts' | 'orders' | 'branches' | 'setup'
  const [waState, setWaState] = useState({
    status: 'disconnected',
    qrDataUrl: null,
    lastError: null,
    phoneInfo: null,
    messages: [],
    logs: [],
    serverReady: true
  });

  // Firebase synced states
  const [firebaseConnected, setFirebaseConnected] = useState(false);
  const [firebaseError, setFirebaseError] = useState('');
  const [orders, setOrders] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [fbMessages, setFbMessages] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [privateChat, setPrivateChat] = useState([]);
  const [rulesContext, setRulesContext] = useState({ companySummary: '', items: [] });
  const [branches, setBranches] = useState(['الفرع الرئيسي', 'فرع الرياض', 'فرع جدة', 'فرع الدمام']);

  // Private chat & rules states
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleDetail, setNewRuleDetail] = useState('');
  const [showAddRuleBox, setShowAddRuleBox] = useState(false);
  const chatEndRef = useRef(null);

  // Vehicles filters
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [vehicleBranchFilter, setVehicleBranchFilter] = useState('الكل');

  // Multi-photo upload simulator state
  const [simGroupName, setSimGroupName] = useState('قروب صيانة شركة النخبة');
  const [simPhotos, setSimPhotos] = useState([]); // [{ name, mimeType, base64 }]

  // Settings & controls
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [settingsInfo, setSettingsInfo] = useState({ hasApiKey: false, maskedKey: '', autoAnalyze: true });
  const [newBranchName, setNewBranchName] = useState('');
  const [toast, setToast] = useState(null);

  // Filters & drafts
  const [orderStatusFilter, setOrderStatusFilter] = useState('الكل');
  const [orderBranchFilter, setOrderBranchFilter] = useState('الكل');
  const [selectedBranchView, setSelectedBranchView] = useState('');
  const [replyDrafts, setReplyDrafts] = useState({});
  const [sendingId, setSendingId] = useState(null);
  const [analyzingMsgId, setAnalyzingMsgId] = useState(null);

  // Simulator state
  const [simSender, setSimSender] = useState('أبو فهد');
  const [simPhone, setSimPhone] = useState('966501234567');
  const [simText, setSimText] = useState('');
  const [simLoading, setSimLoading] = useState(false);

  const prevOpenAlertsRef = useRef(0);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  // 1. Load local server settings (.app-config.json)
  const loadSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const data = await res.json();
        setSettingsInfo({
          hasApiKey: data.hasApiKey,
          maskedKey: data.maskedKey,
          autoAnalyze: data.autoAnalyze
        });
        if (Array.isArray(data.branches) && data.branches.length > 0) {
          setBranches(data.branches);
        }
      }
    } catch {}
  };

  // 2. Poll WhatsApp Web bridge status
  const pollWhatsAppStatus = async () => {
    try {
      const res = await fetch('/api/whatsapp/status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setWaState(data);
      }
    } catch {}
  };

  useEffect(() => {
    loadSettings();
    pollWhatsAppStatus();
    const timer = setInterval(pollWhatsAppStatus, 2500);
    return () => clearInterval(timer);
  }, []);

  // 3. Real-time Firebase Realtime Database listener
  useEffect(() => {
    const monitorRef = ref(rtdb, 'whatsapp_monitor');
    onValue(
      monitorRef,
      (snap) => {
        setFirebaseConnected(true);
        setFirebaseError('');
        if (snap.exists()) {
          const data = snap.val();
          if (data.orders) {
            const arr = Object.values(data.orders).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            setOrders(arr);
          } else {
            setOrders([]);
          }
          if (data.alerts) {
            const arr = Object.values(data.alerts).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            setAlerts(arr);
          } else {
            setAlerts([]);
          }
          if (data.messages) {
            const arr = Object.values(data.messages).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            setFbMessages(arr.slice(0, 80));
          }
          if (data.vehicles) {
            const arr = Object.values(data.vehicles).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            setVehicles(arr);
          } else {
            setVehicles([]);
          }
          if (data.privateChat) {
            const arr = Object.values(data.privateChat).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
            setPrivateChat(arr);
          } else {
            setPrivateChat([]);
          }
          if (data.rules) {
            const rawList = data.rules.items
              ? Array.isArray(data.rules.items)
                ? data.rules.items
                : Object.values(data.rules.items)
              : [];
            setRulesContext({
              companySummary: data.rules.companySummary || '',
              items: rawList.filter((r) => r && r.active !== false)
            });
          } else {
            fetch('/api/rules')
              .then((r) => r.json())
              .then((d) => {
                if (d?.ok && d.rules) setRulesContext(d.rules);
              })
              .catch(() => {});
          }
          if (Array.isArray(data.branches) && data.branches.length > 0) {
            setBranches(data.branches);
          }
        }
      },
      (err) => {
        setFirebaseConnected(false);
        setFirebaseError(err?.message || 'تعذر الاتصال بقاعدة البيانات');
      }
    );

    return () => off(monitorRef);
  }, []);

  // Merge live in-memory WA messages with Firebase messages
  const allMessages = useMemo(() => {
    const map = new Map();
    [...waState.messages, ...fbMessages].forEach((m) => {
      if (!m?.id) return;
      const existing = map.get(m.id);
      if (!existing || (m.analysis && !existing.analysis)) {
        map.set(m.id, m);
      }
    });
    return Array.from(map.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }, [waState.messages, fbMessages]);

  const openAlerts = useMemo(() => alerts.filter((a) => !a.resolved), [alerts]);
  const urgentAlerts = useMemo(() => openAlerts.filter((a) => a.urgency === 'عاجل'), [openAlerts]);
  const openOrders = useMemo(() => orders.filter((o) => o.status !== 'مكتمل'), [orders]);
  const openPrivateNotices = useMemo(
    () => privateChat.filter((m) => (m.type === 'alert' || m.type === 'incoming') && !m.resolved),
    [privateChat]
  );

  // Sound notification when new unresolved alert arrives
  useEffect(() => {
    const totalAttention = openAlerts.length + openPrivateNotices.length;
    if (totalAttention > prevOpenAlertsRef.current && soundEnabled) {
      playAlertChime();
    }
    prevOpenAlertsRef.current = totalAttention;
  }, [openAlerts.length, openPrivateNotices.length, soundEnabled]);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [privateChat.length, activeTab]);

  // Actions
  const handleConnectWhatsApp = async () => {
    try {
      const res = await fetch('/api/whatsapp/connect', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'تعذر بدء ربط واتساب');
        return;
      }
      setWaState((prev) => ({ ...prev, ...data }));
      showToast('success', 'جارٍ الاتصال بواتساب ويب وتوليد رمز QR...');
    } catch {
      showToast('error', 'فشل الاتصال بالخادم المحلي');
    }
  };

  const handleLogoutWhatsApp = async () => {
    if (!window.confirm('هل تريد تسجيل الخروج من جلسة واتساب الحالية؟')) return;
    await fetch('/api/whatsapp/logout', { method: 'POST' });
    pollWhatsAppStatus();
    showToast('success', 'تم تسجيل الخروج من واتساب بنجاح');
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geminiApiKey: apiKeyInput,
          branches,
          autoAnalyze: settingsInfo.autoAnalyze
        })
      });
      const data = await res.json();
      if (res.ok) {
        setSettingsInfo({
          hasApiKey: data.hasApiKey,
          maskedKey: data.maskedKey,
          autoAnalyze: data.autoAnalyze
        });
        setApiKeyInput('');
        showToast('success', 'تم حفظ الإعدادات ومفتاح Gemini بنجاح');
      } else {
        showToast('error', data.error || 'فشل حفظ الإعدادات');
      }
    } catch {
      showToast('error', 'تعذر حفظ الإعدادات');
    }
  };

  const handleAddBranch = async () => {
    const clean = newBranchName.trim();
    if (!clean || branches.includes(clean)) return;
    const updated = [...branches, clean];
    setBranches(updated);
    setNewBranchName('');
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branches: updated })
    });
    showToast('success', `تمت إضافة "${clean}"`);
  };

  const handleRemoveBranch = async (name) => {
    if (branches.length <= 1) return;
    if (!window.confirm(`حذف "${name}" من قائمة الفروع؟`)) return;
    const updated = branches.filter((b) => b !== name);
    setBranches(updated);
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branches: updated })
    });
  };

  const handleSendWhatsAppReply = async (itemId, jid, defaultText, type = 'alert') => {
    const text = (replyDrafts[itemId] ?? defaultText ?? '').trim();
    if (!text) return;

    setSendingId(itemId);
    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid, text })
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'تعذر إرسال الرسالة عبر واتساب');
        setSendingId(null);
        return;
      }

      if (type === 'alert') {
        await update(ref(rtdb, `whatsapp_monitor/alerts/${itemId}`), {
          resolved: true,
          repliedAt: Date.now(),
          sentReply: text
        });
      } else if (type === 'order') {
        await update(ref(rtdb, `whatsapp_monitor/orders/${itemId}`), {
          replied: true,
          status: 'قيد المتابعة',
          repliedAt: Date.now(),
          sentReply: text
        });
      }
      showToast('success', 'تم إرسال الرد عبر واتساب وتحديث الحالة');
    } catch (err) {
      showToast('error', err.message);
    }
    setSendingId(null);
  };

  const handleResolveAlert = async (alertId) => {
    await update(ref(rtdb, `whatsapp_monitor/alerts/${alertId}`), {
      resolved: true,
      resolvedAt: Date.now()
    });
    showToast('success', 'تم إغلاق التنبيه');
  };

  const handleOrderUpdate = async (orderId, patch) => {
    await update(ref(rtdb, `whatsapp_monitor/orders/${orderId}`), {
      ...patch,
      updatedAt: Date.now()
    });
    showToast('success', 'تم تحديث الطلب');
  };

  const handleAnalyzeExistingMessage = async (msg) => {
    setAnalyzingMsgId(msg.id);
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageText: msg.text,
          senderName: msg.senderName,
          phone: msg.phone,
          chatJid: msg.chatJid,
          branches,
          saveToFirebase: true
        })
      });
      const data = await res.json();
      if (data.ok) {
        showToast('success', `تم التحليل (${data.analysis.intent}) — ${data.analysis.branchName}`);
      } else {
        showToast('error', data.error || 'فشل التحليل');
      }
    } catch {
      showToast('error', 'خطأ أثناء الاتصال بمحرك Gemini');
    }
    setAnalyzingMsgId(null);
  };

  const handleSendPrivateChat = async (e, customText = null) => {
    if (e) e.preventDefault();
    const text = (customText ?? chatInput).trim();
    if (!text || chatSending) return;
    setChatSending(true);
    if (!customText) setChatInput('');
    try {
      const res = await fetch('/api/private-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text })
      });
      const data = await res.json();
      if (data.ok) {
        if (data.appliedChanges?.length > 0) {
          showToast('success', `حفظ جمناي التحديث: ${data.appliedChanges[0]}`);
        }
      } else {
        showToast('error', data.error || 'تعذر إرسال الرسالة');
      }
    } catch {
      showToast('error', 'فشل الاتصال بالخادم');
    }
    setChatSending(false);
  };

  const handleResolvePrivateNotice = async (msgId) => {
    await update(ref(rtdb, `whatsapp_monitor/privateChat/${msgId}`), {
      resolved: true,
      resolvedAt: Date.now()
    });
    showToast('success', 'تم تأشير الملاحظة كمراجعة');
  };

  const handleManualAddRule = async (e) => {
    e.preventDefault();
    if (!newRuleTitle.trim() || !newRuleDetail.trim()) return;
    try {
      const res = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add',
          title: newRuleTitle.trim(),
          detail: newRuleDetail.trim()
        })
      });
      const data = await res.json();
      if (data.ok) {
        setRulesContext(data.rules);
        setNewRuleTitle('');
        setNewRuleDetail('');
        setShowAddRuleBox(false);
        showToast('success', 'تمت إضافة القاعدة لذاكرة جمناي');
      }
    } catch {
      showToast('error', 'تعذر حفظ القاعدة');
    }
  };

  const handleDeleteRule = async (ruleId) => {
    try {
      const res = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', id: ruleId })
      });
      const data = await res.json();
      if (data.ok) {
        setRulesContext(data.rules);
        showToast('success', 'تم حذف القاعدة');
      }
    } catch {}
  };

  const handlePhotoFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 6);
    if (files.length === 0) return;
    try {
      const converted = await Promise.all(
        files.map(async (f) => {
          const img = await fileToResizedBase64(f);
          return { name: f.name, ...img };
        })
      );
      setSimPhotos((prev) => [...prev, ...converted].slice(0, 6));
    } catch {
      showToast('error', 'تعذر تجهيز إحدى الصور');
    }
  };

  const handleSimulateMessage = async (e) => {
    e.preventDefault();
    if (!simText.trim() && simPhotos.length === 0) return;
    setSimLoading(true);
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageText: simText.trim(),
          images: simPhotos.map((p) => ({ mimeType: p.mimeType, base64: p.base64 })),
          senderName: simSender.trim() || 'فني الصيانة',
          phone: simPhone.trim() || '966500000000',
          chatName: simGroupName.trim() || 'قروب الشركة',
          isGroup: true,
          branches,
          saveToFirebase: true
        })
      });
      const data = await res.json();
      if (data.ok) {
        setSimText('');
        setSimPhotos([]);
        showToast(
          'success',
          data.analysis?.hasObservationOrAnomaly
            ? `تم الفحص (${data.analysis.engine}) — أُرسلت ملاحظة جديدة إلى الدردشة الخاصة!`
            : `تم توثيق السيارة (${data.analysis.plateNumber || 'بدون لوحة'}) بنجاح!`
        );
        setActiveTab(data.analysis?.hasObservationOrAnomaly ? 'chat' : 'vehicles');
      } else {
        showToast('error', data.error || 'فشل الاختبار');
      }
    } catch {
      showToast('error', 'فشل الاتصال');
    }
    setSimLoading(false);
  };

  const filteredVehicles = useMemo(() => {
    const q = vehicleSearch.trim().toLowerCase();
    return vehicles.filter((v) => {
      const matchBranch = vehicleBranchFilter === 'الكل' || (v.branchName || v.chatName || 'غير محدد') === vehicleBranchFilter;
      if (!matchBranch) return false;
      if (!q) return true;
      const hay = [v.plateNumber, v.carModel, v.branchName, v.chatName, ...(v.partsChanged || []), v.rawMessage]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [vehicles, vehicleBranchFilter, vehicleSearch]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const matchStatus = orderStatusFilter === 'الكل' || o.status === orderStatusFilter;
      const matchBranch = orderBranchFilter === 'الكل' || (o.branchName || 'غير محدد') === orderBranchFilter;
      return matchStatus && matchBranch;
    });
  }, [orders, orderStatusFilter, orderBranchFilter]);

  const branchSummaries = useMemo(() => {
    const names = [...branches];
    if (orders.some((o) => !o.branchName || o.branchName === 'غير محدد') || alerts.some((a) => !a.branchName || a.branchName === 'غير محدد')) {
      if (!names.includes('غير محدد')) names.push('غير محدد');
    }
    return names.map((name) => {
      const bOrders = orders.filter((o) => (o.branchName || 'غير محدد') === name);
      const bOpenOrders = bOrders.filter((o) => o.status !== 'مكتمل');
      const bAlerts = openAlerts.filter((a) => (a.branchName || 'غير محدد') === name);
      const bUrgent = bAlerts.filter((a) => a.urgency === 'عاجل');
      return {
        name,
        totalOrders: bOrders.length,
        openOrders: bOpenOrders.length,
        openAlerts: bAlerts.length,
        urgentCount: bUrgent.length,
        orders: bOrders,
        alerts: bAlerts
      };
    });
  }, [branches, orders, openAlerts, alerts]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* TOP BAR */}
      <header className="sticky top-0 z-40 bg-slate-900/90 backdrop-blur border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-white">رقيب الصيانة الذكي</h1>
              <p className="text-xs text-slate-400">دردشة جمناي الخاصة • فحص صور السيارات وقروبات الشركات</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* WhatsApp Status Pill */}
            <button
              onClick={() => setActiveTab('setup')}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border flex items-center gap-1.5 transition ${
                waState.status === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : waState.status === 'qr' || waState.status === 'connecting'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:border-emerald-500/40'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  waState.status === 'connected'
                    ? 'bg-emerald-400 animate-pulse'
                    : waState.status === 'qr' || waState.status === 'connecting'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-emerald-400'
                }`}
              />
              {waState.status === 'connected'
                ? `QR متصل: +${waState.phoneInfo?.number || ''}`
                : waState.status === 'qr'
                ? 'امسح رمز QR'
                : waState.status === 'connecting'
                ? 'جارٍ الربط...'
                : 'ربط واتساب وإضافة Chrome'}
            </button>

            {/* Firebase Status Pill */}
            <span
              className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                firebaseConnected
                  ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {firebaseConnected ? '● Firebase متزامن' : '○ Firebase غير متصل'}
            </span>

            {/* Sound Toggle */}
            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
              title={soundEnabled ? 'كتم صوت التنبيهات' : 'تفعيل صوت التنبيهات'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>
          </div>
        </div>

        {/* NAVIGATION TABS */}
        <div className="max-w-7xl mx-auto px-4 pb-2 flex gap-2 overflow-x-auto">
          <button
            onClick={() => setActiveTab('chat')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 whitespace-nowrap transition ${
              activeTab === 'chat'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Bot className="w-4 h-4" />
            <span>الدردشة الخاصة والتنبيهات</span>
            {openPrivateNotices.length > 0 && (
              <span className="px-2 py-0.5 text-xs rounded-full bg-rose-500 text-white">{openPrivateNotices.length}</span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('vehicles')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 whitespace-nowrap transition ${
              activeTab === 'vehicles'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Car className="w-4 h-4" />
            <span>سجل السيارات والصور</span>
            <span className="px-2 py-0.5 text-xs rounded-full bg-slate-700 text-slate-200">{vehicles.length}</span>
          </button>

          <button
            onClick={() => setActiveTab('alerts')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 whitespace-nowrap transition ${
              activeTab === 'alerts'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Bell className="w-4 h-4" />
            <span>التنبيهات والرسائل</span>
            {openAlerts.length > 0 && (
              <span className="px-2 py-0.5 text-xs rounded-full bg-rose-500 text-white">{openAlerts.length}</span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('orders')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 whitespace-nowrap transition ${
              activeTab === 'orders'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Package className="w-4 h-4" />
            <span>الطلبات</span>
            {openOrders.length > 0 && (
              <span className="px-2 py-0.5 text-xs rounded-full bg-amber-500 text-slate-950">{openOrders.length}</span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('branches')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 whitespace-nowrap transition ${
              activeTab === 'branches'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>الشركات والفروع</span>
            <span className="px-2 py-0.5 text-xs rounded-full bg-slate-700 text-slate-200">{branches.length}</span>
          </button>

          <button
            onClick={() => setActiveTab('setup')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 whitespace-nowrap transition ${
              activeTab === 'setup'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>الربط والإعدادات</span>
          </button>
        </div>
      </header>

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          className={`fixed bottom-5 left-5 z-50 px-4 py-3 rounded-xl border shadow-2xl text-sm font-bold flex items-center gap-2 ${
            toast.type === 'error'
              ? 'bg-rose-950/95 border-rose-500 text-rose-200'
              : 'bg-emerald-950/95 border-emerald-500 text-emerald-200'
          }`}
        >
          {toast.type === 'error' ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* MAIN CONTENT */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-5 space-y-5">
        {/* SUMMARY STATS */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400 font-semibold">ملاحظات الدردشة الخاصة</p>
            <p className="text-2xl font-black text-rose-400 mt-1">{openPrivateNotices.length}</p>
            <p className="text-xs text-slate-400 mt-1">تنبيهات عامة: {openAlerts.length}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400 font-semibold">السيارات المفحوصة</p>
            <p className="text-2xl font-black text-emerald-400 mt-1">{vehicles.length}</p>
            <p className="text-xs text-slate-400 mt-1">الرسائل المقروءة: {allMessages.length}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400 font-semibold">قواعد العمل الفعّالة</p>
            <p className="text-2xl font-black text-sky-400 mt-1">{rulesContext.items?.length || 0}</p>
            <p className="text-xs text-slate-400 mt-1">تُحدّث من الدردشة الخاصة مباشرة</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400 font-semibold">محرك Gemini AI</p>
            <p className="text-lg font-extrabold text-amber-300 mt-1">
              {settingsInfo.hasApiKey ? 'متصل بمفتاحك' : 'الوضع المحلي الاحتياطي'}
            </p>
            <button
              onClick={() => setActiveTab('setup')}
              className="text-xs text-emerald-400 hover:underline mt-1"
            >
              {settingsInfo.hasApiKey ? `المفتاح: ${settingsInfo.maskedKey}` : 'أضف مفتاح Gemini الآن ←'}
            </button>
          </div>
        </section>

        {/* QUICK SETUP HINT WHEN NO RULES/CHATS YET */}
        {waState.status !== 'connected' && vehicles.length === 0 && activeTab !== 'setup' && (
          <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Camera className="w-5 h-5 text-emerald-400 shrink-0" />
              <p className="text-xs text-emerald-200">
                لمراقبة قروبات واتساب والصور الـ 3 تلقائياً: ثبّت <strong>إضافة Chrome</strong> أو جرّب رفع صور سيارة مباشرة من تبويب الإعدادات.
              </p>
            </div>
            <button
              onClick={() => setActiveTab('setup')}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
            >
              تثبيت الإضافة / تجربة الصور
            </button>
          </div>
        )}

        {/* TAB 0: PRIVATE CHAT WITH GEMINI + RULES MEMORY + PROACTIVE ALERTS */}
        {activeTab === 'chat' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* MAIN CHAT WINDOW */}
            <div className="lg:col-span-8 bg-slate-900 border border-slate-800 rounded-2xl flex flex-col h-[740px]">
              <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                    <Bot className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-extrabold text-white">الدردشة الخاصة مع جمناي (قواعدك + التنبيهات الغريبة)</h2>
                    <p className="text-[11px] text-slate-400">
                      اشرح له عملك وحدّث القواعد أولاً بأول — وسيرسل لك هنا أي ملاحظة أو خطأ يكتشفه في القروبات
                    </p>
                  </div>
                </div>
                {openPrivateNotices.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-bold">
                    {openPrivateNotices.length} ملاحظة تحتاج انتباهك
                  </span>
                )}
              </div>

              {/* MESSAGES STREAM */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {privateChat.length === 0 ? (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-6 text-center space-y-4 my-6">
                    <Bot className="w-12 h-12 text-emerald-400 mx-auto" />
                    <div className="space-y-1.5 max-w-lg mx-auto">
                      <h3 className="font-extrabold text-white text-base">مرحباً! أنا جمناي مراقبك الشخصي الخاص</h3>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        تحدث معي هنا كما تتحدث مع موظف متابعة: اشرح لي طبيعة عملك مع قروبات الشركات وصور السيارات (الاستمارة + العداد + القطع)، وعدّل القواعد في أي وقت. وأي خطأ أو نقص أو شيء غريب ألاحظه سأرسله لك هنا فوراً.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2 pt-2">
                      {[
                        'أهلاً جمناي، عملي عبارة عن صيانة سيارات لعدة شركات، وكل سيارة لها 3 صور (الاستمارة والعداد والقطع) مع نص، وأريدك تراقب النواقص والأخطاء.',
                        'أضف قاعدة جديدة: إذا تكرر تغيير نفس القطعة لنفس السيارة خلال 30 يوم نبهني فوراً كحالة حرجة.',
                        'وش القواعد اللي تشتغل عليها حالياً؟'
                      ].map((prompt, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleSendPrivateChat(null, prompt)}
                          className="text-right px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 max-w-md transition"
                        >
                          💬 {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  privateChat.map((m) => {
                    if (m.role === 'user') {
                      return (
                        <div key={m.id} className="flex justify-start">
                          <div className="max-w-[85%] bg-emerald-600/20 border border-emerald-500/40 rounded-2xl rounded-tr-sm px-4 py-3 space-y-1">
                            <div className="flex items-center justify-between gap-4 text-[10px] text-emerald-300 font-bold">
                              <span>أنت</span>
                              <span>{formatTime(m.createdAt)}</span>
                            </div>
                            <p className="text-sm text-white whitespace-pre-line leading-relaxed">{m.text}</p>
                          </div>
                        </div>
                      );
                    }

                    if (m.type === 'alert' || m.type === 'incoming') {
                      const isIncomingInfo = m.type === 'incoming';
                      const isCritical = !isIncomingInfo && m.severity === 'critical';
                      return (
                        <div key={m.id} className="flex justify-end">
                          <div
                            className={`max-w-[92%] w-full md:w-[88%] rounded-2xl p-4 border space-y-2.5 ${
                              m.resolved
                                ? 'bg-slate-950/60 border-slate-800 opacity-75'
                                : isIncomingInfo
                                ? 'bg-sky-950/30 border-sky-500/45 shadow-lg shadow-sky-500/5'
                                : isCritical
                                ? 'bg-rose-950/35 border-rose-500/60 shadow-lg shadow-rose-500/10'
                                : 'bg-amber-950/30 border-amber-500/50'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold flex items-center gap-1 ${
                                    isIncomingInfo
                                      ? 'bg-sky-500 text-slate-950'
                                      : isCritical
                                      ? 'bg-rose-500 text-white'
                                      : 'bg-amber-500 text-slate-950'
                                  }`}
                                >
                                  <ShieldAlert className="w-3 h-3" />
                                  {isIncomingInfo
                                    ? 'إبلاغ تلقائي برسالة واردة'
                                    : isCritical
                                    ? 'تنبيه حرج من جمناي'
                                    : 'ملاحظة تلقائية من جمناي'}
                                </span>
                                {m.branchName && (
                                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 text-[11px] font-bold">
                                    {m.branchName}
                                  </span>
                                )}
                                {m.plateNumber && (
                                  <span className="px-2 py-0.5 rounded-full bg-slate-800 text-white text-[11px] font-bold">
                                    لوحة: {m.plateNumber}
                                  </span>
                                )}
                                {m.odometerKm != null && (
                                  <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 text-[11px]">
                                    العداد: {m.odometerKm.toLocaleString('en-US')} كم
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-slate-400">{formatTime(m.createdAt)}</span>
                            </div>

                            {m.title && <p className="text-sm font-extrabold text-white">{m.title}</p>}
                            <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-line">{m.text}</p>

                            {Array.isArray(m.missingItems) && m.missingItems.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {m.missingItems.map((miss, idx) => (
                                  <span key={idx} className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-200 text-[11px] border border-rose-500/30">
                                    ناقص: {miss}
                                  </span>
                                ))}
                              </div>
                            )}

                            {m.autoRepliedOnWhatsApp && (
                              <div className="bg-emerald-500/15 border border-emerald-500/40 rounded-xl px-3 py-2 text-xs text-emerald-200">
                                ✅ <strong>تم إرسال تنبيه تلقائي على واتساب للمرسل:</strong> {m.autoReplySentText || m.suggestedReply}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setChatInput(
                                    `بخصوص الملاحظة (${m.plateNumber || m.branchName || m.title}): `
                                  )
                                }
                                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-sky-300"
                              >
                                💬 ناقش جمناي أو أضف استثناء
                              </button>
                              {!m.resolved && (
                                <button
                                  type="button"
                                  onClick={() => handleResolvePrivateNotice(m.id)}
                                  className="px-3 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-bold text-emerald-300"
                                >
                                  ✓ تمت المراجعة
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    // Normal Gemini assistant reply
                    return (
                      <div key={m.id} className="flex justify-end">
                        <div className="max-w-[85%] bg-slate-800/80 border border-slate-700 rounded-2xl rounded-tl-sm px-4 py-3 space-y-2">
                          <div className="flex items-center justify-between gap-4 text-[10px] text-sky-300 font-bold">
                            <span className="flex items-center gap-1">
                              <Sparkles className="w-3 h-3" /> جمناي {m.engine ? `(${m.engine})` : ''}
                            </span>
                            <span>{formatTime(m.createdAt)}</span>
                          </div>
                          <p className="text-sm text-slate-100 whitespace-pre-line leading-relaxed">{m.text}</p>
                          {Array.isArray(m.appliedChanges) && m.appliedChanges.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {m.appliedChanges.map((ch, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold"
                                >
                                  ✅ {ch}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* CHAT INPUT */}
              <form onSubmit={handleSendPrivateChat} className="p-3 border-t border-slate-800 flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="اشرح لجمناي طبيعة عملك، أضف أو غيّر قاعدة، أو اسأله عن سيارة أو تنبيه..."
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={chatSending || !chatInput.trim()}
                  className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm flex items-center gap-2 shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>{chatSending ? 'يفكر...' : 'إرسال'}</span>
                </button>
              </form>
            </div>

            {/* RIGHT SIDEBAR: LIVE RULES MEMORY */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-emerald-400" />
                    <span>ذاكرة وقواعد جمناي ({rulesContext.items?.length || 0})</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAddRuleBox(!showAddRuleBox)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-emerald-400 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>قاعدة يدوية</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-400">
                  كل قاعدة تشرحها لجمناي في الدردشة يحفظها هنا تلقائياً ويطبقها على كل رسالة وصورة تصل من قروبات واتساب.
                </p>

                {rulesContext.companySummary && (
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1">
                    <p className="text-[11px] font-bold text-sky-400">فهم جمناي لطبيعة عملك:</p>
                    <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                      {rulesContext.companySummary}
                    </p>
                  </div>
                )}

                {showAddRuleBox && (
                  <form onSubmit={handleManualAddRule} className="bg-slate-950 border border-emerald-500/40 rounded-xl p-3 space-y-2">
                    <input
                      type="text"
                      placeholder="عنوان القاعدة (مثال: منع تكرار الزيت)"
                      value={newRuleTitle}
                      onChange={(e) => setNewRuleTitle(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white outline-none"
                    />
                    <textarea
                      rows={2}
                      placeholder="تفاصيل القاعدة التي سيلتزم بها جمناي..."
                      value={newRuleDetail}
                      onChange={(e) => setNewRuleDetail(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white outline-none"
                    />
                    <button
                      type="submit"
                      className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                    >
                      حفظ القاعدة في ذاكرة جمناي
                    </button>
                  </form>
                )}

                <div className="space-y-2 max-h-[460px] overflow-y-auto">
                  {(rulesContext.items || []).map((rule) => (
                    <div
                      key={rule.id}
                      className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-extrabold text-emerald-300">{rule.title}</p>
                        <button
                          type="button"
                          onClick={() => handleDeleteRule(rule.id)}
                          className="text-slate-500 hover:text-rose-400 p-0.5"
                          title="حذف القاعدة"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-relaxed">{rule.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 0.5: VEHICLES & 3-PHOTO MAINTENANCE LOG */}
        {activeTab === 'vehicles' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-extrabold flex items-center gap-2">
                <Car className="w-5 h-5 text-emerald-400" />
                <span>سجل السيارات المفحوصة بالصور ({filteredVehicles.length})</span>
              </h2>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="ابحث برقم اللوحة أو القطعة..."
                    value={vehicleSearch}
                    onChange={(e) => setVehicleSearch(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded-xl pr-9 pl-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <select
                  value={vehicleBranchFilter}
                  onChange={(e) => setVehicleBranchFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="الكل">جميع الشركات / القروبات</option>
                  {Array.from(
                    new Set([...branches, ...vehicles.map((v) => v.branchName || v.chatName).filter(Boolean)])
                  ).map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setActiveTab('setup')}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" />
                  <span>فحص سيارة بالصور الآن</span>
                </button>
              </div>
            </div>

            {filteredVehicles.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-2">
                <Car className="w-10 h-10 text-slate-600 mx-auto" />
                <p className="font-bold text-slate-300 text-sm">لا توجد سجلات سيارات مسجلة بعد</p>
                <p className="text-xs text-slate-400">
                  عندما يقرأ جمناي صور (الاستمارة + العداد + القطع) من قروب واتساب أو من اختبار الصور في الإعدادات، ستظهر كل سيارة هنا منظمة.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredVehicles.map((v) => (
                  <div
                    key={v.id}
                    className={`bg-slate-900 border rounded-2xl p-4 space-y-3 ${
                      v.hasObservationOrAnomaly ? 'border-amber-500/50' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 text-[11px] font-bold">
                          {v.branchName || v.chatName || 'غير محدد'}
                        </span>
                        <h3 className="font-extrabold text-white text-sm mt-2">
                          {v.carModel || 'سيارة غير محددة النوع'}
                        </h3>
                        <p className="text-xs text-emerald-400 font-bold">
                          اللوحة: {v.plateNumber || 'غير واضحة'}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-400">{formatTime(v.createdAt)}</span>
                    </div>

                    <div className="bg-slate-950 rounded-xl p-2.5 flex items-center justify-between text-xs">
                      <span className="text-slate-400">عداد الكيلومترات:</span>
                      <span className="font-extrabold text-sky-300">
                        {v.odometerKm != null ? `${Number(v.odometerKm).toLocaleString('en-US')} كم` : 'غير مقروء'}
                      </span>
                    </div>

                    {/* 3 Photo Completeness Indicators */}
                    <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] font-bold">
                      <div
                        className={`py-1.5 rounded-lg border ${
                          v.photosDetected?.istimara
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {v.photosDetected?.istimara ? '✅ الاستمارة' : '❌ الاستمارة'}
                      </div>
                      <div
                        className={`py-1.5 rounded-lg border ${
                          v.photosDetected?.odometer
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {v.photosDetected?.odometer ? '✅ العداد' : '❌ العداد'}
                      </div>
                      <div
                        className={`py-1.5 rounded-lg border ${
                          v.photosDetected?.parts
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {v.photosDetected?.parts ? '✅ القطع' : '❌ القطع'}
                      </div>
                    </div>

                    {Array.isArray(v.partsChanged) && v.partsChanged.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {v.partsChanged.map((part, idx) => (
                          <span key={idx} className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-200 text-[11px]">
                            🔧 {part}
                          </span>
                        ))}
                      </div>
                    )}

                    {v.rawMessage && (
                      <p className="text-xs text-slate-400 line-clamp-2">{v.rawMessage}</p>
                    )}

                    {v.hasObservationOrAnomaly && v.observationMessage && (
                      <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-2.5 text-xs text-amber-200">
                        ⚠️ {v.observationMessage}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 1: ALERTS & LIVE MESSAGES */}
        {activeTab === 'alerts' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* LEFT/PRIMARY: ACTIVE ALERTS */}
            <div className="lg:col-span-7 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <Bell className="w-5 h-5 text-rose-400" />
                  <span>تنبيهات المتابعة الذكية ({openAlerts.length})</span>
                </h2>
              </div>

              {openAlerts.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-slate-400">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500/60 mx-auto mb-2" />
                  <p className="font-bold text-slate-300">لا توجد تنبيهات معلقة حالياً</p>
                  <p className="text-xs mt-1">عند وصول رسالة تحتوي على طلب أو متابعة فرع سيظهر التنبيه هنا فوراً مع رد مقترح.</p>
                </div>
              ) : (
                openAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`bg-slate-900 border rounded-2xl p-4 space-y-3 ${
                      alert.urgency === 'عاجل' ? 'border-rose-500/50 shadow-lg shadow-rose-500/5' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${urgencyBadgeClass(alert.urgency)}`}>
                            {alert.urgency}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                            {alert.branchName || 'غير محدد'}
                          </span>
                          <span className="text-xs text-slate-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {formatTime(alert.createdAt)}
                          </span>
                        </div>
                        <h3 className="font-extrabold text-white mt-2">{alert.title}</h3>
                        <p className="text-xs text-slate-300 mt-0.5">{alert.reason}</p>
                        {alert.phone && (
                          <p className="text-xs text-slate-400 mt-1 flex items-center gap-1">
                            <Phone className="w-3 h-3" /> {alert.phone}
                          </p>
                        )}
                      </div>

                      <button
                        onClick={() => handleResolveAlert(alert.id)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300"
                      >
                        ✓ تمت المتابعة
                      </button>
                    </div>

                    {/* Gemini Suggested Reply Editor */}
                    <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs text-emerald-400 font-bold">
                        <span className="flex items-center gap-1">
                          <Sparkles className="w-3.5 h-3.5" /> رد Gemini المقترح (قابل للتعديل قبل الإرسال):
                        </span>
                      </div>
                      <textarea
                        rows={2}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-sm text-white outline-none focus:border-emerald-500"
                        value={replyDrafts[alert.id] ?? alert.suggestedReply ?? ''}
                        onChange={(e) => setReplyDrafts({ ...replyDrafts, [alert.id]: e.target.value })}
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => handleSendWhatsAppReply(alert.id, alert.chatJid || alert.phone, alert.suggestedReply, 'alert')}
                          disabled={sendingId === alert.id || (!waState.cloudApiConfigured && waState.status !== 'connected')}
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{sendingId === alert.id ? 'جارٍ الإرسال...' : 'إرسال الرد عبر واتساب'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* RIGHT: LIVE WHATSAPP FEED */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-sky-400" />
                  <span>سجل الرسائل الواردة ({allMessages.length})</span>
                </h2>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3 max-h-[680px] overflow-y-auto space-y-2.5">
                {allMessages.length === 0 ? (
                  <p className="text-center text-sm text-slate-500 py-10">
                    لا توجد رسائل بعد. اربط واتساب أو استخدم محاكي الرسائل في تبويب الإعدادات للتجربة.
                  </p>
                ) : (
                  allMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-3 rounded-xl border text-sm space-y-1.5 ${
                        m.fromMe
                          ? 'bg-emerald-950/30 border-emerald-800/40'
                          : 'bg-slate-950/70 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white text-xs">
                          {m.fromMe ? 'أنا (رد صادر)' : `${m.senderName} (${m.phone})`}
                        </span>
                        <span className="text-[11px] text-slate-500">{formatTime(m.timestamp)}</span>
                      </div>

                      <p className="text-slate-200 text-xs leading-relaxed whitespace-pre-line">{m.text}</p>

                      {m.analysis ? (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 text-[11px] font-bold">
                            {m.analysis.intent}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[11px]">
                            الفرع: {m.analysis.branchName}
                          </span>
                          <span className="text-[10px] text-slate-500">({m.analysis.engine})</span>
                        </div>
                      ) : (
                        !m.fromMe && (
                          <button
                            onClick={() => handleAnalyzeExistingMessage(m)}
                            disabled={analyzingMsgId === m.id}
                            className="text-xs text-emerald-400 hover:underline font-bold flex items-center gap-1 pt-1"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>{analyzingMsgId === m.id ? 'جارٍ التحليل...' : 'تحليل هذه الرسالة بـ Gemini'}</span>
                          </button>
                        )
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: EXTRACTED ORDERS */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-400 font-bold">الحالة:</span>
                {['الكل', ...ORDER_STATUSES].map((st) => (
                  <button
                    key={st}
                    onClick={() => setOrderStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                      orderStatusFilter === st
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 font-bold">الفرع:</span>
                <select
                  value={orderBranchFilter}
                  onChange={(e) => setOrderBranchFilter(e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-xs font-bold text-white outline-none"
                >
                  <option value="الكل">كل الفروع</option>
                  {branches.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                  <option value="غير محدد">غير محدد</option>
                </select>
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-slate-400">
                لا توجد طلبات مطابقة للتصفية الحالية.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredOrders.map((ord) => (
                  <div key={ord.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${statusBadgeClass(ord.status)}`}>
                            {ord.status}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${urgencyBadgeClass(ord.urgency)}`}>
                            {ord.urgency}
                          </span>
                        </div>
                        <h3 className="font-extrabold text-white mt-2">{ord.customerName}</h3>
                        <p className="text-xs text-slate-400">{ord.phone} • {formatTime(ord.createdAt)}</p>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <select
                          value={ord.status || 'جديد'}
                          onChange={(e) => handleOrderUpdate(ord.id, { status: e.target.value })}
                          className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-white outline-none"
                        >
                          {ORDER_STATUSES.map((st) => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>

                        <select
                          value={ord.branchName || 'غير محدد'}
                          onChange={(e) => handleOrderUpdate(ord.id, { branchName: e.target.value })}
                          className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-indigo-300 outline-none"
                        >
                          {branches.map((b) => (
                            <option key={b} value={b}>{b}</option>
                          ))}
                          <option value="غير محدد">غير محدد</option>
                        </select>
                      </div>
                    </div>

                    <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-1">
                      <p className="text-xs text-emerald-400 font-bold">ملخص الطلب المستخرج:</p>
                      <p className="text-sm font-bold text-white">{ord.itemsSummary}</p>
                      <p className="text-xs text-slate-400 pt-1">نص الرسالة: &quot;{ord.rawMessage}&quot;</p>
                    </div>

                    <div className="space-y-2">
                      <textarea
                        rows={2}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2 text-xs text-white outline-none focus:border-emerald-500"
                        value={replyDrafts[ord.id] ?? ord.suggestedReply ?? ''}
                        onChange={(e) => setReplyDrafts({ ...replyDrafts, [ord.id]: e.target.value })}
                        placeholder="اكتب رداً أو عدّل رد Gemini المقترح..."
                      />
                      <div className="flex justify-between items-center">
                        <span className="text-[11px] text-slate-400">
                          {ord.replied ? '✅ تم الرد على العميل' : 'بانتظار الرد'}
                        </span>
                        <button
                          onClick={() => handleSendWhatsAppReply(ord.id, ord.chatJid || ord.phone, ord.suggestedReply, 'order')}
                          disabled={sendingId === ord.id || (!waState.cloudApiConfigured && waState.status !== 'connected')}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{sendingId === ord.id ? 'جارٍ الإرسال...' : 'إرسال عبر واتساب'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: BRANCHES */}
        {activeTab === 'branches' && (
          <div className="space-y-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
              <input
                type="text"
                placeholder="أضف اسم فرع جديد (مثلاً: فرع الخبر)..."
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddBranch()}
                className="flex-1 min-w-[200px] bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white outline-none focus:border-emerald-500"
              />
              <button
                onClick={handleAddBranch}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة فرع</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {branchSummaries.map((b) => (
                <div
                  key={b.name}
                  className={`bg-slate-900 border rounded-2xl p-4 space-y-3 cursor-pointer transition ${
                    selectedBranchView === b.name ? 'border-emerald-500' : 'border-slate-800 hover:border-slate-700'
                  }`}
                  onClick={() => setSelectedBranchView(selectedBranchView === b.name ? '' : b.name)}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-white flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-emerald-400" />
                      <span>{b.name}</span>
                    </h3>
                    {b.name !== 'غير محدد' && branches.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveBranch(b.name);
                        }}
                        className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                        title="حذف الفرع"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-slate-950 rounded-xl p-2">
                      <p className="text-lg font-black text-amber-400">{b.openOrders}</p>
                      <p className="text-[11px] text-slate-400">طلبات مفتوحة</p>
                    </div>
                    <div className="bg-slate-950 rounded-xl p-2">
                      <p className="text-lg font-black text-rose-400">{b.urgentCount}</p>
                      <p className="text-[11px] text-slate-400">عاجل</p>
                    </div>
                    <div className="bg-slate-950 rounded-xl p-2">
                      <p className="text-lg font-black text-sky-400">{b.totalOrders}</p>
                      <p className="text-[11px] text-slate-400">إجمالي</p>
                    </div>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setOrderBranchFilter(b.name);
                      setActiveTab('orders');
                    }}
                    className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
                  >
                    عرض طلبات {b.name} ←
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: WHATSAPP QR SETUP, GEMINI KEY & SIMULATOR */}
        {activeTab === 'setup' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* WHATSAPP CONNECTION CARDS */}
            <div className="space-y-5">
              {/* CHROME EXTENSION FOR WHATSAPP GROUPS + 3 PHOTOS */}
              <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                    <span>🧩 ربط قروبات واتساب والصور (إضافة Chrome المجانية)</span>
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    بدون Meta وبدون اشتراك
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  تعمل على <code className="bg-slate-950 px-1.5 py-0.5 rounded text-emerald-300" dir="ltr">web.whatsapp.com</code> فتقرأ قروبات الشركات وتلتقط الصور الثلاث (الاستمارة + العداد + القطع) والنص وترسلها لجمناي تلقائياً.
                </p>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
                  <p className="font-bold text-emerald-400">خطوات التثبيت مرة واحدة (30 ثانية):</p>
                  <ol className="list-decimal list-inside space-y-1 text-slate-300">
                    <li>افتح في متصفح Chrome العنوان: <code className="bg-slate-900 px-1.5 py-0.5 rounded text-sky-300 select-all" dir="ltr">chrome://extensions</code></li>
                    <li>فعّل خيار <strong>وضع المطور (Developer mode)</strong> أعلى الزاوية.</li>
                    <li>اضغط <strong>تحميل إضافة غير محزومة (Load unpacked)</strong> واختر مجلد:</li>
                  </ol>
                  <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg p-2" dir="ltr">
                    <code className="text-[11px] text-amber-300 flex-1 break-all select-all">
                      c:\Users\HP\Desktop\مشاريعي\سجل\chrome-extension
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText('c:\\Users\\HP\\Desktop\\مشاريعي\\سجل\\chrome-extension');
                        showToast('success', 'تم نسخ مسار مجلد الإضافة');
                      }}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-[11px] flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> نسخ
                    </button>
                  </div>
                </div>
              </div>

              {/* LOCAL QR LINKING CARD */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold flex items-center gap-2">
                    <QrCode className="w-5 h-5 text-emerald-400" />
                    <span>الربط المحلي عبر الويب (QR)</span>
                  </h2>
                  <button
                    onClick={pollWhatsAppStatus}
                    className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
                    title="تحديث الحالة"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>

                {!waState.serverReady && (
                  <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700 text-xs text-slate-300">
                    ملاحظة: ربط QR الشخصي يعمل عند التشغيل المحلي على جهازك (<code className="px-1 bg-slate-950 rounded">تشغيل_البرنامج.bat</code>)، أما على Vercel فيعمل الربط عبر <strong>Meta Cloud API</strong> بالأعلى.
                  </div>
                )}

              {waState.status === 'connected' ? (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-5 text-center space-y-3">
                  <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
                  <div>
                    <p className="text-base font-extrabold text-white">واتساب متصل ويعمل الآن!</p>
                    <p className="text-sm text-emerald-300 mt-1">
                      {waState.phoneInfo?.name} (+{waState.phoneInfo?.number})
                    </p>
                  </div>
                  <button
                    onClick={handleLogoutWhatsApp}
                    className="px-4 py-2 rounded-xl bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>تسجيل الخروج / تغيير الرقم</span>
                  </button>
                </div>
              ) : waState.status === 'qr' && waState.qrDataUrl ? (
                <div className="bg-white rounded-2xl p-5 text-center space-y-3">
                  <img
                    src={waState.qrDataUrl}
                    alt="WhatsApp QR Code"
                    className="w-60 h-60 mx-auto rounded-xl border border-slate-200"
                  />
                  <div className="text-slate-800 text-xs space-y-1 font-semibold">
                    <p className="font-extrabold text-sm text-emerald-700">امسح الرمز الآن من جوالك:</p>
                    <p>1. افتح واتساب في جوالك ⬅️ الإعدادات أو القائمة (⋮)</p>
                    <p>2. اختر &quot;الأجهزة المرتبطة&quot; ⬅️ &quot;ربط جهاز&quot;</p>
                    <p>3. وجّه الكاميرا نحو هذا الرمز</p>
                  </div>
                </div>
              ) : (
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-6 text-center space-y-4">
                  <p className="text-sm text-slate-300">
                    {waState.status === 'connecting'
                      ? 'جارٍ الاتصال بخوادم واتساب وتوليد رمز QR... انتظر ثوانٍ'
                      : 'اضغط على الزر أدناه لتوليد رمز QR وربط واتسابك فوراً.'}
                  </p>
                  {waState.lastError && <p className="text-xs text-rose-400">{waState.lastError}</p>}
                  <button
                    onClick={handleConnectWhatsApp}
                    disabled={waState.status === 'connecting'}
                    className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm"
                  >
                    {waState.status === 'connecting' ? 'جارٍ التوليد...' : 'تشغيل وتوليد رمز QR'}
                  </button>
                </div>
              )}

              {/* Connection Logs */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1 max-h-36 overflow-y-auto">
                <p className="text-[11px] font-bold text-slate-400">سجل الاتصال:</p>
                {waState.logs?.length === 0 ? (
                  <p className="text-[11px] text-slate-500">لا توجد أحداث بعد.</p>
                ) : (
                  waState.logs.map((l, idx) => (
                    <p key={idx} className="text-[11px] text-slate-300">
                      <span className="text-slate-500">[{l.time}]</span> {l.text}
                    </p>
                  ))
                )}
              </div>
              </div>
            </div>

            {/* GEMINI API KEY + TEST SIMULATOR + FIREBASE */}
            <div className="space-y-5">
              {/* Gemini API Key Form */}
              <form onSubmit={handleSaveSettings} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-amber-400" />
                  <span>إعدادات Gemini AI</span>
                </h2>
                <p className="text-xs text-slate-400">
                  الحالة الحالية: {settingsInfo.hasApiKey ? `مربوط (${settingsInfo.maskedKey})` : 'غير مضاف بعد (يعمل بالمحلل المحلي الاحتياطي)'}
                </p>

                <input
                  type="password"
                  placeholder="ألصق مفتاح Gemini API Key الجديد هنا (AIzaSy...)..."
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                />

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsInfo.autoAnalyze}
                    onChange={(e) => setSettingsInfo({ ...settingsInfo, autoAnalyze: e.target.checked })}
                    className="w-4 h-4 accent-emerald-500"
                  />
                  <span>قراءة وتحليل كل رسالة واردة تلقائياً فور وصولها</span>
                </label>

                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                >
                  حفظ إعدادات Gemini
                </button>
              </form>

              {/* Multi-Photo Vehicle Analyzer & Simulator */}
              <form onSubmit={handleSimulateMessage} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <Camera className="w-5 h-5 text-sky-400" />
                  <span>فحص سيارة بالصور والنص (الاستمارة + العداد + القطع)</span>
                </h2>
                <p className="text-xs text-slate-400">
                  ارفع صور السيارة (من الجوال أو الكمبيوتر) مع النص ليقرأها Gemini Vision ويطبق قواعدك ويرسل أي ملاحظة للدردشة الخاصة.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="اسم القروب / الشركة"
                    value={simGroupName}
                    onChange={(e) => setSimGroupName(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                  <input
                    type="text"
                    placeholder="اسم الفني / المرسل"
                    value={simSender}
                    onChange={(e) => setSimSender(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                </div>

                <label className="flex flex-col items-center justify-center gap-1.5 border-2 border-dashed border-slate-700 hover:border-emerald-500 rounded-xl p-4 cursor-pointer bg-slate-950/60 transition">
                  <Upload className="w-5 h-5 text-emerald-400" />
                  <span className="text-xs font-bold text-slate-200">اضغط لاختيار صور السيارة (الاستمارة، العداد، القطع)</span>
                  <span className="text-[11px] text-slate-500">يمكنك تحديد عدة صور معاً (حتى 6 صور)</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handlePhotoFilesSelected}
                    className="hidden"
                  />
                </label>

                {simPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {simPhotos.map((p, idx) => (
                      <div key={idx} className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-700">
                        <img src={p.base64} alt={p.name} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setSimPhotos((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute top-0.5 right-0.5 bg-slate-950/80 text-rose-400 rounded-full p-0.5"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <textarea
                  rows={2}
                  placeholder="النص تحت الصور (مثال: تم تغيير فحمات أمامية + زيت مكينة مع السيفون)..."
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs text-white outline-none focus:border-sky-500"
                />
                <button
                  type="submit"
                  disabled={simLoading || (!simText.trim() && simPhotos.length === 0)}
                  className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold"
                >
                  {simLoading ? 'جارٍ قراءة الصور وتطبيق القواعد...' : 'تحليل الصور والنص بـ Gemini Vision'}
                </button>
              </form>

              {/* Firebase Rules Info */}
              {firebaseError && (
                <div className="bg-rose-950/50 border border-rose-500/40 rounded-2xl p-4 text-xs space-y-2">
                  <p className="font-bold text-rose-300">تنبيه صلاحيات Firebase ({firebaseError}):</p>
                  <p className="text-slate-300">أضف مسار <code className="bg-slate-950 px-1 rounded">whatsapp_monitor</code> في قواعد Realtime Database:</p>
                  <pre className="bg-slate-950 p-2 rounded-lg text-emerald-300 overflow-x-auto" dir="ltr">
{`{
  "rules": {
    "whatsapp_monitor": {
      ".read": true,
      ".write": true
    }
  }
}`}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
