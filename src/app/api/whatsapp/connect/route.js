import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  const manager = globalThis.__waManager;
  if (!manager) {
    return NextResponse.json(
      { error: 'يرجى تشغيل البرنامج عبر server.mjs (npm run dev) لتفعيل ربط واتساب المباشر.' },
      { status: 500 }
    );
  }

  const state = await manager.connect();
  return NextResponse.json(state);
}
