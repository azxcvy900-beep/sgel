import { NextResponse } from 'next/server';
import { readAppConfig, writeAppConfig } from '../../../lib/appConfig';
import { saveBranchesToFirebase } from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cfg = readAppConfig();
  return NextResponse.json({
    hasApiKey: Boolean(cfg.geminiApiKey || process.env.GEMINI_API_KEY),
    maskedKey: cfg.geminiApiKey ? `${cfg.geminiApiKey.slice(0, 6)}...${cfg.geminiApiKey.slice(-4)}` : '',
    branches: cfg.branches,
    autoAnalyze: cfg.autoAnalyze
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

    const saved = writeAppConfig(partial);
    return NextResponse.json({
      ok: true,
      hasApiKey: Boolean(saved.geminiApiKey || process.env.GEMINI_API_KEY),
      maskedKey: saved.geminiApiKey ? `${saved.geminiApiKey.slice(0, 6)}...${saved.geminiApiKey.slice(-4)}` : '',
      branches: saved.branches,
      autoAnalyze: saved.autoAnalyze
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
