import { NextResponse } from 'next/server';
import { readAppConfig, writeAppConfig, normalizePhoneDigitsConfig } from '../../../lib/appConfig';
import {
  saveBranchesToFirebase,
  saveManagerSettingsToFirebase,
  getManagerSettingsFromFirebase
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cfg = readAppConfig();
  const fbSettings = await getManagerSettingsFromFirebase();
  const merged = {
    managerPhone: fbSettings?.managerPhone ?? cfg.managerPhone ?? '',
    dailyReportEnabled: fbSettings?.dailyReportEnabled ?? cfg.dailyReportEnabled ?? true,
    dailyReportHour: fbSettings?.dailyReportHour ?? cfg.dailyReportHour ?? 21,
    fridayReportEnabled: fbSettings?.fridayReportEnabled ?? cfg.fridayReportEnabled ?? true,
    fridayReportHour: fbSettings?.fridayReportHour ?? cfg.fridayReportHour ?? 16,
    oilMinKm: fbSettings?.oilMinKm ?? cfg.oilMinKm ?? 6500
  };
  return NextResponse.json({
    hasApiKey: Boolean(cfg.geminiApiKey || process.env.GEMINI_API_KEY),
    maskedKey: cfg.geminiApiKey ? `${cfg.geminiApiKey.slice(0, 6)}...${cfg.geminiApiKey.slice(-4)}` : '',
    branches: cfg.branches,
    autoAnalyze: cfg.autoAnalyze,
    ...merged
  });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const partial = {};
    if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()) {
      partial.geminiApiKey = body.geminiApiKey.trim();
    }
    if (Array.isArray(body.branches) && body.branches.length > 0) {
      partial.branches = body.branches;
      await saveBranchesToFirebase(body.branches);
    }
    if (typeof body.autoAnalyze === 'boolean') {
      partial.autoAnalyze = body.autoAnalyze;
    }
    if (body.managerPhone !== undefined) {
      partial.managerPhone = normalizePhoneDigitsConfig(body.managerPhone);
    }
    if (typeof body.dailyReportEnabled === 'boolean') {
      partial.dailyReportEnabled = body.dailyReportEnabled;
    }
    if (body.dailyReportHour !== undefined) {
      const h = Math.max(0, Math.min(23, Math.round(Number(body.dailyReportHour))));
      if (Number.isFinite(h)) partial.dailyReportHour = h;
    }
    if (typeof body.fridayReportEnabled === 'boolean') {
      partial.fridayReportEnabled = body.fridayReportEnabled;
    }
    if (body.fridayReportHour !== undefined) {
      const h = Math.max(0, Math.min(23, Math.round(Number(body.fridayReportHour))));
      if (Number.isFinite(h)) partial.fridayReportHour = h;
    }
    if (body.oilMinKm !== undefined) {
      const km = Math.max(1000, Math.min(30000, Math.round(Number(body.oilMinKm))));
      if (Number.isFinite(km)) partial.oilMinKm = km;
    }

    const saved = writeAppConfig(partial);
    await saveManagerSettingsToFirebase({
      managerPhone: saved.managerPhone,
      dailyReportEnabled: saved.dailyReportEnabled,
      dailyReportHour: saved.dailyReportHour,
      fridayReportEnabled: saved.fridayReportEnabled,
      fridayReportHour: saved.fridayReportHour,
      oilMinKm: saved.oilMinKm,
      updatedAt: Date.now()
    });

    return NextResponse.json({
      ok: true,
      hasApiKey: Boolean(saved.geminiApiKey || process.env.GEMINI_API_KEY),
      maskedKey: saved.geminiApiKey ? `${saved.geminiApiKey.slice(0, 6)}...${saved.geminiApiKey.slice(-4)}` : '',
      branches: saved.branches,
      autoAnalyze: saved.autoAnalyze,
      managerPhone: saved.managerPhone,
      dailyReportEnabled: saved.dailyReportEnabled,
      dailyReportHour: saved.dailyReportHour,
      fridayReportEnabled: saved.fridayReportEnabled,
      fridayReportHour: saved.fridayReportHour,
      oilMinKm: saved.oilMinKm
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
