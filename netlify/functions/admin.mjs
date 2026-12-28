import { neon } from '@neondatabase/serverless';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const STATUSES=['جديد','قيد المراجعة','مقبول مبدئياً','بانتظار المستندات','مكتمل التحقق','مرفوض','تمت المساعدة'];
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max?v.trim():null;
const amount=v=>{const n=Number(v);return Number.isFinite(n)&&n>0&&n<=1e12?n:null};
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))?v:null;
async function authorize(req){
 const auth=req.headers.get('authorization');if(!auth)return {error:reply({error:'سجل الدخول أولاً'},401)};
 let res;try{res=await fetch((process.env.URL||new URL(req.url).origin)+'/.netlify/identity/user',{headers:{authorization:auth}})}catch{return {error:reply({error:'تعذر التحقق من الجلسة'},502)}}
 if(!res.ok)return {error:reply({error:'انتهت الجلسة، سجل الدخول من جديد'},401)};
 const user=await res.json(),email=String(user.email||'').toLowerCase(),allowed=(process.env.ADMIN_EMAILS||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
 if(!email||!allowed.includes(email))return {error:reply({error:'ليست لديك صلاحية'},403)};return {email};
}
const bodyOf=async req=>{try{return await req.json()}catch{return null}};
const audit=async(sql,action,table,id=null)=>sql`INSERT INTO audit_log(leader_id,action,table_name,record_id) VALUES(NULL,${action},${table},${id})`;
async function auditSafely(sql,action,table,id=null){try{await audit(sql,action,table,id);return true}catch(e){console.error('audit log write failed:',e.code||e.name);return false}}
export default async req=>{
 const auth=await authorize(req);if(auth.error)return auth.error;
 if(!process.env.ADMIN_DATABASE_URL)return reply({error:'إعداد اتصال الإدارة غير متاح'},500);
 try{
 const sql=neon(process.env.ADMIN_DATABASE_URL),url=new URL(req.url),resource=url.searchParams.get('resource')||'requests';
 if(!['GET','POST','PATCH','DELETE'].includes(req.method))return reply({error:'طريقة الطلب غير مدعومة'},405);
 if(resource==='requests'){
  if(req.method==='GET'){const requests=await sql`SELECT a.request_no,a.full_name,a.phone,a.major,a.amount,a.description,a.status,a.rejection_reason,a.contacted_at,a.internal_notes,a.created_at FROM aid_requests a WHERE NOT EXISTS (SELECT 1 FROM request_archive x WHERE x.request_id=a.id) ORDER BY a.id DESC`;return reply({requests})}
  if(req.method!=='PATCH')return reply({error:'طريقة الطلب غير مدعومة'},405);
  const b=await bodyOf(req);if(!b)return reply({error:'بيانات التعديل غير صالحة'},400);
  const no=text(b.request_no,40),status=text(b.status,40),reason=typeof b.rejection_reason==='string'?b.rejection_reason.trim():'',notes=typeof b.internal_notes==='string'?b.internal_notes.trim():'';
  if(!no||!STATUSES.includes(status))return reply({error:'رقم الطلب أو الحالة غير صالح'},400);
  if(status==='مرفوض'&&!reason)return reply({error:'اكتب سبب الرفض قبل حفظ الطلب'},400);
  if(reason.length>1000||notes.length>3000)return reply({error:'تجاوزت الملاحظات الحد المسموح'},400);
  let contacted=null;if(b.contacted_at){const d=new Date(b.contacted_at);if(Number.isNaN(d.getTime()))return reply({error:'تاريخ التواصل غير صالح'},400);contacted=d.toISOString()}
  const rows=await sql`UPDATE aid_requests SET status=${status},rejection_reason=${status==='مرفوض'?reason:(reason||null)},contacted_at=${contacted},internal_notes=${notes||null} WHERE request_no=${no} RETURNING id,request_no,status,rejection_reason,contacted_at,internal_notes`;
  if(!rows.length)return reply({error:'لم يتم العثور على الطلب'},404);
  const auditLogged=await auditSafely(sql,'تحديث إداري لحالة طلب مساعدة','aid_requests',rows[0].id);return reply({success:true,request:rows[0],audit_logged:auditLogged});
 }
 if(!['campaigns','donations','expenses'].includes(resource))return reply({error:'القسم غير معروف'},404);
 if(req.method==='GET'){
  if(resource==='campaigns')return reply({items:await sql`SELECT id,name,target_amount,starts_on,ends_on FROM campaigns ORDER BY starts_on DESC,id DESC`});
  if(resource==='donations')return reply({items:await sql`SELECT d.id,d.campaign_id,d.amount,d.donated_on,d.method,d.confirmed_at,c.name AS campaign_name FROM donations d LEFT JOIN campaigns c ON c.id=d.campaign_id ORDER BY d.donated_on DESC,d.id DESC`});
  return reply({items:await sql`SELECT e.id,e.request_id,e.amount,e.spent_on,e.reason,e.confirmed_at,a.request_no FROM expenses e LEFT JOIN aid_requests a ON a.id=e.request_id ORDER BY e.spent_on DESC,e.id DESC`});
 }
 const b=await bodyOf(req);if(!b)return reply({error:'بيانات العملية غير صالحة'},400);
 const id=Number(b.id);
 if(req.method==='DELETE'){
  if(!Number.isInteger(id)||id<=0)return reply({error:'المعرف غير صالح'},400);
  const rows=resource==='campaigns'?await sql`DELETE FROM campaigns WHERE id=${id} RETURNING id`:resource==='donations'?await sql`DELETE FROM donations WHERE id=${id} RETURNING id`:await sql`DELETE FROM expenses WHERE id=${id} RETURNING id`;
  if(!rows.length)return reply({error:'السجل غير موجود'},404);const auditLogged=await auditSafely(sql,'حذف سجل مالي',resource,id);return reply({success:true,audit_logged:auditLogged});
 }
 if(req.method==='PATCH'&&(!Number.isInteger(id)||id<=0))return reply({error:'المعرف غير صالح'},400);
 if(resource==='campaigns'){
  const name=text(b.name,160),target=amount(b.target_amount),starts=date(b.starts_on),ends=b.ends_on?date(b.ends_on):null;
  if(!name||target===null||!starts||(b.ends_on&&!ends)||(ends&&ends<starts))return reply({error:'راجع اسم الحملة والمبلغ والتواريخ'},400);
  const rows=req.method==='POST'?await sql`INSERT INTO campaigns(name,target_amount,starts_on,ends_on) VALUES(${name},${target},${starts},${ends}) RETURNING id,name,target_amount,starts_on,ends_on`:req.method==='PATCH'?await sql`UPDATE campaigns SET name=${name},target_amount=${target},starts_on=${starts},ends_on=${ends} WHERE id=${id} RETURNING id,name,target_amount,starts_on,ends_on`:null;
  if(!rows)return reply({error:'طريقة الطلب غير مدعومة'},405);if(!rows.length)return reply({error:'الحملة غير موجودة'},404);const auditLogged=await auditSafely(sql,req.method==='POST'?'إضافة حملة':'تعديل حملة','campaigns',rows[0].id);return reply({success:true,item:rows[0],audit_logged:auditLogged});
 }
 if(resource==='donations'){
  const value=amount(b.amount),day=date(b.donated_on),method=text(b.method,80),campaign=b.campaign_id==null||b.campaign_id===''?null:Number(b.campaign_id);
  if(value===null||!day||!method||(campaign!==null&&(!Number.isInteger(campaign)||campaign<=0)))return reply({error:'راجع مبلغ التبرع وتاريخه وطريقته والحملة'},400);
  if(campaign!==null&&!(await sql`SELECT id FROM campaigns WHERE id=${campaign}`).length)return reply({error:'الحملة المحددة غير موجودة'},400);
  const rows=req.method==='POST'?await sql`INSERT INTO donations(campaign_id,amount,donated_on,method,confirmed_by,confirmed_at) VALUES(${campaign},${value},${day},${method},NULL,now()) RETURNING id,campaign_id,amount,donated_on,method,confirmed_at`:req.method==='PATCH'?await sql`UPDATE donations SET campaign_id=${campaign},amount=${value},donated_on=${day},method=${method},confirmed_by=NULL,confirmed_at=now() WHERE id=${id} RETURNING id,campaign_id,amount,donated_on,method,confirmed_at`:null;
  if(!rows)return reply({error:'طريقة الطلب غير مدعومة'},405);if(!rows.length)return reply({error:'التبرع غير موجود'},404);const auditLogged=await auditSafely(sql,req.method==='POST'?'تسجيل تبرع مؤكد بعد التحقق من وصوله':'تعديل سجل تبرع مؤكد','donations',rows[0].id);return reply({success:true,item:rows[0],audit_logged:auditLogged});
 }
 const value=amount(b.amount),day=date(b.spent_on),reason=text(b.reason,500),request=b.request_id==null||b.request_id===''?null:Number(b.request_id);
 if(value===null||!day||!reason||(request!==null&&(!Number.isInteger(request)||request<=0)))return reply({error:'راجع مبلغ المصروف وتاريخه وسببه'},400);
 if(request!==null&&!(await sql`SELECT id FROM aid_requests WHERE id=${request}`).length)return reply({error:'طلب المساعدة المحدد غير موجود'},400);
 const rows=req.method==='POST'?await sql`INSERT INTO expenses(request_id,amount,spent_on,reason,confirmed_by,confirmed_at) VALUES(${request},${value},${day},${reason},NULL,now()) RETURNING id,request_id,amount,spent_on,reason,confirmed_at`:req.method==='PATCH'?await sql`UPDATE expenses SET request_id=${request},amount=${value},spent_on=${day},reason=${reason},confirmed_by=NULL,confirmed_at=now() WHERE id=${id} RETURNING id,request_id,amount,spent_on,reason,confirmed_at`:null;
 if(!rows)return reply({error:'طريقة الطلب غير مدعومة'},405);if(!rows.length)return reply({error:'المصروف غير موجود'},404);const auditLogged=await auditSafely(sql,req.method==='POST'?'تسجيل مصروف منفذ فعلياً':'تعديل سجل مصروف منفذ','expenses',rows[0].id);return reply({success:true,item:rows[0],audit_logged:auditLogged});
 }catch(e){console.error('admin operation failed:',e.code||e.name);return reply({error:'تعذر تنفيذ العملية. تحقق من البيانات وصلاحيات قاعدة البيانات.'},500)}
};
export const config={path:'/api/admin'};
