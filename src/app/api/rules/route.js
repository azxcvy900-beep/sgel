import { NextResponse } from 'next/server';
import {
  getRulesContextFromFirebase,
  saveRulesContextToFirebase
} from '../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  const rules = await getRulesContextFromFirebase();
  return NextResponse.json({ ok: true, rules });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const current = await getRulesContextFromFirebase();

    const nextSummary =
      typeof body.companySummary === 'string' ? body.companySummary : current.companySummary || '';
    let nextItems = Array.isArray(current.items) ? [...current.items] : [];

    if (body.action === 'add' && body.title && body.detail) {
      nextItems.push({
        id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: String(body.title).trim(),
        detail: String(body.detail).trim(),
        active: true,
        createdAt: Date.now()
      });
    } else if (body.action === 'remove' && body.id) {
      nextItems = nextItems.filter((r) => r.id !== body.id);
    } else if (Array.isArray(body.items)) {
      nextItems = body.items;
    }

    await saveRulesContextToFirebase({
      companySummary: nextSummary,
      items: nextItems
    });

    return NextResponse.json({
      ok: true,
      rules: { companySummary: nextSummary, items: nextItems }
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
