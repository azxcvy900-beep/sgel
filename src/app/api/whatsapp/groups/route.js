import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const manager = globalThis.__waManager;
    if (!manager || manager.status !== 'connected') {
      return NextResponse.json(
        { ok: false, error: 'الواتساب غير متصل حالياً على السيرفر المحلي', groups: [] },
        { status: 400 }
      );
    }
    const groups = await manager.getJoinedGroups();
    return NextResponse.json({ ok: true, groups });
  } catch (err) {
    return NextResponse.json({ error: err.message, groups: [] }, { status: 500 });
  }
}
