const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};
const json = (data, status=200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors }
});
const norm = s => String(s||"").normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("vi");
function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i=0;i<bytes.length;i+=0x8000) binary += String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(binary);
}
function b64DecodeUnicode(b64) {
  const binary = atob(b64.replace(/\n/g,""));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
export default {
 async fetch(request, env) {
  if (request.method === "OPTIONS") return new Response(null,{headers:cors});
  const url = new URL(request.url);
  if (!(["/admin/upload","/admin/list"].includes(url.pathname)) || request.method !== "POST") return json({ok:false,error:"Not found"},404);
  let body;
  try { body = await request.json(); } catch { return json({ok:false,error:"JSON không hợp lệ"},400); }
  if (!env.ADMIN_PASSWORD || body.password !== env.ADMIN_PASSWORD) return json({ok:false,error:"Mật khẩu admin không đúng"},401);
  if (!env.GITHUB_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO) return json({ok:false,error:"Worker chưa cấu hình GitHub Token/Owner/Repo"},500);
  const branch=env.GITHUB_BRANCH||"main", path=env.GITHUB_PATH||"vocabulary.json";
  const api=`https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${path}`;
  const headers={"Authorization":`Bearer ${env.GITHUB_TOKEN}`,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"English-Vocabulary-Quiz-Admin"};
  if(url.pathname==="/admin/list"){
   try{
    const get=await fetch(`${api}?ref=${encodeURIComponent(branch)}`,{headers});
    if(!get.ok)throw new Error(`GitHub đọc file thất bại (${get.status})`);
    const file=await get.json(), current=JSON.parse(b64DecodeUnicode(file.content));
    const list=Array.isArray(current)?current:(Array.isArray(current.vocab)?current.vocab:[]);
    return json({ok:true,vocab:list});
   }catch(e){return json({ok:false,error:e.message||"Không thể đọc kho từ vựng"},502);}
  }
  if (!Array.isArray(body.entries) || !body.entries.length || body.entries.length > 1000) return json({ok:false,error:"Danh sách phải có từ 1 đến 1000 từ"},400);
  const clean = body.entries.map(x=>({
   word:String(x.word||x.tuVung||"").trim(), pos:String(x.pos||x.tuLoai||"").trim(),
   ipa:String(x.ipa||x.phienAm||"").trim(), meaning:String(x.meaning||x.nghiaTiengViet||"").trim()
  })).filter(x=>x.word&&x.meaning);
  if (!clean.length) return json({ok:false,error:"Không có dòng hợp lệ"},400);
  try {
   const get=await fetch(`${api}?ref=${encodeURIComponent(branch)}`,{headers});
   if(!get.ok) throw new Error(`GitHub đọc file thất bại (${get.status})`);
   const file=await get.json(), current=JSON.parse(b64DecodeUnicode(file.content));
   const list=Array.isArray(current)?current:(Array.isArray(current.vocab)?current.vocab:[]);
   const seen=new Set(list.map(x=>norm(x.word||x.tuVung)));
   let added=0,duplicates=0;
   for(const x of clean){const k=norm(x.word);if(seen.has(k)){duplicates++;continue;}seen.add(k);list.push(x);added++;}
   if(!added)return json({ok:true,added:0,duplicates, message:"Không có từ mới"});
   const updated=Array.isArray(current)?list:{...current,format:current.format||"vocab-quiz-backup-v2",updatedAt:new Date().toISOString(),vocab:list};
   const put=await fetch(api,{method:"PUT",headers,body:JSON.stringify({
    message:`Add ${added} vocabulary entr${added===1?"y":"ies"} via admin`,
    content:b64EncodeUnicode(JSON.stringify(updated,null,2)),sha:file.sha,branch
   })});
   if(!put.ok){const e=await put.json().catch(()=>({}));throw new Error(e.message||`GitHub ghi file thất bại (${put.status})`);}
   return json({ok:true,added,duplicates,commit:(await put.json()).commit?.html_url||null});
  } catch(e) { return json({ok:false,error:e.message||"Không thể cập nhật GitHub"},502); }
 }
};
