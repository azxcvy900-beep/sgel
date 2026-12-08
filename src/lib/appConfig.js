import fs from 'fs';
import os from 'os';
import path from 'path';

const CONFIG_PATH = path.join(process.cwd(), '.app-config.json');
const TMP_CONFIG_PATH = path.join(os.tmpdir(), 'wa-gemini-monitor-config.json');

export const DEFAULT_CONFIG = {
  geminiApiKey: '',
  branches: ['الفرع الرئيسي', 'فرع الرياض', 'فرع جدة', 'فرع الدمام'],
  autoAnalyze: true,
  managerPhone: '',
  dailyReportEnabled: true,
  dailyReportHour: 21,
  fridayReportEnabled: true,
  fridayReportHour: 16,
  oilMinKm: 6500
};

export function normalizePhoneDigitsConfig(raw) {
  const digits = String(raw || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('05') && digits.length === 10) return `966${digits.slice(1)}`;
  if (digits.startsWith('5') && digits.length === 9) return `966${digits}`;
  return digits;
}

function getReadablePath() {
  if (fs.existsSync(CONFIG_PATH)) return CONFIG_PATH;
  if (fs.existsSync(TMP_CONFIG_PATH)) return TMP_CONFIG_PATH;
  return null;
}

export function readAppConfig() {
  try {
    const target = getReadablePath();
    if (target) {
      const raw = fs.readFileSync(target, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        geminiApiKey: parsed.geminiApiKey || '',
        branches: Array.isArray(parsed.branches) && parsed.branches.length > 0
          ? parsed.branches
          : DEFAULT_CONFIG.branches,
        autoAnalyze: parsed.autoAnalyze !== undefined ? Boolean(parsed.autoAnalyze) : true,
        managerPhone: normalizePhoneDigitsConfig(parsed.managerPhone || ''),
        dailyReportEnabled: parsed.dailyReportEnabled !== undefined ? Boolean(parsed.dailyReportEnabled) : true,
        dailyReportHour: Number.isFinite(Number(parsed.dailyReportHour)) ? Number(parsed.dailyReportHour) : 21,
        fridayReportEnabled: parsed.fridayReportEnabled !== undefined ? Boolean(parsed.fridayReportEnabled) : true,
        fridayReportHour: Number.isFinite(Number(parsed.fridayReportHour)) ? Number(parsed.fridayReportHour) : 16,
        oilMinKm: Number.isFinite(Number(parsed.oilMinKm)) && Number(parsed.oilMinKm) >= 1000
          ? Number(parsed.oilMinKm)
          : 6500
      };
    }
  } catch (err) {
    console.warn('Could not read app config:', err.message);
  }
  return { ...DEFAULT_CONFIG };
}

export function writeAppConfig(partialConfig) {
  const current = readAppConfig();
  const next = {
    ...current,
    ...partialConfig,
    managerPhone:
      partialConfig.managerPhone !== undefined
        ? normalizePhoneDigitsConfig(partialConfig.managerPhone)
        : current.managerPhone,
    branches: Array.isArray(partialConfig.branches) && partialConfig.branches.length > 0
      ? partialConfig.branches
      : current.branches
  };

  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    try {
      fs.writeFileSync(TMP_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
    } catch {}
  }
  return next;
}
