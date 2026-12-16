import { neon } from '@neondatabase/serverless';

const reply = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' }
});
const digits = value => String(value || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const clean = value => digits(String(value || '').trim()).replace(/[\s-]/g, '');

export default async req => {
  if (req.method !== 'POST') return reply({ error: 'طريقة الطلب غير مدعومة' }, 405);
  let body;
  try { body = await req.json(); } catch { return reply({ error: 'بيانات غير صالحة' }, 400); }

  const requestNo = String(body?.request_no || '').trim().toUpperCase();
  const phone = clean(body?.phone);
  if (!/^SAN-\d{4,10}$/.test(requestNo) || !/^\+?\d{9,15}$/.test(phone)) {
    return reply({ error: 'راجع رقم الطلب ورقم الهاتف.' }, 400);
  }
  if (!process.env.ADMIN_DATABASE_URL) return reply({ error: 'الخدمة غير متاحة حالياً' }, 503);

  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const rows = await sql`
      SELECT request_no, status, rejection_reason
      FROM aid_requests
      WHERE request_no = ${requestNo} AND phone = ${phone}
      LIMIT 1
    `;
    if (!rows.length) return reply({ error: 'لم نتمكن من مطابقة البيانات. راجع رقم الطلب والهاتف المسجل.' }, 404);
    const item = rows[0];
    return reply({
      request_no: item.request_no,
      status: item.status,
      rejection_reason: item.status === 'مرفوض' ? item.rejection_reason : null
    });
  } catch (error) {
    console.error('request tracking failed:', error.code || error.name);
    return reply({ error: 'تعذر جلب حالة الطلب حالياً. حاول لاحقاً.' }, 503);
  }
};

export const config = {
  path: '/api/track',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};
