import { neon } from '@neondatabase/serverless';

const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const STATUSES = [
  'جديد',
  'قيد المراجعة',
  'مقبول مبدئياً',
  'بانتظار المستندات',
  'مكتمل التحقق',
  'مرفوض',
  'تمت المساعدة'
];

async function authorize(req) {
  const auth = req.headers.get('authorization');
  if (!auth) return { error: reply({ error: 'سجل الدخول أولاً' }, 401) };

  const site = process.env.URL || new URL(req.url).origin;
  let res;
  try {
    res = await fetch(`${site}/.netlify/identity/user`, { headers: { authorization: auth } });
  } catch {
    return { error: reply({ error: 'تعذر التحقق من الجلسة' }, 502) };
  }
  if (!res.ok) return { error: reply({ error: 'انتهت الجلسة، سجل الدخول من جديد' }, 401) };

  const user = await res.json();
  const email = String(user.email || '').toLowerCase();
  const allowed = (process.env.ADMIN_EMAILS || '')
    .toLowerCase().split(',').map(s => s.trim()).filter(Boolean);

  if (!email || !allowed.includes(email)) {
    return { error: reply({ error: 'ليست لديك صلاحية' }, 403) };
  }
  return { email };
}

export default async (req) => {
  const auth = await authorize(req);
  if (auth.error) return auth.error;

  if (req.method !== 'GET' && req.method !== 'PATCH') {
    return reply({ error: 'طريقة الطلب غير مدعومة' }, 405);
  }

  if (!process.env.ADMIN_DATABASE_URL) {
    return reply({ error: 'إعداد اتصال الإدارة غير متاح' }, 500);
  }

  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);

    if (req.method === 'GET') {
      const requests = await sql`
        SELECT request_no, full_name, phone, major, amount, description,
               status, rejection_reason, contacted_at, internal_notes, created_at
        FROM aid_requests
        ORDER BY id DESC
      `;
      return reply({ requests });
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return reply({ error: 'بيانات التعديل غير صالحة' }, 400);
    }

    const requestNo = String(body.request_no || '').trim();
    const status = String(body.status || '');
    const rejectionReason = String(body.rejection_reason || '').trim();
    const internalNotes = String(body.internal_notes || '').trim();
    const contactedRaw = body.contacted_at;

    if (!requestNo || requestNo.length > 40) {
      return reply({ error: 'رقم الطلب غير صالح' }, 400);
    }
    if (!STATUSES.includes(status)) {
      return reply({ error: 'حالة الطلب غير معتمدة' }, 400);
    }
    if (status === 'مرفوض' && !rejectionReason) {
      return reply({ error: 'اكتب سبب الرفض قبل حفظ الطلب' }, 400);
    }
    if (rejectionReason.length > 1000 || internalNotes.length > 3000) {
      return reply({ error: 'تجاوزت الملاحظات الحد المسموح' }, 400);
    }

    let contactedAt = null;
    if (contactedRaw !== null && contactedRaw !== undefined && contactedRaw !== '') {
      const parsed = new Date(contactedRaw);
      if (Number.isNaN(parsed.getTime())) {
        return reply({ error: 'تاريخ التواصل غير صالح' }, 400);
      }
      contactedAt = parsed.toISOString();
    }

    const result = await sql`
      WITH updated AS (
        UPDATE aid_requests
        SET status = ${status},
            rejection_reason = ${status === 'مرفوض' ? rejectionReason : (rejectionReason || null)},
            contacted_at = ${contactedAt},
            internal_notes = ${internalNotes || null}
        WHERE request_no = ${requestNo}
        RETURNING id, request_no, status, rejection_reason, contacted_at, internal_notes
      ),
      logged AS (
        INSERT INTO audit_log (leader_id, action, table_name, record_id)
        SELECT NULL,
               ${'تحديث إداري للطلب ' + requestNo + ' — الحالة: ' + status},
               'aid_requests',
               id
        FROM updated
        RETURNING record_id
      )
      SELECT updated.*
      FROM updated
      JOIN logged ON logged.record_id = updated.id
    `;

    if (!result.length) {
      return reply({ error: 'لم يتم العثور على الطلب أو تعذر حفظ التعديل' }, 404);
    }
    return reply({ success: true, request: result[0] });
  } catch (e) {
    console.error('admin operation failed:', e.code || e.name);
    return reply({ error: 'تعذر تنفيذ العملية. راجع إعدادات صلاحيات قاعدة البيانات.' }, 500);
  }
};

export const config = { path: '/api/admin' };
