import { NextResponse } from 'next/server';
import {
  getGroupRolesConfigFromFirebase,
  saveGroupRolesConfigToFirebase
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const config = await getGroupRolesConfigFromFirebase();
    return NextResponse.json({ ok: true, config });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const saved = await saveGroupRolesConfigToFirebase(body || {});
    return NextResponse.json({ ok: true, config: saved });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
