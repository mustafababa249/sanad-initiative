import { neon } from '@neondatabase/serverless';

const reply = (body, status = 200) => Response.json(body, { status });
// يحول الأرقام العربية إلى إنجليزية
const digits = s => s.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export default async (req) => {
  if (req.method !== 'POST') return reply({ error: 'طريقة غير مسموحة' }, 405);
  let b;
  try { b = await req.json(); } catch { return reply({ error: 'بيانات غير صالحة' }, 400); }
  if (!b || b.website) return reply({ error: 'بيانات غير صالحة' }, 400);

  const name = text(b.full_name, 100);
  const phone = digits(text(b.phone, 30)).replace(/[\s-]/g, '');
  const major = text(b.major, 80);
  const amount = Number(digits(text(b.amount, 20)).replace(/[,٬\s]/g, ''));
  const description = text(b.description, 1000) || null;

  if (name.split(/\s+/).length < 4) return reply({ error: 'اكتب الاسم رباعياً' }, 400);
  if (!/^\+?\d{9,15}$/.test(phone)) return reply({ error: 'رقم الهاتف غير صحيح' }, 400);
  if (!major) return reply({ error: 'اكتب التخصص' }, 400);
  if (!(amount > 0 && amount < 1e11)) return reply({ error: 'اكتب مبلغ الرسوم بالأرقام' }, 400);

  try {
    const sql = neon(process.env.DATABASE_URL);
    const [row] = await sql`
      INSERT INTO aid_requests (full_name, phone, major, amount, description)
      VALUES (${name}, ${phone}, ${major}, ${amount}, ${description})
      RETURNING request_no`;
    return reply({ request_no: row.request_no });
  } catch (e) {
    console.error('insert failed:', e.code || e.name);
    return reply({ error: 'تعذر حفظ الطلب، حاول مرة أخرى لاحقاً' }, 500);
  }
};

export const config = {
  path: '/api/apply',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};
