import { neon } from "@neondatabase/serverless";

const STATUSES = ["جديد","قيد المراجعة","مقبول مبدئياً","بانتظار المستندات","مكتمل التحقق","مرفوض","تمت المساعدة"];
const ORIGIN = "https://mustafababa249.github.io";
const json = (data, status=200, origin=ORIGIN, extra=null) => new Response(JSON.stringify(data), {status, headers:{
  "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
  "Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers":"Authorization,Content-Type","Access-Control-Expose-Headers":"Retry-After","Vary":"Origin",...(extra||{})
}});
const txt=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
const digits=s=>String(s||"").replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d));
const amount=v=>{const n=Number(digits(txt(String(v??""),30)).replace(/[,٬\s]/g,""));return Number.isFinite(n)&&n>0&&n<=1e12?n:null};
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+"T00:00:00Z"))?v:null;
const bodyOf=async r=>{try{return await r.json()}catch{return null}};
const db=env=>neon(env.ADMIN_DATABASE_URL||env.DATABASE_URL);
const enc=new TextEncoder();
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const b64uDec=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function hmacB64(secret,msg){
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return b64u(await crypto.subtle.sign("HMAC",key,enc.encode(msg)));
}
function sameString(a,b){
 if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;
 let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
 return diff===0;
}
async function verifyPassword(password,stored){
 const parts=String(stored||"").split("$");
 if(parts.length!==4||parts[0]!=="pbkdf2")return false;
 const iterations=Number(parts[1]);
 if(!Number.isInteger(iterations)||iterations<10000)return false;
 const salt=b64uDec(parts[2]),expected=b64uDec(parts[3]);
 const key=await crypto.subtle.importKey("raw",enc.encode(String(password)),"PBKDF2",false,["deriveBits"]);
 const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations,hash:"SHA-256"},key,expected.length*8));
 if(bits.length!==expected.length)return false;
 let diff=0;for(let i=0;i<bits.length;i++)diff|=bits[i]^expected[i];
 return diff===0;
}
async function signToken(secret,email,ttlSec){
 const exp=Math.floor(Date.now()/1000)+ttlSec;
 const body="v1."+exp+"."+b64u(enc.encode(email));
 return body+"."+await hmacB64(secret,body);
}
async function verifyToken(secret,token){
 const parts=String(token||"").split(".");
 if(parts.length!==4||parts[0]!=="v1")return null;
 const exp=Number(parts[1]);
 if(!Number.isFinite(exp)||exp<Math.floor(Date.now()/1000))return null;
 const expected=await hmacB64(secret,"v1."+parts[1]+"."+parts[2]);
 if(!sameString(expected,parts[3]))return null;
 try{return {email:new TextDecoder().decode(b64uDec(parts[2])),exp}}catch{return null}
}
const LOCAL_HITS=new Map();
function localLimit(key,limit,windowSec){
 try{
  if(LOCAL_HITS.size>5000)LOCAL_HITS.clear();
  const bucket=Math.floor(Date.now()/(windowSec*1000)),k=key+":"+bucket;
  const n=(LOCAL_HITS.get(k)||0)+1;
  LOCAL_HITS.set(k,n);
  return n<=limit;
 }catch{return true}
}
async function rateLimit(env,req,limiter,limit,windowSec,failClosed=false){
 const ip=req.headers.get("CF-Connecting-IP")||"0.0.0.0";
 if(!localLimit(limiter+":"+ip,limit,windowSec))return {ok:false};
 try{
  const l=env[limiter];
  if(!l||typeof l.limit!=="function")return failClosed?{ok:false}:{ok:true};
  const {success}=await l.limit({key:ip});
  return {ok:success!==false};
 }catch(e){console.error("rate limit:",e.name);return failClosed?{ok:false}:{ok:true}}
}
async function authorize(req,env){
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"").trim();
 if(!token)return {error:json({error:"سجل الدخول أولاً"},401)};
 if(!env.SESSION_SECRET)return {error:json({error:"خدمة الدخول غير مهيأة"},503)};
 const session=await verifyToken(env.SESSION_SECRET,token);
 if(!session)return {error:json({error:"انتهت الجلسة، سجل الدخول من جديد"},401)};
 const email=String(session.email||"").toLowerCase();
 const allowed=(env.ADMIN_EMAILS||"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
 if(allowed.length&&!allowed.includes(email))return {error:json({error:"ليست لديك صلاحية"},403)};
 return {email};
}
async function auditSafely(sql,action,table,id=null,email=null){
 try{await sql`INSERT INTO audit_log(leader_id,action,table_name,record_id) VALUES((SELECT id FROM leaders WHERE lower(auth_user_id)=lower(${email}) LIMIT 1),${action},${table},${id})`;return true}
 catch(e){console.error("audit log:",e.code||e.name);return false}
}
async function admin(req,env,url){
 const auth=await authorize(req,env);if(auth.error)return auth.error;
 const sql=db(env),resource=url.searchParams.get("resource")||"requests";
 if(!["GET","POST","PATCH","DELETE"].includes(req.method))return json({error:"طريقة الطلب غير مدعومة"},405);
 if(resource==="requests"){
  if(req.method==="DELETE"){
   const rl=await rateLimit(env,req,"RATE_LIMIT_ADMIN",20,60);
   if(!rl.ok)return json({error:"محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى."},429,ORIGIN,{"Retry-After":"60"});
   const b=await bodyOf(req),no=txt(b&&b.request_no,40);
   if(!no)return json({error:"رقم الطلب مطلوب"},400);
   try{
    const rows=await sql`INSERT INTO request_archive(request_id,archived_by,note)
      SELECT a.id,(SELECT id FROM leaders WHERE lower(auth_user_id)=lower(${auth.email}) LIMIT 1),${'أرشفة من لوحة الإدارة'}
      FROM aid_requests a
      WHERE a.request_no=${no} AND NOT EXISTS (SELECT 1 FROM request_archive x WHERE x.request_id=a.id)
      ON CONFLICT (request_id) DO NOTHING
      RETURNING request_id`;
    if(!rows.length)return json({error:"لم يتم العثور على الطلب أو أنه مؤرشف بالفعل"},404);
    return json({success:true,archived:no,audit_logged:await auditSafely(sql,"أرشفة طلب مساعدة","aid_requests",rows[0].request_id,auth.email)});
   }catch(e){
    console.error("archive request:",e.code||e.name);
    return json({error:"تعذر أرشفة الطلب. حاول مرة أخرى أو أبلغ مسؤول سند."},500);
   }
  }
  if(req.method==="PATCH"){
   const rl=await rateLimit(env,req,"RATE_LIMIT_ADMIN",20,60);
   if(!rl.ok)return json({error:"محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى."},429,ORIGIN,{"Retry-After":"60"});
  }
  if(req.method==="GET"){const requests=await sql`SELECT a.request_no,a.full_name,a.phone,a.major,a.amount,a.description,a.status,a.rejection_reason,a.contacted_at,a.internal_notes,a.created_at FROM aid_requests a WHERE NOT EXISTS (SELECT 1 FROM request_archive x WHERE x.request_id=a.id) ORDER BY a.id DESC`;return json({requests})}
  if(req.method!=="PATCH")return json({error:"طريقة الطلب غير مدعومة"},405);
  const b=await bodyOf(req);if(!b)return json({error:"بيانات التعديل غير صالحة"},400);
  const no=txt(b.request_no,40),status=txt(b.status,40),reason=typeof b.rejection_reason==="string"?b.rejection_reason.trim():"",notes=typeof b.internal_notes==="string"?b.internal_notes.trim():"";
  if(!no||!STATUSES.includes(status))return json({error:"رقم الطلب أو الحالة غير صالح"},400);
  if(status==="مرفوض"&&!reason)return json({error:"اكتب سبب الرفض قبل حفظ الطلب"},400);
  if(reason.length>1000||notes.length>3000)return json({error:"تجاوزت الملاحظات الحد المسموح"},400);
  let contacted=null;if(b.contacted_at){const d=new Date(b.contacted_at);if(Number.isNaN(d.getTime()))return json({error:"تاريخ التواصل غير صالح"},400);contacted=d.toISOString()}
  const rows=await sql`UPDATE aid_requests SET status=${status},rejection_reason=${status==="مرفوض"?reason:(reason||null)},contacted_at=${contacted},internal_notes=${notes||null} WHERE request_no=${no} AND NOT EXISTS (SELECT 1 FROM request_archive x WHERE x.request_id=aid_requests.id) RETURNING id,request_no,status,rejection_reason,contacted_at,internal_notes`;
  if(!rows.length)return json({error:"لم يتم العثور على الطلب"},404);
  return json({success:true,request:rows[0],audit_logged:await auditSafely(sql,"تحديث إداري لحالة طلب مساعدة","aid_requests",rows[0].id,auth.email)});
 }
 if(resource==="archived"){
  if(req.method!=="GET")return json({error:"طريقة الطلب غير مدعومة"},405);
  const items=await sql`SELECT a.request_no,a.full_name,a.phone,a.major,a.amount,a.status,a.created_at,x.archived_at,x.note,l.display_name AS archived_by_name
    FROM request_archive x JOIN aid_requests a ON a.id=x.request_id
    LEFT JOIN leaders l ON l.id=x.archived_by
    ORDER BY x.archived_at DESC`;
  return json({items});
 }
 if(resource==="restore"){
  if(req.method!=="POST")return json({error:"طريقة الطلب غير مدعومة"},405);
  const rl=await rateLimit(env,req,"RATE_LIMIT_ADMIN",20,60);
  if(!rl.ok)return json({error:"محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى."},429,ORIGIN,{"Retry-After":"60"});
  const b=await bodyOf(req),no=txt(b&&b.request_no,40);
  if(!no)return json({error:"رقم الطلب مطلوب"},400);
  const rows=await sql`DELETE FROM request_archive x USING aid_requests a WHERE x.request_id=a.id AND a.request_no=${no} RETURNING x.request_id`;
  if(!rows.length)return json({error:"الطلب غير مؤرشف أو غير موجود"},404);
  return json({success:true,restored:no,audit_logged:await auditSafely(sql,"استرجاع طلب مساعدة من الأرشيف","aid_requests",rows[0].request_id,auth.email)});
 }
 if(!["campaigns","donations","expenses"].includes(resource))return json({error:"القسم غير معروف"},404);
 if(req.method==="GET"){
  if(resource==="campaigns")return json({items:await sql`SELECT id,name,target_amount,starts_on,ends_on FROM campaigns ORDER BY starts_on DESC,id DESC`});
  if(resource==="donations")return json({items:await sql`SELECT d.id,d.campaign_id,d.amount,d.donated_on,d.method,d.confirmed_at,c.name AS campaign_name FROM donations d LEFT JOIN campaigns c ON c.id=d.campaign_id ORDER BY d.donated_on DESC,d.id DESC`});
  return json({items:await sql`SELECT e.id,e.request_id,e.amount,e.spent_on,e.reason,e.confirmed_at,a.request_no FROM expenses e LEFT JOIN aid_requests a ON a.id=e.request_id ORDER BY e.spent_on DESC,e.id DESC`});
 }
 const b=await bodyOf(req);if(!b)return json({error:"بيانات العملية غير صالحة"},400);const id=Number(b.id);
 if(req.method==="DELETE"){
  if(!Number.isInteger(id)||id<=0)return json({error:"المعرف غير صالح"},400);
  const rows=resource==="campaigns"?await sql`DELETE FROM campaigns WHERE id=${id} RETURNING id`:resource==="donations"?await sql`DELETE FROM donations WHERE id=${id} RETURNING id`:await sql`DELETE FROM expenses WHERE id=${id} RETURNING id`;
  if(!rows.length)return json({error:"السجل غير موجود"},404);
  return json({success:true,audit_logged:await auditSafely(sql,"حذف سجل مالي",resource,id,auth.email)});
 }
 if(!["POST","PATCH"].includes(req.method))return json({error:"طريقة الطلب غير مدعومة"},405);
 if(req.method==="PATCH"&&(!Number.isInteger(id)||id<=0))return json({error:"المعرف غير صالح"},400);
 let rows,action;
 if(resource==="campaigns"){
  const name=txt(b.name,160),target=amount(b.target_amount),starts=date(b.starts_on),ends=b.ends_on?date(b.ends_on):null;
  if(!name||target===null||!starts||(b.ends_on&&!ends)||(ends&&ends<starts))return json({error:"راجع اسم الحملة والمبلغ والتواريخ"},400);
  rows=req.method==="POST"?await sql`INSERT INTO campaigns(name,target_amount,starts_on,ends_on) VALUES(${name},${target},${starts},${ends}) RETURNING id,name,target_amount,starts_on,ends_on`:await sql`UPDATE campaigns SET name=${name},target_amount=${target},starts_on=${starts},ends_on=${ends} WHERE id=${id} RETURNING id,name,target_amount,starts_on,ends_on`;
  action=req.method==="POST"?"إضافة حملة":"تعديل حملة";
 }else if(resource==="donations"){
  const value=amount(b.amount),day=date(b.donated_on),method=txt(b.method,80),campaign=b.campaign_id==null||b.campaign_id===""?null:Number(b.campaign_id);
  if(value===null||!day||!method||(campaign!==null&&(!Number.isInteger(campaign)||campaign<=0)))return json({error:"راجع مبلغ التبرع وتاريخه وطريقته والحملة"},400);
  if(campaign!==null&&!(await sql`SELECT id FROM campaigns WHERE id=${campaign}`).length)return json({error:"الحملة المحددة غير موجودة"},400);
  rows=req.method==="POST"?await sql`INSERT INTO donations(campaign_id,amount,donated_on,method,confirmed_by,confirmed_at) VALUES(${campaign},${value},${day},${method},NULL,now()) RETURNING id,campaign_id,amount,donated_on,method,confirmed_at`:await sql`UPDATE donations SET campaign_id=${campaign},amount=${value},donated_on=${day},method=${method},confirmed_by=NULL,confirmed_at=now() WHERE id=${id} RETURNING id,campaign_id,amount,donated_on,method,confirmed_at`;
  action=req.method==="POST"?"تسجيل تبرع مؤكد بعد التحقق من وصوله":"تعديل سجل تبرع مؤكد";
 }else{
  const value=amount(b.amount),day=date(b.spent_on),reason=txt(b.reason,500),request=b.request_id==null||b.request_id===""?null:Number(b.request_id);
  if(value===null||!day||!reason||(request!==null&&(!Number.isInteger(request)||request<=0)))return json({error:"راجع مبلغ المصروف وتاريخه وسببه"},400);
  if(request!==null&&!(await sql`SELECT id FROM aid_requests WHERE id=${request}`).length)return json({error:"طلب المساعدة المحدد غير موجود"},400);
  rows=req.method==="POST"?await sql`INSERT INTO expenses(request_id,amount,spent_on,reason,confirmed_by,confirmed_at) VALUES(${request},${value},${day},${reason},NULL,now()) RETURNING id,request_id,amount,spent_on,reason,confirmed_at`:await sql`UPDATE expenses SET request_id=${request},amount=${value},spent_on=${day},reason=${reason},confirmed_by=NULL,confirmed_at=now() WHERE id=${id} RETURNING id,request_id,amount,spent_on,reason,confirmed_at`;
  action=req.method==="POST"?"تسجيل مصروف منفذ فعلياً":"تعديل سجل مصروف منفذ";
 }
 if(!rows.length)return json({error:"السجل غير موجود"},404);
 return json({success:true,item:rows[0],audit_logged:await auditSafely(sql,action,resource,rows[0].id,auth.email)});
}
export default {
 async fetch(req,env){
  const origin=req.headers.get("Origin")||"";
  const url=new URL(req.url),path=url.pathname;
  if(path==="/api/health"){
   if(req.method!=="GET"&&req.method!=="HEAD")return json({error:"طريقة الطلب غير مدعومة"},405,"*");
   const required=["DATABASE_URL","ADMIN_EMAILS","SESSION_SECRET","ADMIN_PASSWORD_HASH"];
   const missing=required.filter(k=>!env[k]).length;
   let database="unavailable";
   if(env.ADMIN_DATABASE_URL||env.DATABASE_URL){try{const sql=db(env);await sql`SELECT 1`;database="ok"}catch(e){console.error("health db:",e.code||e.name);database="error"}}
   const ok=missing===0&&database==="ok";
   return json({status:ok?"ok":"degraded",service:"sanad-api",time:new Date().toISOString(),database,config_complete:missing===0},ok?200:503,"*");
  }
  if(origin!==ORIGIN)return json({error:"المصدر غير مسموح"},403,ORIGIN);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS","Access-Control-Allow-Headers":"Authorization,Content-Type","Vary":"Origin"}});
  try{
   if(path==="/api/apply"){
    if(req.method!=="POST")return json({error:"طريقة غير مسموحة"},405,origin);
    const rl=await rateLimit(env,req,"RATE_LIMIT_APPLY",5,60);
    if(!rl.ok)return json({error:"محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى."},429,origin,{"Retry-After":"60"});
    const b=await bodyOf(req);if(!b||b.website)return json({error:"بيانات غير صالحة"},400,origin);
    const name=txt(b.full_name,100),phone=digits(txt(b.phone,30)).replace(/[\s-]/g,""),major=txt(b.major,80),value=amount(b.amount),description=txt(b.description,1000)||null;
    if(name.split(/\s+/).length<4)return json({error:"اكتب الاسم رباعياً"},400,origin);
    if(!/^\+?\d{9,15}$/.test(phone))return json({error:"رقم الهاتف غير صحيح"},400,origin);
    if(!major)return json({error:"اكتب التخصص"},400,origin);
    if(value===null)return json({error:"اكتب مبلغ الرسوم بالأرقام"},400,origin);
    const sql=db(env),[row]=await sql`INSERT INTO aid_requests(full_name,phone,major,amount,description) VALUES(${name},${phone},${major},${value},${description}) RETURNING request_no`;
    return json({request_no:row.request_no},200,origin);
   }
   if(path==="/api/track"){
    if(req.method!=="POST")return json({error:"طريقة الطلب غير مدعومة"},405,origin);
    const rl=await rateLimit(env,req,"RATE_LIMIT_TRACK",10,60);
    if(!rl.ok)return json({error:"محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى."},429,origin,{"Retry-After":"60"});
    const b=await bodyOf(req),no=String(b?.request_no||"").trim().toUpperCase(),phone=digits(String(b?.phone||"").trim()).replace(/[\s-]/g,"");
    if(!/^SAN-\d{4,10}$/.test(no)||!/^\+?\d{9,15}$/.test(phone))return json({error:"راجع رقم الطلب ورقم الهاتف."},400,origin);
    const sql=db(env),rows=await sql`SELECT a.request_no,a.status,a.rejection_reason FROM aid_requests a WHERE a.request_no=${no} AND a.phone=${phone} AND NOT EXISTS (SELECT 1 FROM request_archive x WHERE x.request_id=a.id) LIMIT 1`;
    if(!rows.length)return json({error:"لم نتمكن من مطابقة البيانات. راجع رقم الطلب والهاتف المسجل."},404,origin);
    const x=rows[0];return json({request_no:x.request_no,status:x.status,rejection_reason:x.status==="مرفوض"?x.rejection_reason:null},200,origin);
   }
   if(path==="/api/reports"){
    if(req.method!=="GET")return json({error:"طريقة الطلب غير مدعومة"},405,origin);
    const sql=db(env),rows=await sql`SELECT COALESCE((SELECT SUM(amount) FROM donations WHERE confirmed_at IS NOT NULL),0)::numeric AS donations,COALESCE((SELECT SUM(amount) FROM expenses WHERE confirmed_at IS NOT NULL),0)::numeric AS expenses,(SELECT COUNT(*) FROM aid_requests WHERE status='تمت المساعدة')::integer AS completed_cases,(SELECT MAX(t) FROM (SELECT MAX(confirmed_at) AS t FROM donations UNION ALL SELECT MAX(confirmed_at) AS t FROM expenses) activity) AS updated_at`;
    const x=rows[0],donations=Number(x.donations||0),expenses=Number(x.expenses||0);
    return json({donations,expenses,balance:donations-expenses,completed_cases:Number(x.completed_cases||0),updated_at:x.updated_at||null,currency:"جنيه سوداني"},200,origin);
   }
   if(path==="/api/admin/login"){
    if(req.method!=="POST")return json({error:"طريقة الطلب غير مدعومة"},405,origin);
    const rl=await rateLimit(env,req,"RATE_LIMIT_LOGIN",5,60,true);
    if(!rl.ok)return json({error:"محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى."},429,origin,{"Retry-After":"60"});
    if(!env.ADMIN_PASSWORD_HASH||!env.SESSION_SECRET)return json({error:"خدمة الدخول غير مهيأة على الخادم"},503,origin);
    const b=await bodyOf(req),password=typeof b?.password==="string"?b.password:"";
    if(!password)return json({error:"اكتب كلمة المرور"},400,origin);
    let ok=false;
    try{ok=await verifyPassword(password,env.ADMIN_PASSWORD_HASH)}catch(e){console.error("login hash:",e.name)}
    if(!ok)return json({error:"كلمة المرور غير صحيحة"},401,origin);
    const email=String(env.ADMIN_EMAILS||"").split(",")[0].trim();
    const token=await signToken(env.SESSION_SECRET,email,12*3600);
    return json({token,expires_in:12*3600,email},200,origin);
   }
   if(path==="/api/admin")return await admin(req,env,url);
   return json({error:"المسار غير موجود"},404,origin);
  }catch(e){console.error("API error:",e.code||e.name);return json({error:"تعذر تنفيذ العملية حالياً. حاول مرة أخرى لاحقاً."},500,origin)}
 }
};
