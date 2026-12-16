import { neon } from '@neondatabase/serverless';

const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export default async (req) => {
  const auth = req.headers.get('authorization');
  if (!auth) return reply({ error: 'سجل الدخول أولاً' }, 401);

  // خدمة Identity تتحقق من صحة الدخول
  const site = process.env.URL || new URL(req.url).origin;
  const res = await fetch(`${site}/.netlify/identity/user`, { headers: { authorization: auth } });
  if (!res.ok) return reply({ error: 'انتهت الجلسة، سجل الدخول من جديد' }, 401);
  const user = await res.json();

  const allowed = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(String(user.email).toLowerCase())) return reply({ error: 'ليست لديك صلاحية' }, 403);

  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const requests = await sql`
      SELECT request_no, full_name, phone, major, amount, description, status, created_at
      FROM aid_requests ORDER BY id DESC`;
    return reply({ requests });
  } catch (e) {
    console.error('read failed:', e.code || e.name);
    return reply({ error: 'تعذر قراءة الطلبات' }, 500);
  }
};

export const config = { path: '/api/admin' };
