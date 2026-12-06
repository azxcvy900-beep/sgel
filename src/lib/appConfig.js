import fs from 'fs';
import os from 'os';
import path from 'path';

const CONFIG_PATH = path.join(process.cwd(), '.app-config.json');
const TMP_CONFIG_PATH = path.join(os.tmpdir(), 'wa-gemini-monitor-config.json');

export const DEFAULT_CONFIG = {
  geminiApiKey: '',
  branches: ['الفرع الرئيسي', 'فرع الرياض', 'فرع جدة', 'فرع الدمام'],
  autoAnalyze: true
};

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
        autoAnalyze: parsed.autoAnalyze !== undefined ? Boolean(parsed.autoAnalyze) : true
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
