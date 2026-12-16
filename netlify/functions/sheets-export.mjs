import { neon } from '@neondatabase/serverless';

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
async function authorize(req){
 const auth=req.headers.get('authorization');
 if(!auth)return {error:reply({error:'سجل الدخول أولاً'},401)};
 let res;
 try{res=await fetch((process.env.URL||new URL(req.url).origin)+'/.netlify/identity/user',{headers:{authorization:auth}})}
 catch{return {error:reply({error:'تعذر التحقق من الجلسة'},502)}}
 if(!res.ok)return {error:reply({error:'انتهت الجلسة، سجل الدخول من جديد'},401)};
 const user=await res.json(),email=String(user.email||'').toLowerCase();
 const allowed=(process.env.ADMIN_EMAILS||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
 if(!email||!allowed.includes(email))return {error:reply({error:'ليست لديك صلاحية'},403)};
 return {email};
}
export default async req=>{
 if(req.method!=='POST')return reply({error:'طريقة الطلب غير مدعومة'},405);
 const auth=await authorize(req);if(auth.error)return auth.error;
 const endpoint=process.env.GOOGLE_SHEETS_WEB_APP_URL;
 const secret=process.env.GOOGLE_SHEETS_EXPORT_SECRET;
 const database=process.env.ADMIN_DATABASE_URL;
 if(!endpoint||!secret||!database)return reply({error:'إعداد ربط Google Sheets غير مكتمل في Netlify'},503);
 try{
  const sql=neon(database);
  const rows=await sql`SELECT request_no,full_name,phone,major,amount,description,status,rejection_reason,contacted_at,created_at FROM aid_requests ORDER BY id ASC`;
  const payload={secret,generatedAt:new Date().toISOString(),headers:['رقم الطلب','اسم الطالب','رقم الهاتف','التخصص','المبلغ المطلوب','تفاصيل الطلب','الحالة','سبب الرفض','تاريخ التواصل','تاريخ التقديم'],rows:rows.map(r=>[r.request_no,r.full_name,r.phone,r.major,r.amount,r.description,r.status,r.rejection_reason,r.contacted_at,r.created_at])};
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'follow'});
  if(!response.ok)throw new Error('sheets endpoint failed');
  const result=await response.json();
  if(!result||result.success!==true||typeof result.url!=='string'||!result.url.startsWith('https://docs.google.com/spreadsheets/'))throw new Error('invalid sheets response');
  return reply({success:true,url:result.url,count:rows.length});
 }catch(e){console.error('Google Sheets export failed:',e.name||'Error');return reply({error:'تعذر إنشاء جدول Google Sheets. تحقق من إعداد الربط وحاول مجدداً.'},502)}
};
export const config={path:'/api/sheets-export'};
