import { neon } from '@neondatabase/serverless';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export default async req=>{
 if(req.method!=='GET')return reply({error:'طريقة الطلب غير مدعومة'},405);
 if(!process.env.ADMIN_DATABASE_URL)return reply({error:'التقارير غير متاحة حالياً'},503);
 try{
  const sql=neon(process.env.ADMIN_DATABASE_URL);
  const rows=await sql\`SELECT COALESCE((SELECT SUM(amount) FROM donations WHERE confirmed_at IS NOT NULL),0)::numeric AS donations,COALESCE((SELECT SUM(amount) FROM expenses WHERE confirmed_at IS NOT NULL),0)::numeric AS expenses,(SELECT COUNT(*) FROM aid_requests WHERE status='تمت المساعدة')::integer AS completed_cases,GREATEST(COALESCE((SELECT MAX(confirmed_at) FROM donations),'-infinity'::timestamptz),COALESCE((SELECT MAX(confirmed_at) FROM expenses),'-infinity'::timestamptz)) AS updated_at\`;
  const x=rows[0],donations=Number(x.donations||0),expenses=Number(x.expenses||0);
  return reply({donations,expenses,balance:donations-expenses,completed_cases:Number(x.completed_cases||0),updated_at:x.updated_at==='-infinity'?null:x.updated_at,currency:'جنيه سوداني'});
 }catch(e){console.error('public report failed:',e.code||e.name);return reply({error:'تعذر تحميل التقارير'},503)}
};
export const config={path:'/api/reports'};
