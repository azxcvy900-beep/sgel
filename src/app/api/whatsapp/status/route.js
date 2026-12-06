import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const manager = globalThis.__waManager;
  if (!manager) {
    return NextResponse.json({
      status: 'disconnected',
      qrDataUrl: null,
      lastError: 'الخادم المحلي غير مشغل بأمر npm run dev (server.mjs)',
      phoneInfo: null,
      messages: [],
      logs: [],
      serverReady: false
    });
  }

  return NextResponse.json({
    ...manager.getPublicState(),
    serverReady: true
  });
}
