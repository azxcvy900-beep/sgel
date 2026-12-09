'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { ref, query, orderByChild, limitToLast, onValue, update } from 'firebase/database';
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
  X,
  Sun,
  Moon,
  Menu,
  SlidersHorizontal,
  Check,
  Inbox,
  Download,
  Store,
  ExternalLink
} from 'lucide-react';

const ORDER_STATUSES = ['مفتوح', 'جديد', 'قيد المتابعة', 'يحتاج تدخل', 'مكتمل', 'ملغي'];

function exportRowsToExcelCsv(filename, headers, rows) {
  const esc = (val) => {
    const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csvLines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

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
    gain.gain.setValueAtTime(0.1, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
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
  if (urgency === 'عاجل') {
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
  }
  if (urgency === 'متوسط') {
    return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
  }
  return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30';
}

function statusBadgeClass(status) {
  if (status === 'مكتمل') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
  }
  if (status === 'ملغي') {
    return 'bg-slate-100 text-slate-600 border-slate-300 line-through dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
  }
  if (status === 'يحتاج تدخل') {
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
  }
  if (status === 'مفتوح' || status === 'قيد المتابعة') {
    return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
  }
  return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30';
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

function renderInlineBold(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-extrabold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function FormattedChatContent({ text }) {
  const lines = String(text || '').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    // Detect Markdown Table block
    if (line.startsWith('|') && line.endsWith('|')) {
      const tableLines = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const rows = tableLines
        .filter((l) => !/^\|[\s\-:|]+\|$/.test(l))
        .map((l) =>
          l
            .slice(1, l.endsWith('|') ? -1 : undefined)
            .split('|')
            .map((cell) => cell.trim())
        );
      if (rows.length > 0) {
        blocks.push({ type: 'table', headers: rows[0], rows: rows.slice(1) });
      }
      continue;
    }

    // Collect regular paragraph / list lines
    const textLines = [];
    while (i < lines.length && !lines[i].trim().startsWith('|')) {
      textLines.push(lines[i]);
      i += 1;
    }
    const joined = textLines.join('\n').trim();
    if (joined) {
      blocks.push({ type: 'text', content: joined });
    }
  }

  return (
    <div className="space-y-2.5 text-[13.5px] leading-relaxed text-slate-800 dark:text-slate-100">
      {blocks.map((blk, idx) => {
        if (blk.type === 'table') {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70"
            >
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    {blk.headers.map((h, hi) => (
                      <th key={hi} className="py-2 px-3 font-extrabold whitespace-nowrap">
                        {renderInlineBold(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {blk.rows.map((row, ri) => (
                    <tr key={ri} className="hover:bg-white/70 dark:hover:bg-slate-800/40">
                      {row.map((cell, ci) => (
                        <td key={ci} className="py-2 px-3 text-slate-700 dark:text-slate-200">
                          {renderInlineBold(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        return (
          <div key={idx} className="space-y-1 whitespace-pre-line">
            {blk.content.split('\n').map((ln, li) => {
              const trimmed = ln.trim();
              if (!trimmed) return <div key={li} className="h-1" />;
              if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
                return (
                  <div key={li} className="flex items-start gap-2 pr-1">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold mt-0.5">•</span>
                    <span>{renderInlineBold(trimmed.slice(2))}</span>
                  </div>
                );
              }
              return <p key={li}>{renderInlineBold(ln)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}

export default function WhatsAppMonitorDashboard() {
  const [activeEmployee, setActiveEmployee] = useState('monitor'); // 'monitor' | 'negotiator'
  const [negotiatorUrl, setNegotiatorUrl] = useState('http://localhost:3001');
  const [negotiatorCustomUrl, setNegotiatorCustomUrl] = useState('');
  const [activeTab, setActiveTab] = useState('chat'); // 'chat' | 'vehicles' | 'operations' | 'branches' | 'setup'
  const [opsSubTab, setOpsSubTab] = useState('alerts'); // 'alerts' | 'orders' | 'messages'
  const [darkMode, setDarkMode] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showRulesDrawer, setShowRulesDrawer] = useState(false);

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

  // Settings & controls
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [settingsInfo, setSettingsInfo] = useState({
    hasApiKey: false,
    maskedKey: '',
    autoAnalyze: true,
    managerPhone: '',
    dailyReportEnabled: true,
    dailyReportHour: 21,
    fridayReportEnabled: true,
    fridayReportHour: 16,
    oilMinKm: 6500
  });
  const [reportSending, setReportSending] = useState('');
  const [branchSubTab, setBranchSubTab] = useState('summary'); // 'summary' | 'roles'
  const [groupRolesConfig, setGroupRolesConfig] = useState({
    dispatcherPhones: ['966539893200'],
    dispatcherName: 'مسؤول الطلبات',
    coordinatorPhones: [],
    groups: {}
  });
  const [dispatcherPhonesInput, setDispatcherPhonesInput] = useState('0539893200');
  const [coordinatorPhonesInput, setCoordinatorPhonesInput] = useState('');
  const [waJoinedGroups, setWaJoinedGroups] = useState([]);
  const [loadingWaGroups, setLoadingWaGroups] = useState(false);
  const [savingGroupRoles, setSavingGroupRoles] = useState(false);
  const [groupRolesSearch, setGroupRolesSearch] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [toast, setToast] = useState(null);

  // Filters & drafts
  const [orderStatusFilter, setOrderStatusFilter] = useState('الكل');
  const [orderBranchFilter, setOrderBranchFilter] = useState('الكل');
  const [opsSearch, setOpsSearch] = useState('');
  const [replyDrafts, setReplyDrafts] = useState({});
  const [sendingId, setSendingId] = useState(null);
  const [analyzingMsgId, setAnalyzingMsgId] = useState(null);

  // Multi-photo upload simulator state
  const [simGroupName, setSimGroupName] = useState('قروب صيانة شركة النخبة');
  const [simSender, setSimSender] = useState('أبو فهد');
  const [simPhone, setSimPhone] = useState('966501234567');
  const [simText, setSimText] = useState('');
  const [simPhotos, setSimPhotos] = useState([]);
  const [simLoading, setSimLoading] = useState(false);

  const prevOpenAlertsRef = useRef(0);

  // Theme init & persistence
  useEffect(() => {
    try {
      const saved = localStorage.getItem('raqeeb_theme');
      const isDark = saved === 'dark';
      setDarkMode(isDark);
      document.documentElement.classList.toggle('dark', isDark);
    } catch {}
  }, []);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('raqeeb_theme', next ? 'dark' : 'light');
    } catch {}
  };

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const data = await res.json();
        setSettingsInfo({
          hasApiKey: data.hasApiKey,
          maskedKey: data.maskedKey,
          autoAnalyze: data.autoAnalyze,
          managerPhone: data.managerPhone || '',
          dailyReportEnabled: data.dailyReportEnabled ?? true,
          dailyReportHour: data.dailyReportHour ?? 21,
          fridayReportEnabled: data.fridayReportEnabled ?? true,
          fridayReportHour: data.fridayReportHour ?? 16,
          oilMinKm: data.oilMinKm ?? 6500
        });
        if (Array.isArray(data.branches) && data.branches.length > 0) {
          setBranches(data.branches);
        }
      }
    } catch {}
  };

  const loadGroupRoles = async () => {
    try {
      const res = await fetch('/api/group-roles', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && data.config) {
          setGroupRolesConfig(data.config);
          setDispatcherPhonesInput((data.config.dispatcherPhones || []).join(', '));
          setCoordinatorPhonesInput((data.config.coordinatorPhones || []).join(', '));
        }
      }
    } catch {}
  };

  const handleFetchWaGroups = async () => {
    setLoadingWaGroups(true);
    try {
      const res = await fetch('/api/whatsapp/groups', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast('error', data.error || 'تعذر جلب القروبات — تأكد من اتصال واتساب محلياً');
        return;
      }
      const list = Array.isArray(data.groups) ? data.groups : [];
      setWaJoinedGroups(list);
      setGroupRolesConfig((prev) => {
        const nextGroups = { ...(prev.groups || {}) };
        for (const g of list) {
          if (!nextGroups[g.jid]) {
            nextGroups[g.jid] = {
              jid: g.jid,
              name: g.name || g.jid,
              city: g.name || '',
              supervisors: [
                { name: '', phone: '' },
                { name: '', phone: '' }
              ],
              requireThreePhotos: true,
              fridayReportEnabled: true,
              customNote: ''
            };
          } else if (!nextGroups[g.jid].name && g.name) {
            nextGroups[g.jid] = { ...nextGroups[g.jid], name: g.name };
          }
        }
        return { ...prev, groups: nextGroups };
      });
      showToast('success', `تم جلب ${list.length} قروب من واتساب بنجاح`);
    } catch {
      showToast('error', 'تعذر الاتصال بالسيرفر المحلي لجلب القروبات');
    } finally {
      setLoadingWaGroups(false);
    }
  };

  const updateGroupRoleField = (jid, patch) => {
    setGroupRolesConfig((prev) => ({
      ...prev,
      groups: {
        ...(prev.groups || {}),
        [jid]: {
          ...(prev.groups?.[jid] || {
            jid,
            name: jid,
            city: '',
            supervisors: [{ name: '', phone: '' }, { name: '', phone: '' }],
            requireThreePhotos: true,
            fridayReportEnabled: true,
            customNote: ''
          }),
          ...patch
        }
      }
    }));
  };

  const updateGroupSupervisor = (jid, idx, field, value) => {
    const curr = groupRolesConfig.groups?.[jid]?.supervisors || [];
    const nextSups = [
      { name: curr[0]?.name || '', phone: curr[0]?.phone || '' },
      { name: curr[1]?.name || '', phone: curr[1]?.phone || '' }
    ];
    nextSups[idx] = { ...nextSups[idx], [field]: value };
    updateGroupRoleField(jid, { supervisors: nextSups });
  };

  const handleSaveGroupRoles = async (e) => {
    if (e) e.preventDefault();
    setSavingGroupRoles(true);
    try {
      const splitPhones = (str) =>
        String(str || '')
          .split(/[\s,،\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      const payload = {
        ...groupRolesConfig,
        dispatcherPhones: splitPhones(dispatcherPhonesInput),
        coordinatorPhones: splitPhones(coordinatorPhonesInput)
      };
      const res = await fetch('/api/group-roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setGroupRolesConfig(data.config);
        setDispatcherPhonesInput((data.config.dispatcherPhones || []).join(', '));
        setCoordinatorPhonesInput((data.config.coordinatorPhones || []).join(', '));
        showToast('success', 'تم حفظ أدوار القروبات وصلاحيات الأطراف الثلاثة بنجاح');
      } else {
        showToast('error', data.error || 'فشل حفظ أدوار القروبات');
      }
    } catch {
      showToast('error', 'تعذر حفظ أدوار القروبات');
    } finally {
      setSavingGroupRoles(false);
    }
  };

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
    loadGroupRoles();
    pollWhatsAppStatus();
    const timer = setInterval(pollWhatsAppStatus, 3000);
    return () => clearInterval(timer);
  }, []);

  // Real-time bounded Firebase RTDB listeners (keeps dashboard fast as DB grows over 80 days)
  useEffect(() => {
    const onErr = (err) => {
      setFirebaseConnected(false);
      setFirebaseError(err?.message || 'تعذر الاتصال بقاعدة البيانات');
    };
    const markConnected = () => {
      setFirebaseConnected(true);
      setFirebaseError('');
    };

    const unsubs = [
      onValue(
        query(ref(rtdb, 'whatsapp_monitor/orders'), orderByChild('createdAt'), limitToLast(250)),
        (snap) => {
          markConnected();
          const val = snap.val();
          setOrders(val ? Object.values(val).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) : []);
        },
        onErr
      ),
      onValue(
        query(ref(rtdb, 'whatsapp_monitor/alerts'), orderByChild('createdAt'), limitToLast(150)),
        (snap) => {
          markConnected();
          const val = snap.val();
          setAlerts(val ? Object.values(val).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) : []);
        },
        onErr
      ),
      onValue(
        query(ref(rtdb, 'whatsapp_monitor/messages'), orderByChild('timestamp'), limitToLast(200)),
        (snap) => {
          markConnected();
          const val = snap.val();
          setFbMessages(val ? Object.values(val).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)) : []);
        },
        onErr
      ),
      onValue(
        query(ref(rtdb, 'whatsapp_monitor/vehicles'), orderByChild('createdAt'), limitToLast(250)),
        (snap) => {
          markConnected();
          const val = snap.val();
          setVehicles(val ? Object.values(val).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) : []);
        },
        onErr
      ),
      onValue(
        query(ref(rtdb, 'whatsapp_monitor/privateChat'), orderByChild('createdAt'), limitToLast(50)),
        (snap) => {
          markConnected();
          const val = snap.val();
          setPrivateChat(val ? Object.values(val).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)) : []);
        },
        onErr
      ),
      onValue(
        ref(rtdb, 'whatsapp_monitor/rules'),
        (snap) => {
          markConnected();
          const rulesVal = snap.val();
          if (rulesVal) {
            const rawList = rulesVal.items
              ? Array.isArray(rulesVal.items)
                ? rulesVal.items
                : Object.values(rulesVal.items)
              : [];
            setRulesContext({
              companySummary: rulesVal.companySummary || '',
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
        },
        onErr
      ),
      onValue(
        ref(rtdb, 'whatsapp_monitor/branches'),
        (snap) => {
          markConnected();
          const branchesVal = snap.val();
          if (Array.isArray(branchesVal) && branchesVal.length > 0) {
            setBranches(branchesVal);
          }
        },
        onErr
      )
    ];

    return () => {
      unsubs.forEach((unsub) => {
        try { unsub(); } catch {}
      });
    };
  }, []);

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
  const openOrders = useMemo(() => orders.filter((o) => o.status !== 'مكتمل' && o.status !== 'ملغي'), [orders]);
  const openPrivateNotices = useMemo(
    () => privateChat.filter((m) => (m.type === 'alert' || m.type === 'incoming') && !m.resolved),
    [privateChat]
  );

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
          autoAnalyze: settingsInfo.autoAnalyze,
          managerPhone: settingsInfo.managerPhone,
          dailyReportEnabled: settingsInfo.dailyReportEnabled,
          dailyReportHour: Number(settingsInfo.dailyReportHour),
          fridayReportEnabled: settingsInfo.fridayReportEnabled,
          fridayReportHour: Number(settingsInfo.fridayReportHour),
          oilMinKm: Number(settingsInfo.oilMinKm)
        })
      });
      const data = await res.json();
      if (res.ok) {
        setSettingsInfo({
          hasApiKey: data.hasApiKey,
          maskedKey: data.maskedKey,
          autoAnalyze: data.autoAnalyze,
          managerPhone: data.managerPhone || '',
          dailyReportEnabled: data.dailyReportEnabled ?? true,
          dailyReportHour: data.dailyReportHour ?? 21,
          fridayReportEnabled: data.fridayReportEnabled ?? true,
          fridayReportHour: data.fridayReportHour ?? 16,
          oilMinKm: data.oilMinKm ?? 6500
        });
        setApiKeyInput('');
        showToast('success', 'تم حفظ الإعدادات وإعدادات الموظف الذكي بنجاح');
      } else {
        showToast('error', data.error || 'فشل حفظ الإعدادات');
      }
    } catch {
      showToast('error', 'تعذر حفظ الإعدادات');
    }
  };

  const handleRunReport = async (type) => {
    setReportSending(type);
    try {
      const res = await fetch('/api/reports/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        if (type === 'friday') {
          showToast('success', data.message || `تم إرسال تذكير الطلبات المفتوحة إلى ${data.sentGroups} قروب.`);
        } else {
          showToast('success', `تم إرسال الملخص اليومي إلى واتساب المدير (${data.managerPhone}).`);
        }
      } else {
        showToast('error', data.error || 'تعذر إرسال التقرير');
      }
    } catch {
      showToast('error', 'تعذر الاتصال بالخادم لإرسال التقرير');
    } finally {
      setReportSending('');
    }
  };

  const handleExportVehiclesExcel = () => {
    const today = new Date().toISOString().slice(0, 10);
    const headers = [
      'التاريخ',
      'الفرع / القروب',
      'المرسل',
      'رقم اللوحة',
      'رقم الهيكل',
      'نوع السيارة',
      'قراءة العداد (كم)',
      'القطع / الخدمة',
      'الاستمارة',
      'العداد',
      'القطع',
      'الحالة والملاحظات'
    ];
    const rows = filteredVehicles.map((v) => [
      v.createdAt ? new Date(v.createdAt).toLocaleString('ar-SA') : '',
      v.branchName || v.chatName || '',
      v.senderName || '',
      v.plateNumber || '',
      v.vinNumber || '',
      v.carModel || '',
      v.odometerKm ?? '',
      (v.partsChanged || []).join(' - ') || (v.rawMessage || '').slice(0, 120),
      v.photosDetected?.istimara ? 'نعم' : 'لا',
      v.photosDetected?.odometer ? 'نعم' : 'لا',
      v.photosDetected?.parts ? 'نعم' : 'لا',
      v.observationMessage || ((v.missingItems || []).length > 0 ? `نواقص: ${v.missingItems.join('، ')}` : 'سليم ومكتمل')
    ]);
    exportRowsToExcelCsv(`سجل_المركبات_${today}.csv`, headers, rows);
    showToast('success', `تم تصدير ${rows.length} سجل مركبة إلى Excel`);
  };

  const handleExportOrdersExcel = () => {
    const today = new Date().toISOString().slice(0, 10);
    const headers = [
      'تاريخ الطلب',
      'الفرع / القروب',
      'المرسل',
      'رقم اللوحة',
      'رقم الهيكل',
      'نوع السيارة',
      'المتطلبات / الخدمة',
      'الحالة',
      'تاريخ الإغلاق'
    ];
    const rows = filteredOrders.map((o) => [
      o.createdAt ? new Date(o.createdAt).toLocaleString('ar-SA') : '',
      o.branchName || o.customerName || '',
      o.phone || '',
      o.plateNumber || '',
      o.vinNumber || '',
      o.carModel || '',
      o.itemsSummary || o.rawMessage || '',
      o.status || 'مفتوح',
      o.closedAt ? new Date(o.closedAt).toLocaleString('ar-SA') : ''
    ]);
    exportRowsToExcelCsv(`سجل_الطلبات_${today}.csv`, headers, rows);
    showToast('success', `تم تصدير ${rows.length} طلب إلى Excel`);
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
    if (!window.confirm(`حذف "${name}" من القائمة؟`)) return;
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
          showToast('success', `تم التنفيذ: ${data.appliedChanges[0]}`);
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

  const handleClearPrivateChat = async () => {
    if (privateChat.length === 0) return;
    if (!window.confirm('هل تريد مسح رسائل المحادثة لتوفير مساحة؟ (جميع القواعد والتعليمات ستبقى محفوظة في قاعدة البيانات)')) {
      return;
    }
    try {
      const res = await fetch('/api/private-chat', { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        setPrivateChat([]);
        showToast('success', 'تم مسح المحادثة مع بقاء جميع القواعد محفوظة');
      } else {
        showToast('error', 'تعذر مسح المحادثة');
      }
    } catch {
      showToast('error', 'فشل الاتصال بالخادم');
    }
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
            ? `تم الفحص — أُرسلت ملاحظة جديدة إلى الدردشة الخاصة!`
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
      const matchBranch =
        vehicleBranchFilter === 'الكل' || (v.branchName || v.chatName || 'غير محدد') === vehicleBranchFilter;
      if (!matchBranch) return false;
      if (!q) return true;
      const hay = [v.plateNumber, v.vinNumber, v.carModel, v.branchName, v.chatName, ...(v.partsChanged || []), v.rawMessage]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [vehicles, vehicleBranchFilter, vehicleSearch]);

  const filteredOrders = useMemo(() => {
    const q = opsSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const matchStatus = orderStatusFilter === 'الكل' || o.status === orderStatusFilter;
      const matchBranch = orderBranchFilter === 'الكل' || (o.branchName || 'غير محدد') === orderBranchFilter;
      if (!matchStatus || !matchBranch) return false;
      if (!q) return true;
      const hay = [o.plateNumber, o.vinNumber, o.carModel, o.itemsSummary, o.rawMessage, o.customerName, o.branchName]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [orders, orderStatusFilter, orderBranchFilter, opsSearch]);

  const filteredMessages = useMemo(() => {
    const q = opsSearch.trim().toLowerCase();
    if (!q) return allMessages;
    return allMessages.filter((m) => {
      const hay = [
        m.text,
        m.chatName,
        m.senderName,
        m.phone,
        m.analysis?.plateNumber,
        m.analysis?.vinNumber,
        m.analysis?.itemsSummary
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allMessages, opsSearch]);

  const branchSummaries = useMemo(() => {
    const names = [...branches];
    if (
      orders.some((o) => !o.branchName || o.branchName === 'غير محدد') ||
      alerts.some((a) => !a.branchName || a.branchName === 'غير محدد')
    ) {
      if (!names.includes('غير محدد')) names.push('غير محدد');
    }
    return names.map((name) => {
      const bOrders = orders.filter((o) => (o.branchName || 'غير محدد') === name);
      const bVehicles = vehicles.filter((v) => (v.branchName || v.chatName || 'غير محدد') === name);
      const bAlerts = openAlerts.filter((a) => (a.branchName || 'غير محدد') === name);
      return {
        name,
        totalOrders: bOrders.length,
        openOrders: bOrders.filter((o) => o.status !== 'مكتمل' && o.status !== 'ملغي').length,
        vehicleCount: bVehicles.length,
        openAlerts: bAlerts.length
      };
    });
  }, [branches, orders, vehicles, openAlerts, alerts]);

  const navItems = [
    {
      id: 'chat',
      label: 'الدردشة مع جمناي',
      icon: Bot,
      badge: openPrivateNotices.length,
      badgeTone: 'rose'
    },
    {
      id: 'vehicles',
      label: 'سجل السيارات',
      icon: Car,
      badge: vehicles.length,
      badgeTone: 'neutral'
    },
    {
      id: 'operations',
      label: 'التنبيهات والطلبات',
      icon: Bell,
      badge: openAlerts.length + openOrders.length,
      badgeTone: openAlerts.length > 0 ? 'amber' : 'neutral'
    },
    {
      id: 'branches',
      label: 'القروبات والأدوار',
      icon: Building2,
      badge: Object.keys(groupRolesConfig.groups || {}).length || branches.length,
      badgeTone: 'neutral'
    },
    {
      id: 'setup',
      label: 'الإعدادات والربط',
      icon: SlidersHorizontal,
      badge: 0,
      badgeTone: 'neutral'
    }
  ];

  const selectTab = (id) => {
    setActiveEmployee('monitor');
    setActiveTab(id);
    setMobileNavOpen(false);
  };

  useEffect(() => {
    try {
      const host = window.location.hostname;
      const local = host === 'localhost' || host === '127.0.0.1';
      const savedRemote = window.localStorage.getItem('negotiator_portal_url') || '';
      if (savedRemote) setNegotiatorCustomUrl(savedRemote);
      if (local) {
        setNegotiatorUrl(`${window.location.protocol}//${host}:3001`);
      } else {
        setNegotiatorUrl(savedRemote);
      }
    } catch {}
  }, []);

  const switchEmployee = (emp) => {
    setActiveEmployee(emp);
    setMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900 dark:bg-[#0b1120] dark:text-slate-100">
      {/* MOBILE HEADER */}
      <header className="lg:hidden sticky top-0 z-40 h-14 px-4 flex items-center justify-between bg-white/90 dark:bg-[#111827]/90 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            aria-label="فتح القائمة"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="font-extrabold text-sm">رقيب الصيانة الذكي</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => switchEmployee(activeEmployee === 'monitor' ? 'negotiator' : 'monitor')}
            className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 border border-slate-200 dark:border-slate-700"
          >
            {activeEmployee === 'monitor' ? 'تبديل: مفاوض القطع' : 'تبديل: رقيب الصيانة'}
          </button>
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              waState.status === 'connected' ? 'bg-emerald-500' : 'bg-amber-400'
            }`}
            title={waState.status === 'connected' ? 'واتساب متصل' : 'واتساب غير متصل'}
          />
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
            title={darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* MOBILE BACKDROP */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* RIGHT SIDEBAR (FIXED ON DESKTOP, DRAWER ON MOBILE) */}
      <aside
        className={`fixed lg:sticky top-0 right-0 z-50 h-screen w-64 shrink-0 flex flex-col justify-between bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
                  رقيب الصيانة
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">مراقب قروبات السيارات</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Employee Switcher (Separate Systems in One Window) */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => switchEmployee('monitor')}
              className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition ${
                activeEmployee === 'monitor'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
              }`}
            >
              <Car className="w-3.5 h-3.5" />
              <span>رقيب الصيانة</span>
            </button>
            <button
              type="button"
              onClick={() => switchEmployee('negotiator')}
              className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition ${
                activeEmployee === 'negotiator'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>مفاوض القطع</span>
            </button>
          </div>

          {activeEmployee === 'monitor' ? (
            /* Nav Links */
            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[13px] transition ${
                      isActive
                        ? 'bg-emerald-50 text-emerald-700 font-bold dark:bg-emerald-500/15 dark:text-emerald-300'
                        : 'text-slate-600 hover:bg-slate-100 font-medium dark:text-slate-300 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className={`w-4 h-4 ${isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`} />
                      <span>{item.label}</span>
                    </span>
                    {item.badge > 0 && (
                      <span
                        className={`px-2 py-0.5 text-[11px] rounded-full font-bold ${
                          item.badgeTone === 'rose'
                            ? 'bg-rose-500 text-white'
                            : item.badgeTone === 'amber'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          ) : (
            <div className="space-y-3 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 text-xs">
              <div className="font-bold text-indigo-800 dark:text-indigo-200 flex items-center gap-1.5">
                <Store className="w-4 h-4" />
                <span>موظف تسعير ومفاوضة القطع</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                يعمل في نظام مستقل كلياً عن قروبات الصيانة (منفذ 3001 وبيانات وجلسة واتساب منفصلة).
              </p>
              {negotiatorUrl && (
                <a
                  href={negotiatorUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>فتح في نافذة مستقلة</span>
                </a>
              )}
            </div>
          )}
        </div>

        {/* Bottom Status & Preferences */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          {/* Status Summary */}
          <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3 space-y-2 text-[11px]">
            <button
              type="button"
              onClick={() => selectTab('setup')}
              className="w-full flex items-center justify-between text-right hover:opacity-80"
            >
              <span className="text-slate-500 dark:text-slate-400">واتساب</span>
              <span
                className={`font-bold flex items-center gap-1.5 ${
                  waState.status === 'connected'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    waState.status === 'connected' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {waState.status === 'connected'
                  ? `+${waState.phoneInfo?.number || 'متصل'}`
                  : 'غير مربوط'}
              </span>
            </button>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">المزامنة</span>
              <span
                className={`font-semibold flex items-center gap-1.5 ${
                  firebaseConnected ? 'text-sky-600 dark:text-sky-400' : 'text-slate-400'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${firebaseConnected ? 'bg-sky-500' : 'bg-slate-400'}`} />
                {firebaseConnected ? 'متصل' : 'غير متصل'}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">القواعد الفعالة</span>
              <span className="font-bold text-slate-700 dark:text-slate-200">{rulesContext.items?.length || 0}</span>
            </div>
          </div>

          {/* Theme + Sound Row */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex-1 py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 transition"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
              <span>{darkMode ? 'نهاري' : 'ليلي'}</span>
            </button>

            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition"
              title={soundEnabled ? 'كتم الصوت' : 'تفعيل الصوت'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>
          </div>
        </div>
      </aside>

      {/* TOAST */}
      {toast && (
        <div
          className={`fixed bottom-5 left-5 z-50 px-4 py-3 rounded-xl border shadow-lg text-xs font-bold flex items-center gap-2 ${
            toast.type === 'error'
              ? 'bg-white border-rose-300 text-rose-700 dark:bg-rose-950 dark:border-rose-600 dark:text-rose-200'
              : 'bg-white border-emerald-300 text-emerald-700 dark:bg-emerald-950 dark:border-emerald-600 dark:text-emerald-200'
          }`}
        >
          {toast.type === 'error' ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* MAIN WORKSPACE */}
      <main className="flex-1 min-w-0 flex flex-col">
        {activeEmployee === 'negotiator' ? (
          negotiatorUrl ? (
            <iframe
              src={negotiatorUrl}
              title="مفاوض القطع الذكي"
              className="w-full h-[calc(100vh-3.5rem)] lg:h-screen border-0 bg-slate-50 dark:bg-slate-950"
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-center shadow-sm">
                <Store className="w-10 h-10 text-indigo-600 mx-auto" />
                <h2 className="font-bold text-base">مفاوض القطع الذكي يعمل محلياً على جهازك</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  افتح البرنامج من سطح المكتب على جهازك للوصول المباشر على <code dir="ltr">http://localhost:3001</code>، أو ألصق رابط النشر السحابي لـ مفاوض القطع إن رفعته على Vercel:
                </p>
                <div className="flex gap-2">
                  <input
                    dir="ltr"
                    value={negotiatorCustomUrl}
                    onChange={(e) => setNegotiatorCustomUrl(e.target.value)}
                    placeholder="https://your-negotiator.vercel.app"
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = negotiatorCustomUrl.trim();
                      if (!clean) return;
                      try {
                        window.localStorage.setItem('negotiator_portal_url', clean);
                      } catch {}
                      setNegotiatorUrl(clean);
                    }}
                    className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                  >
                    حفظ
                  </button>
                </div>
              </div>
            </div>
          )
        ) : (
          <>
        {/* VIEW 1: FULL-HEIGHT PRIVATE GEMINI CHAT */}
        {activeTab === 'chat' && (
          <div className="flex-1 flex h-[calc(100vh-3.5rem)] lg:h-screen overflow-hidden relative">
            {/* Chat Column */}
            <div className="flex-1 flex flex-col min-w-0">
              {/* Minimal Top Bar */}
              <div className="h-14 px-5 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#111827]/80 backdrop-blur flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">المساعد الخاص جمناي</h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:block">
                      ينبهك بأي ملاحظة أو رسالة واردة وينفذ قواعدك والردود الفورية
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {privateChat.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearPrivateChat}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 dark:bg-slate-800 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 text-slate-600 dark:text-slate-300 text-xs font-bold flex items-center gap-1.5 transition"
                      title="مسح المحادثة لتوفير مساحة مع بقاء القواعد محفوظة"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">مسح المحادثة</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowRulesDrawer(!showRulesDrawer)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                      showRulesDrawer
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>القواعد ({rulesContext.items?.length || 0})</span>
                  </button>
                </div>
              </div>

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
                <div className="max-w-3xl mx-auto space-y-4">
                  {privateChat.length === 0 ? (
                    <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4 my-8 shadow-sm">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                        <Bot className="w-6 h-6" />
                      </div>
                      <div className="space-y-1.5 max-w-md mx-auto">
                        <h3 className="font-extrabold text-slate-900 dark:text-white text-base">مرحباً بك في الدردشة الخاصة</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          اشرح لي هنا طبيعة عملك والقواعد التي تهمك في قروبات السيارات والصور، وسأنبهك فوراً عند وصول أي رسالة أو ملاحظة غريبة.
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-center gap-2 pt-2">
                        {[
                          'وش القواعد اللي تشتغل عليها حالياً؟',
                          'هل في أي طلبات أو ملاحظات جديدة؟',
                          'أضف قاعدة: أي تغيير بطارية يحتاج صورة فاتورة الضمان'
                        ].map((prompt, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSendPrivateChat(null, prompt)}
                            className="px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition"
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    privateChat.map((m) => {
                      if (m.role === 'user') {
                        return (
                          <div key={m.id} className="flex justify-start">
                            <div className="max-w-[82%] bg-emerald-600 text-white rounded-2xl rounded-tr-sm px-4 py-3 shadow-sm space-y-1">
                              <p className="text-[13.5px] leading-relaxed whitespace-pre-line">{m.text}</p>
                              <p className="text-[10px] text-emerald-100/80 text-left">{formatTime(m.createdAt)}</p>
                            </div>
                          </div>
                        );
                      }

                      if (m.type === 'alert' || m.type === 'incoming') {
                        const isIncomingInfo = m.type === 'incoming';
                        const isCritical = !isIncomingInfo && m.severity === 'critical';
                        const stripeClass = isIncomingInfo
                          ? 'border-r-4 border-r-sky-500'
                          : isCritical
                          ? 'border-r-4 border-r-rose-500'
                          : 'border-r-4 border-r-amber-500';

                        return (
                          <div key={m.id} className="flex justify-end">
                            <div
                              className={`w-full max-w-[92%] sm:max-w-[85%] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm space-y-2.5 ${stripeClass} ${
                                m.resolved ? 'opacity-65' : ''
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold flex items-center gap-1 ${
                                      isIncomingInfo
                                        ? 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                                        : isCritical
                                        ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                                        : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                                    }`}
                                  >
                                    <ShieldAlert className="w-3 h-3" />
                                    {isIncomingInfo ? 'رسالة واردة' : isCritical ? 'تنبيه حرج' : 'ملاحظة'}
                                  </span>

                                  {m.branchName && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 text-[11px] font-semibold">
                                      {m.branchName}
                                    </span>
                                  )}
                                  {m.plateNumber && (
                                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 text-[11px] font-bold">
                                      {m.plateNumber}
                                    </span>
                                  )}
                                  {m.odometerKm != null && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 text-[11px]">
                                      {m.odometerKm.toLocaleString('en-US')} كم
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-slate-400">{formatTime(m.createdAt)}</span>
                              </div>

                              {m.title && (
                                <p className="text-[13.5px] font-extrabold text-slate-900 dark:text-white">{m.title}</p>
                              )}
                              <FormattedChatContent text={m.text} />

                              {Array.isArray(m.missingItems) && m.missingItems.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {m.missingItems.map((miss, idx) => (
                                    <span
                                      key={idx}
                                      className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 text-[11px] font-medium"
                                    >
                                      ناقص: {miss}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {m.autoRepliedOnWhatsApp && (
                                <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                                  ✓ تم تنبيه المرسل تلقائياً على واتساب: &quot;{m.autoReplySentText || m.suggestedReply}&quot;
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setChatInput(
                                      `بخصوص (${m.plateNumber || m.branchName || m.title}): `
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition"
                                >
                                  مناقشة / أمر بالرد
                                </button>
                                {!m.resolved && (
                                  <button
                                    type="button"
                                    onClick={() => handleResolvePrivateNotice(m.id)}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 transition"
                                  >
                                    ✓ تمت المراجعة
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      }

                      // Normal Gemini Assistant Bubble
                      return (
                        <div key={m.id} className="flex justify-end">
                          <div className="max-w-[85%] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm space-y-2">
                            <div className="flex items-center justify-between gap-4 text-[11px] text-slate-400">
                              <span className="flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                                <Sparkles className="w-3 h-3" /> جمناي
                              </span>
                              <span>{formatTime(m.createdAt)}</span>
                            </div>
                            <FormattedChatContent text={m.text} />
                            {Array.isArray(m.appliedChanges) && m.appliedChanges.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {m.appliedChanges.map((ch, idx) => (
                                  <span
                                    key={idx}
                                    className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 text-[11px] font-bold"
                                  >
                                    ✓ {ch}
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
              </div>

              {/* Floating Input Composer */}
              <div className="px-4 sm:px-6 pb-4 pt-2 bg-gradient-to-t from-slate-50 via-slate-50 to-transparent dark:from-[#0b1120] dark:via-[#0b1120] shrink-0">
                <form
                  onSubmit={handleSendPrivateChat}
                  className="max-w-3xl mx-auto flex items-center gap-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl p-1.5 shadow-sm focus-within:border-emerald-500 transition"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="اكتب لجمناي: اشرح قاعدة جديدة، اسأله عن سيارة، أو قل له رد على فلان..."
                    className="flex-1 bg-transparent px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
                  />
                  <button
                    type="submit"
                    disabled={chatSending || !chatInput.trim()}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 transition"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{chatSending ? 'يرسل...' : 'إرسال'}</span>
                  </button>
                </form>
              </div>
            </div>

            {/* COLLAPSIBLE RULES DRAWER */}
            {showRulesDrawer && (
              <div className="w-80 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col h-full absolute left-0 top-0 bottom-0 z-30 lg:static shadow-xl lg:shadow-none">
                <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>القواعد المحفوظة ({rulesContext.items?.length || 0})</span>
                  </h3>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowAddRuleBox(!showAddRuleBox)}
                      className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> إضافة
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRulesDrawer(false)}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {rulesContext.companySummary && (
                    <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1">
                      <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">ملخص طبيعة العمل:</p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                        {rulesContext.companySummary}
                      </p>
                    </div>
                  )}

                  {showAddRuleBox && (
                    <form
                      onSubmit={handleManualAddRule}
                      className="bg-slate-50 dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 rounded-xl p-3 space-y-2"
                    >
                      <input
                        type="text"
                        placeholder="عنوان القاعدة"
                        value={newRuleTitle}
                        onChange={(e) => setNewRuleTitle(e.target.value)}
                        className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                      />
                      <textarea
                        rows={2}
                        placeholder="تفاصيل القاعدة..."
                        value={newRuleDetail}
                        onChange={(e) => setNewRuleDetail(e.target.value)}
                        className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs outline-none"
                      />
                      <button
                        type="submit"
                        className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                      >
                        حفظ القاعدة
                      </button>
                    </form>
                  )}

                  {(rulesContext.items || []).map((rule) => (
                    <div
                      key={rule.id}
                      className="bg-slate-50/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{rule.title}</p>
                        <button
                          type="button"
                          onClick={() => handleDeleteRule(rule.id)}
                          className="text-slate-400 hover:text-rose-500 p-0.5"
                          title="حذف القاعدة"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{rule.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* VIEW 2: VEHICLES TABLE & CARDS */}
        {activeTab === 'vehicles' && (
          <div className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">سجل السيارات والصيانة</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تحليل تلقائي للاستمارة والعداد والقطع من قروبات الشركات ({filteredVehicles.length} سجل)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="بحث باللوحة أو القطعة..."
                    value={vehicleSearch}
                    onChange={(e) => setVehicleSearch(e.target.value)}
                    className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl pr-9 pl-3 py-2 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
                <select
                  value={vehicleBranchFilter}
                  onChange={(e) => setVehicleBranchFilter(e.target.value)}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none"
                >
                  <option value="الكل">كل الشركات / القروبات</option>
                  {Array.from(
                    new Set([...branches, ...vehicles.map((v) => v.branchName || v.chatName).filter(Boolean)])
                  ).map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportVehiclesExcel}
                  disabled={filteredVehicles.length === 0}
                  className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 hover:border-emerald-500 disabled:opacity-40 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 shadow-sm"
                >
                  <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>تصدير Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectTab('setup')}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                >
                  <Camera className="w-4 h-4" />
                  <span>فحص سيارة</span>
                </button>
              </div>
            </div>

            {filteredVehicles.length === 0 ? (
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center space-y-2 shadow-sm">
                <Car className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="font-bold text-slate-700 dark:text-slate-200 text-sm">لا توجد سجلات سيارات مطابقة</p>
                <p className="text-xs text-slate-400">عند وصول صور سيارة على واتساب أو فحصها يدوياً ستظهر هنا منظمة.</p>
              </div>
            ) : (
              <>
                {/* Desktop Executive Table */}
                <div className="hidden md:block bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-3 px-4 font-bold">السيارة واللوحة</th>
                          <th className="py-3 px-4 font-bold">الشركة / القروب</th>
                          <th className="py-3 px-4 font-bold">العداد</th>
                          <th className="py-3 px-4 font-bold">اكتمال الصور الـ 3</th>
                          <th className="py-3 px-4 font-bold">القطع / الملاحظة</th>
                          <th className="py-3 px-4 font-bold">الوقت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredVehicles.map((v) => (
                          <tr key={v.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition">
                            <td className="py-3.5 px-4">
                              <p className="font-bold text-slate-900 dark:text-white">{v.carModel || 'سيارة'}</p>
                              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-[11px]">
                                  {v.plateNumber || 'بدون لوحة'}
                                </span>
                                {v.vinNumber && (
                                  <span className="inline-block px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono text-[10px]">
                                    {v.vinNumber}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                              {v.branchName || v.chatName || 'غير محدد'}
                            </td>
                            <td className="py-3.5 px-4 font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap">
                              {v.odometerKm != null ? `${Number(v.odometerKm).toLocaleString('en-US')} كم` : '—'}
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-1">
                                {[
                                  { ok: v.photosDetected?.istimara, label: 'استمارة' },
                                  { ok: v.photosDetected?.odometer, label: 'عداد' },
                                  { ok: v.photosDetected?.parts, label: 'قطع' }
                                ].map((p, i) => (
                                  <span
                                    key={i}
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-0.5 border ${
                                      p.ok
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                                        : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
                                    }`}
                                  >
                                    {p.ok ? <Check className="w-2.5 h-2.5" /> : <X className="w-2.5 h-2.5" />}
                                    {p.label}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 max-w-xs space-y-1">
                              {Array.isArray(v.partsChanged) && v.partsChanged.length > 0 && (
                                <p className="text-slate-700 dark:text-slate-200 font-medium">
                                  {v.partsChanged.join(' • ')}
                                </p>
                              )}
                              {v.hasObservationOrAnomaly && v.observationMessage && (
                                <p className="text-[11px] text-amber-700 dark:text-amber-300 line-clamp-2">
                                  ⚠️ {v.observationMessage}
                                </p>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-slate-400 whitespace-nowrap">{formatTime(v.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Mobile Cards */}
                <div className="grid grid-cols-1 gap-3 md:hidden">
                  {filteredVehicles.map((v) => (
                    <div
                      key={v.id}
                      className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5 shadow-sm"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="font-extrabold text-sm text-slate-900 dark:text-white">{v.carModel || 'سيارة'}</p>
                          <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">{v.plateNumber || 'بدون لوحة'}</p>
                        </div>
                        <span className="text-[11px] text-slate-400">{formatTime(v.createdAt)}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>{v.branchName || v.chatName}</span>
                        <span className="font-bold text-sky-600 dark:text-sky-400">
                          {v.odometerKm != null ? `${Number(v.odometerKm).toLocaleString('en-US')} كم` : '—'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] font-bold">
                        {[
                          { ok: v.photosDetected?.istimara, label: 'الاستمارة' },
                          { ok: v.photosDetected?.odometer, label: 'العداد' },
                          { ok: v.photosDetected?.parts, label: 'القطع' }
                        ].map((p, i) => (
                          <div
                            key={i}
                            className={`py-1 rounded-lg border ${
                              p.ok
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                                : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
                            }`}
                          >
                            {p.ok ? '✓' : '✕'} {p.label}
                          </div>
                        ))}
                      </div>
                      {v.hasObservationOrAnomaly && v.observationMessage && (
                        <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 p-2 rounded-xl">
                          ⚠️ {v.observationMessage}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* VIEW 3: UNIFIED OPERATIONS (ALERTS, ORDERS, LIVE MESSAGES) */}
        {activeTab === 'operations' && (
          <div className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">التنبيهات والطلبات</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">متابعة تنبيهات الردود، الطلبات المفتوحة، وسجل الرسائل</p>
              </div>

              {/* Clean Segmented Control */}
              <div className="inline-flex bg-slate-200/70 dark:bg-slate-800 p-1 rounded-xl gap-1">
                {[
                  { id: 'alerts', label: `التنبيهات (${openAlerts.length})` },
                  { id: 'orders', label: `الطلبات (${orders.length})` },
                  { id: 'messages', label: `الرسائل (${allMessages.length})` }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setOpsSubTab(t.id)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                      opsSubTab === t.id
                        ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {opsSubTab === 'alerts' && (
              <div className="space-y-3">
                {openAlerts.length === 0 ? (
                  <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-slate-400 shadow-sm">
                    <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto mb-2" />
                    <p className="font-bold text-slate-700 dark:text-slate-200 text-sm">لا توجد تنبيهات معلقة</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {openAlerts.map((alert) => (
                      <div
                        key={alert.id}
                        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${urgencyBadgeClass(alert.urgency)}`}>
                                {alert.urgency}
                              </span>
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                {alert.branchName || 'غير محدد'}
                              </span>
                            </div>
                            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white pt-1">{alert.title}</h3>
                            <p className="text-xs text-slate-600 dark:text-slate-300">{alert.reason}</p>
                            {alert.phone && (
                              <p className="text-[11px] text-slate-400 flex items-center gap-1">
                                <Phone className="w-3 h-3" /> {alert.phone} • {formatTime(alert.createdAt)}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleResolveAlert(alert.id)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300"
                          >
                            ✓ إغلاق
                          </button>
                        </div>

                        <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                          <textarea
                            rows={2}
                            className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs outline-none focus:border-emerald-500"
                            value={replyDrafts[alert.id] ?? alert.suggestedReply ?? ''}
                            onChange={(e) => setReplyDrafts({ ...replyDrafts, [alert.id]: e.target.value })}
                          />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => handleSendWhatsAppReply(alert.id, alert.chatJid || alert.phone, alert.suggestedReply, 'alert')}
                              disabled={sendingId === alert.id || waState.status !== 'connected'}
                              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5"
                            >
                              <Send className="w-3 h-3" />
                              <span>{sendingId === alert.id ? 'يرسل...' : 'إرسال عبر واتساب'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {opsSubTab === 'orders' && (
              <div className="space-y-4">
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {['الكل', ...ORDER_STATUSES].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setOrderStatusFilter(st)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold ${
                          orderStatusFilter === st
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
                      <input
                        type="text"
                        placeholder="بحث بالهيكل أو اللوحة أو الطلب..."
                        value={opsSearch}
                        onChange={(e) => setOpsSearch(e.target.value)}
                        className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg pr-8 pl-3 py-1.5 text-xs outline-none focus:border-emerald-500"
                      />
                    </div>
                    <select
                      value={orderBranchFilter}
                      onChange={(e) => setOrderBranchFilter(e.target.value)}
                      className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs font-bold outline-none"
                    >
                      <option value="الكل">كل الفروع</option>
                      {branches.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                      <option value="غير محدد">غير محدد</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleExportOrdersExcel}
                      disabled={filteredOrders.length === 0}
                      className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 disabled:opacity-40 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-600" />
                      <span>تصدير Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunReport('friday')}
                      disabled={reportSending === 'friday'}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{reportSending === 'friday' ? 'يرسل...' : 'تذكير المفتوحة'}</span>
                    </button>
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-slate-400 shadow-sm">
                    لا توجد طلبات مطابقة.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredOrders.map((ord) => (
                      <div key={ord.id} className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${statusBadgeClass(ord.status)}`}>
                                {ord.status}
                              </span>
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${urgencyBadgeClass(ord.urgency)}`}>
                                {ord.urgency}
                              </span>
                            </div>
                            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white mt-2">{ord.customerName}</h3>
                            <p className="text-[11px] text-slate-400">{ord.phone} • {formatTime(ord.createdAt)}</p>
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <select
                              value={ord.status || 'جديد'}
                              onChange={(e) => handleOrderUpdate(ord.id, { status: e.target.value })}
                              className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold outline-none"
                            >
                              {ORDER_STATUSES.map((st) => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                            <select
                              value={ord.branchName || 'غير محدد'}
                              onChange={(e) => handleOrderUpdate(ord.id, { branchName: e.target.value })}
                              className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 outline-none"
                            >
                              {branches.map((b) => (
                                <option key={b} value={b}>{b}</option>
                              ))}
                              <option value="غير محدد">غير محدد</option>
                            </select>
                          </div>
                        </div>

                        <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1.5">
                          {(ord.plateNumber || ord.vinNumber) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {ord.plateNumber && (
                                <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-800 dark:text-slate-100">
                                  لوحة: {ord.plateNumber}
                                </span>
                              )}
                              {ord.vinNumber && (
                                <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono text-[10px]">
                                  هيكل: {ord.vinNumber}
                                </span>
                              )}
                            </div>
                          )}
                          <p className="text-xs font-bold text-slate-900 dark:text-white">{ord.itemsSummary}</p>
                          {ord.rawMessage && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">&quot;{ord.rawMessage}&quot;</p>
                          )}
                        </div>

                        <div className="space-y-2">
                          <textarea
                            rows={2}
                            className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs outline-none focus:border-emerald-500"
                            value={replyDrafts[ord.id] ?? ord.suggestedReply ?? ''}
                            onChange={(e) => setReplyDrafts({ ...replyDrafts, [ord.id]: e.target.value })}
                          />
                          <div className="flex justify-between items-center">
                            <span className="text-[11px] text-slate-400">
                              {ord.replied ? '✓ تم الرد' : 'بانتظار الرد'}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleSendWhatsAppReply(ord.id, ord.chatJid || ord.phone, ord.suggestedReply, 'order')}
                              disabled={sendingId === ord.id || waState.status !== 'connected'}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1"
                            >
                              <Send className="w-3 h-3" />
                              <span>{sendingId === ord.id ? 'يرسل...' : 'إرسال عبر واتساب'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {opsSubTab === 'messages' && (
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="ابحث في رسائل واتساب برقم اللوحة، رقم الهيكل، اسم القروب، أو أي كلمة..."
                    value={opsSearch}
                    onChange={(e) => setOpsSearch(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pr-9 pl-3 py-2 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
                {filteredMessages.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs">
                    <Inbox className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                    لا توجد رسائل مطابقة للبحث.
                  </div>
                ) : (
                  filteredMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                        m.fromMe
                          ? 'bg-emerald-50/50 border-emerald-200 dark:bg-emerald-950/25 dark:border-emerald-800/40'
                          : 'bg-slate-50/70 border-slate-200 dark:bg-slate-900/60 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {m.fromMe ? 'أنا (رد صادر)' : `${m.chatName || m.senderName} (${m.phone})`}
                        </span>
                        <span className="text-[11px] text-slate-400">{formatTime(m.timestamp)}</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">{m.text}</p>
                      {m.analysis ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 font-bold">
                            {m.analysis.intent}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {m.analysis.branchName}
                          </span>
                        </div>
                      ) : (
                        !m.fromMe && (
                          <button
                            type="button"
                            onClick={() => handleAnalyzeExistingMessage(m)}
                            disabled={analyzingMsgId === m.id}
                            className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>{analyzingMsgId === m.id ? 'جارٍ التحليل...' : 'تحليل بـ Gemini'}</span>
                          </button>
                        )
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* VIEW 4: COMPANIES, BRANCHES & 3-PARTY GROUP ROLES */}
        {activeTab === 'branches' && (
          <div className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">القروبات والفروع والأدوار</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  إدارة مدن القروبات ومسؤولي الورش ومنسق الطلبات وفريقكم الإداري
                </p>
              </div>
              <div className="inline-flex bg-slate-200/70 dark:bg-slate-800 p-1 rounded-xl gap-1">
                {[
                  { id: 'summary', label: `ملخص الفروع (${branchSummaries.length})` },
                  { id: 'roles', label: `أدوار القروبات (${Object.keys(groupRolesConfig.groups || {}).length})` }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setBranchSubTab(t.id)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                      branchSubTab === t.id
                        ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {branchSubTab === 'summary' && (
              <>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-wrap gap-2 shadow-sm">
              <input
                type="text"
                placeholder="أضف اسم شركة أو فرع جديد..."
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddBranch()}
                className="flex-1 min-w-[200px] bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={handleAddBranch}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {branchSummaries.map((b) => (
                <div
                  key={b.name}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>{b.name}</span>
                    </h3>
                    {b.name !== 'غير محدد' && branches.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveBranch(b.name)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-slate-50 dark:bg-slate-900 rounded-xl p-2">
                      <p className="text-base font-black text-emerald-600 dark:text-emerald-400">{b.vehicleCount}</p>
                      <p className="text-[10px] text-slate-500">سيارات</p>
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-900 rounded-xl p-2">
                      <p className="text-base font-black text-amber-600 dark:text-amber-400">{b.openOrders}</p>
                      <p className="text-[10px] text-slate-500">طلبات</p>
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-900 rounded-xl p-2">
                      <p className="text-base font-black text-rose-600 dark:text-rose-400">{b.openAlerts}</p>
                      <p className="text-[10px] text-slate-500">تنبيهات</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setVehicleBranchFilter(b.name);
                      selectTab('vehicles');
                    }}
                    className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition"
                  >
                    عرض سيارات {b.name}
                  </button>
                </div>
              ))}
            </div>
              </>
            )}

            {branchSubTab === 'roles' && (
              <form onSubmit={handleSaveGroupRoles} className="space-y-4">
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      الأطراف الرئيسية (العامة على جميع القروبات)
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleFetchWaGroups}
                        disabled={loadingWaGroups}
                        className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingWaGroups ? 'animate-spin' : ''}`} />
                        <span>{loadingWaGroups ? 'يجلب القروبات...' : 'جلب قروبات واتساب'}</span>
                      </button>
                      <button
                        type="submit"
                        disabled={savingGroupRoles}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold"
                      >
                        {savingGroupRoles ? 'يحفظ...' : 'حفظ الأدوار والصلاحيات'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1.5">
                      <label className="block text-xs font-extrabold text-slate-800 dark:text-slate-100">
                        الطرف 3: مسؤول ومنسق الطلبات (مرسل الإيميلات)
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        الذي يُمنشن عند الاستفسار عن طلب قديم أو مفقود، وتبقى رسائله النصية صامتة.
                      </p>
                      <input
                        type="text"
                        dir="ltr"
                        placeholder="0539893200"
                        value={dispatcherPhonesInput}
                        onChange={(e) => setDispatcherPhonesInput(e.target.value)}
                        className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1.5">
                      <label className="block text-xs font-extrabold text-slate-800 dark:text-slate-100">
                        الطرف 2: أرقام فريقكم (المنسقون / الإدارة)
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        رسائلكم النصية الإدارية في القروبات تمر بصمت بدون مطالبتكم بالصور (افصل بين الأرقام بفاصلة).
                      </p>
                      <input
                        type="text"
                        dir="ltr"
                        placeholder="05xxxxxxxx, 05xxxxxxxx"
                        value={coordinatorPhonesInput}
                        onChange={(e) => setCoordinatorPhonesInput(e.target.value)}
                        className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="ابحث باسم القروب أو المدينة..."
                      value={groupRolesSearch}
                      onChange={(e) => setGroupRolesSearch(e.target.value)}
                      className="w-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl pr-9 pl-3 py-2 text-xs outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                {Object.keys(groupRolesConfig.groups || {}).length === 0 ? (
                  <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2 shadow-sm">
                    <Building2 className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                    <p className="text-sm font-bold text-slate-700 dark:text-slate-200">لم تُضف قروبات بعد</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      اضغط زر &quot;جلب قروبات واتساب&quot; بالأعلى ليتم سحب كل القروبات الـ 19 تلقائياً وتحديد مدينة ومسؤولي كل قروب.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {Object.values(groupRolesConfig.groups || {})
                      .filter((g) => {
                        const q = groupRolesSearch.trim().toLowerCase();
                        if (!q) return true;
                        return `${g.name || ''} ${g.city || ''} ${g.customNote || ''}`.toLowerCase().includes(q);
                      })
                      .map((grp) => {
                        const waInfo = waJoinedGroups.find((w) => w.jid === grp.jid);
                        const sup0 = grp.supervisors?.[0] || { name: '', phone: '' };
                        const sup1 = grp.supervisors?.[1] || { name: '', phone: '' };
                        const listId = `parts_${grp.jid.replace(/[^a-zA-Z0-9]/g, '_')}`;
                        return (
                          <div
                            key={grp.jid}
                            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm"
                          >
                            {waInfo?.participants?.length > 0 && (
                              <datalist id={listId}>
                                {waInfo.participants
                                  .filter((p) => p.phone)
                                  .map((p) => (
                                    <option key={p.id || p.phone} value={p.phone}>
                                      {p.isAdmin ? `${p.phone} (مشرف)` : p.phone}
                                    </option>
                                  ))}
                              </datalist>
                            )}

                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                                  {grp.name || grp.jid}
                                </h4>
                                <p className="text-[10px] font-mono text-slate-400" dir="ltr">{grp.jid}</p>
                              </div>
                              {waInfo && (
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                  {waInfo.participantCount} عضو
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                              <input
                                type="text"
                                placeholder="المدينة / المنطقة"
                                value={grp.city || ''}
                                onChange={(e) => updateGroupRoleField(grp.jid, { city: e.target.value })}
                                className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                              />
                              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={grp.requireThreePhotos !== false}
                                  onChange={(e) => updateGroupRoleField(grp.jid, { requireThreePhotos: e.target.checked })}
                                  className="w-3.5 h-3.5 accent-emerald-600"
                                />
                                <span>إلزام الصور الثلاث</span>
                              </label>
                              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={grp.fridayReportEnabled !== false}
                                  onChange={(e) => updateGroupRoleField(grp.jid, { fridayReportEnabled: e.target.checked })}
                                  className="w-3.5 h-3.5 accent-amber-500"
                                />
                                <span>تقرير الجمعة</span>
                              </label>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <input
                                  type="text"
                                  placeholder="اسم المسؤول 1"
                                  value={sup0.name}
                                  onChange={(e) => updateGroupSupervisor(grp.jid, 0, 'name', e.target.value)}
                                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                                />
                                <input
                                  type="text"
                                  dir="ltr"
                                  list={waInfo?.participants?.length > 0 ? listId : undefined}
                                  placeholder="جوال المسؤول 1"
                                  value={sup0.phone}
                                  onChange={(e) => updateGroupSupervisor(grp.jid, 0, 'phone', e.target.value)}
                                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                                />
                              </div>
                              <div className="space-y-1">
                                <input
                                  type="text"
                                  placeholder="اسم المسؤول 2 (اختياري)"
                                  value={sup1.name}
                                  onChange={(e) => updateGroupSupervisor(grp.jid, 1, 'name', e.target.value)}
                                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                                />
                                <input
                                  type="text"
                                  dir="ltr"
                                  list={waInfo?.participants?.length > 0 ? listId : undefined}
                                  placeholder="جوال المسؤول 2"
                                  value={sup1.phone}
                                  onChange={(e) => updateGroupSupervisor(grp.jid, 1, 'phone', e.target.value)}
                                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                                />
                              </div>
                            </div>

                            <input
                              type="text"
                              placeholder="شرط خاص بهذا القروب (اختياري)..."
                              value={grp.customNote || ''}
                              onChange={(e) => updateGroupRoleField(grp.jid, { customNote: e.target.value })}
                              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                            />
                          </div>
                        );
                      })}
                  </div>
                )}
              </form>
            )}
          </div>
        )}

        {/* VIEW 5: SETUP & INTEGRATIONS */}
        {activeTab === 'setup' && (
          <div className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-5">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">الإعدادات وربط واتساب</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">إدارة اتصال واتساب، مفتاح Gemini، واختبار فحص الصور</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* LEFT COLUMN: WHATSAPP QR + CHROME EXTENSION */}
              <div className="space-y-5">
                {/* Local QR Bridge */}
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                      <QrCode className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>ربط واتساب عبر الباركود (QR)</span>
                    </h3>
                    <button
                      type="button"
                      onClick={pollWhatsAppStatus}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-500"
                      title="تحديث الحالة"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>

                  {!waState.serverReady && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
                      ملاحظة: مسح رمز QR يعمل عند فتح البرنامج على جهازك (<code dir="ltr" className="font-bold">http://localhost:3000</code>). أما من هنا على Vercel يمكنك فحص الصور مباشرة أو ربط إضافة Chrome.
                    </div>
                  )}

                  {waState.status === 'connected' ? (
                    <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-2xl p-5 text-center space-y-3">
                      <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
                      <div>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">واتساب متصل ويعمل الآن</p>
                        <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                          {waState.phoneInfo?.name} (+{waState.phoneInfo?.number})
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleLogoutWhatsApp}
                        className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>تسجيل الخروج / تغيير الرقم</span>
                      </button>
                    </div>
                  ) : waState.status === 'qr' && waState.qrDataUrl ? (
                    <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 text-center space-y-3">
                      <img src={waState.qrDataUrl} alt="WhatsApp QR" className="w-56 h-56 mx-auto rounded-xl border border-slate-200 bg-white p-2" />
                      <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        افتح واتساب في جوالك ⬅️ الأجهزة المرتبطة ⬅️ ربط جهاز وامسح الرمز
                      </p>
                    </div>
                  ) : (
                    <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 text-center space-y-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {waState.status === 'connecting'
                          ? 'جارٍ الاتصال بخادم واتساب وتوليد رمز QR...'
                          : 'اضغط لتوليد رمز QR وربط رقمك لقراءة جميع القروبات تلقائياً.'}
                      </p>
                      {waState.lastError && <p className="text-xs text-rose-600">{waState.lastError}</p>}
                      <button
                        type="button"
                        onClick={handleConnectWhatsApp}
                        disabled={waState.status === 'connecting'}
                        className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs"
                      >
                        {waState.status === 'connecting' ? 'جارٍ التوليد...' : 'تشغيل وتوليد رمز QR'}
                      </button>
                    </div>
                  )}

                  {/* Connection Logs */}
                  <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1 max-h-32 overflow-y-auto">
                    <p className="text-[11px] font-bold text-slate-500">سجل الأحداث:</p>
                    {waState.logs?.length === 0 ? (
                      <p className="text-[11px] text-slate-400">لا توجد أحداث بعد.</p>
                    ) : (
                      waState.logs.map((l, idx) => (
                        <p key={idx} className="text-[11px] text-slate-600 dark:text-slate-300">
                          <span className="text-slate-400">[{l.time}]</span> {l.text}
                        </p>
                      ))
                    )}
                  </div>
                </div>

                {/* Chrome Extension */}
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">🧩 إضافة Chrome لواتساب ويب</h3>
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      بديل مجاني
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    من <code dir="ltr" className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">chrome://extensions</code> فعّل وضع المطور ثم اختر <strong>Load unpacked</strong> لمجلد الإضافة:
                  </p>
                  <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5" dir="ltr">
                    <code className="text-[11px] text-slate-700 dark:text-amber-300 flex-1 break-all select-all">
                      c:\Users\HP\Desktop\مشاريعي\سجل\chrome-extension
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText('c:\\Users\\HP\\Desktop\\مشاريعي\\سجل\\chrome-extension');
                        showToast('success', 'تم نسخ مسار مجلد الإضافة');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-white text-[11px] font-bold flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> نسخ
                    </button>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: GEMINI KEY + PHOTO ANALYZER */}
              <div className="space-y-5">
                <form
                  onSubmit={handleSaveSettings}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm"
                >
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-amber-500" />
                    <span>إعدادات Gemini AI</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    الحالة: {settingsInfo.hasApiKey ? `مربوط (${settingsInfo.maskedKey})` : 'غير مضاف محلياً بعد'}
                  </p>
                  <input
                    type="password"
                    placeholder="ألصق مفتاح Gemini API Key الجديد هنا (AIzaSy...)..."
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-emerald-500"
                  />
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsInfo.autoAnalyze}
                      onChange={(e) => setSettingsInfo({ ...settingsInfo, autoAnalyze: e.target.checked })}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    <span>تحليل كل رسالة وصورة واردة تلقائياً فور وصولها</span>
                  </label>

                  <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2.5">
                    <h4 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                      إعدادات الموظف الذكي والتقارير التلقائية
                    </h4>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                        رقم واتساب المدير (للملخص اليومي والنقاش المباشر على الخاص)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        placeholder="05xxxxxxxx أو 9665xxxxxxxx"
                        value={settingsInfo.managerPhone}
                        onChange={(e) => setSettingsInfo({ ...settingsInfo, managerPhone: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs">
                        <span className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settingsInfo.dailyReportEnabled}
                            onChange={(e) => setSettingsInfo({ ...settingsInfo, dailyReportEnabled: e.target.checked })}
                            className="w-3.5 h-3.5 accent-emerald-600"
                          />
                          <span>ملخص يومي الساعة</span>
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={23}
                          value={settingsInfo.dailyReportHour}
                          onChange={(e) => setSettingsInfo({ ...settingsInfo, dailyReportHour: e.target.value })}
                          className="w-12 text-center bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg py-0.5 text-xs"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs">
                        <span className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settingsInfo.fridayReportEnabled}
                            onChange={(e) => setSettingsInfo({ ...settingsInfo, fridayReportEnabled: e.target.checked })}
                            className="w-3.5 h-3.5 accent-emerald-600"
                          />
                          <span>تذكير الجمعة الساعة</span>
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={23}
                          value={settingsInfo.fridayReportHour}
                          onChange={(e) => setSettingsInfo({ ...settingsInfo, fridayReportHour: e.target.value })}
                          className="w-12 text-center bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg py-0.5 text-xs"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs">
                      <span>الحد الأدنى لممشى تغيير الزيت (كم)</span>
                      <input
                        type="number"
                        min={1000}
                        max={25000}
                        step={500}
                        value={settingsInfo.oilMinKm}
                        onChange={(e) => setSettingsInfo({ ...settingsInfo, oilMinKm: e.target.value })}
                        className="w-20 text-center bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg py-0.5 text-xs font-bold"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold"
                    >
                      حفظ الإعدادات
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunReport('daily')}
                      disabled={reportSending === 'daily'}
                      className="px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 text-xs font-bold"
                    >
                      {reportSending === 'daily' ? 'يرسل...' : 'تجربة الملخص اليومي'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunReport('friday')}
                      disabled={reportSending === 'friday'}
                      className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-bold"
                    >
                      {reportSending === 'friday' ? 'يرسل...' : 'إرسال تذكير الجمعة'}
                    </button>
                  </div>
                </form>

                {/* Manual Multi-Photo Car Tester */}
                <form
                  onSubmit={handleSimulateMessage}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm"
                >
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <Camera className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>فحص سيارة بالصور والنص يدوياً</span>
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="اسم القروب / الشركة"
                      value={simGroupName}
                      onChange={(e) => setSimGroupName(e.target.value)}
                      className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none"
                    />
                    <input
                      type="text"
                      placeholder="اسم المرسل"
                      value={simSender}
                      onChange={(e) => setSimSender(e.target.value)}
                      className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none"
                    />
                  </div>
                  <label className="flex flex-col items-center justify-center gap-1 border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-emerald-500 rounded-xl p-4 cursor-pointer bg-slate-50/70 dark:bg-slate-900/50 transition">
                    <Upload className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">اختر صور السيارة (الاستمارة، العداد، القطع)</span>
                    <span className="text-[11px] text-slate-400">حتى 6 صور</span>
                    <input type="file" accept="image/*" multiple onChange={handlePhotoFilesSelected} className="hidden" />
                  </label>
                  {simPhotos.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {simPhotos.map((p, idx) => (
                        <div key={idx} className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                          <img src={p.base64} alt={p.name} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setSimPhotos((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-0.5 right-0.5 bg-white/90 text-rose-600 rounded-full p-0.5"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <textarea
                    rows={2}
                    placeholder="النص تحت الصور (مثال: تغيير فحمات وزيت مكينة)..."
                    value={simText}
                    onChange={(e) => setSimText(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-xs outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={simLoading || (!simText.trim() && simPhotos.length === 0)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold"
                  >
                    {simLoading ? 'جارٍ الفحص...' : 'تحليل وحفظ السجل'}
                  </button>
                </form>

                {firebaseError && (
                  <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 rounded-2xl p-4 text-xs text-rose-700 dark:text-rose-300">
                    تنبيه Firebase: {firebaseError}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
          </>
        )}
      </main>
    </div>
  );
}
