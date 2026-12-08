import { NextResponse } from 'next/server';
import {
  buildDailyManagerSummaryText,
  getOpenOrdersGroupedByChat
} from '../../../../lib/firebaseServer';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const type = body.type || 'friday';
    const manager = globalThis.__waManager;

    if (type === 'friday') {
      if (!manager) {
        const groups = await getOpenOrdersGroupedByChat({ maxAgeDays: 80 });
        return NextResponse.json(
          {
            ok: false,
            error: `هذا الزر يتطلب تشغيل السيرفر المحلي المتصل بواتساب لإرسال التقارير (${groups.length} قروب لديه طلبات مفتوحة).`
          },
          { status: 400 }
        );
      }
      const res = await manager.sendFridayOpenOrdersReport({ force: true });
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: res.reason || 'تعذر الإرسال' }, { status: 400 });
      }
      return NextResponse.json(res);
    }

    if (type === 'daily') {
      if (!manager) {
        const preview = await buildDailyManagerSummaryText();
        return NextResponse.json({
          ok: false,
          preview,
          error: 'لإرسال الملخص عبر واتساب، تأكد من تشغيل السيرفر المحلي المتصل بواتساب.'
        }, { status: 400 });
      }
      const res = await manager.sendDailyManagerReport({ force: true });
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: res.reason || 'تعذر الإرسال' }, { status: 400 });
      }
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: 'نوع التقرير غير معروف' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
