import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  const manager = globalThis.__waManager;
  if (!manager) {
    return NextResponse.json({ status: 'disconnected' });
  }

  const state = await manager.logout();
  return NextResponse.json(state);
}
