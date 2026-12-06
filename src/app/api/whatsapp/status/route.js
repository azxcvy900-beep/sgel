import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cloudApiConfigured = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
    process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );

  const verifyToken = (process.env.WHATSAPP_VERIFY_TOKEN || 'sgel_wa_verify_2026').trim();

  const manager = globalThis.__waManager;
  if (!manager) {
    return NextResponse.json({
      status: cloudApiConfigured ? 'cloud_connected' : 'disconnected',
      cloudApiConfigured,
      verifyToken,
      qrDataUrl: null,
      lastError: null,
      phoneInfo: cloudApiConfigured ? { name: 'Meta Cloud API', number: process.env.WHATSAPP_PHONE_NUMBER_ID } : null,
      messages: [],
      logs: [],
      serverReady: false
    });
  }

  return NextResponse.json({
    ...manager.getPublicState(),
    cloudApiConfigured,
    verifyToken,
    serverReady: true
  });
}
