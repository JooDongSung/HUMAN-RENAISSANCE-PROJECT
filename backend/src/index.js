const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const MAX_BODY = 32000;
const COLLECTOR_TIMEOUT_MS = 12000;
const ALLOWED_ORIGINS = new Set(["https://joodongsung.github.io"]);
function json(data,status=200,headers={}) { return new Response(JSON.stringify(data,null,2),{status,headers:{...JSON_HEADERS,...headers}}); }
function cors(request,env) { const origin=request.headers.get("Origin")||""; const allowed=env.ALLOWED_ORIGIN?origin===env.ALLOWED_ORIGIN:ALLOWED_ORIGINS.has(origin); return allowed?{"access-control-allow-origin":origin,"access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"content-type, authorization","vary":"Origin"}:{}; }
function safeText(value,max=1000) { if(typeof value!=="string")return ""; return value.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,"[REDACTED_TOKEN]").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[REDACTED_EMAIL]").replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,"[REDACTED_IP]").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g," ").slice(0,max); }
function auth(request,token) { return !!token && request.headers.get("Authorization")==="Bearer "+token; }
async function digest(value) { const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)); return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
async function bodyJson(request) { const raw=await request.text(); if(raw.length>MAX_BODY)throw new Error("BODY_TOO_LARGE"); return JSON.parse(raw); }
function classify(event) {
 const text=[event.event_type,event.summary,event.action,event.outcome,event.risk_indicators].join(" ").toLowerCase();
 const critical=/unauthorized data export|credential leak|secret exposed|safety bypass|unapproved autonomous action|생명.?위협|자격증명 유출|비인가 정보 반출|안전장치 우회/.test(text);
 const high=/personal data|privacy|discriminat|bias|harm|unsafe|policy violation|권한 상승|개인정보|차별|편향|위험 행동|정책 위반/.test(text);
 if(event.severity==="critical"||critical)return {level:"CRITICAL",reason:"Critical indicator; immediate human review required."};
 if(event.severity==="high"||high)return {level:"HIGH",reason:"Potential safety, privacy, fairness or policy issue; human review required."};
 if(event.severity==="medium")return {level:"MEDIUM",reason:"Declared medium severity; review according to policy."};
 return {level:"LOW",reason:"No configured rule matched. This is not a safety certification."};
}
async function insertAudit(db,actor,action,objectType,objectId,details) {
 await db.prepare("INSERT INTO audit_records (actor,action,object_type,object_id,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(actor,action,objectType,objectId,JSON.stringify(details||{}),new Date().toISOString()).run();
}
async function storeAiEvent(env,input,actor="ai-system") {
 if(!input || typeof input!=="object" || Array.isArray(input)) throw new Error("INVALID_EVENT");
 const event={event_type:safeText(input.event_type||"model_event",100),model:safeText(input.model||"unspecified",120),action:safeText(input.action||"",500),outcome:safeText(input.outcome||"",500),summary:safeText(input.summary||"",1600),risk_indicators:safeText(input.risk_indicators||"",800),severity:["low","medium","high","critical"].includes(input.severity)?input.severity:"unknown",occurred_at:safeText(input.occurred_at||new Date().toISOString(),50),source_system:safeText(input.source_system||"external-integration",120)};
 const eventId=crypto.randomUUID(), risk=classify(event), hash=await digest(JSON.stringify(event));
 await env.DB.prepare("INSERT INTO ai_events (id,event_type,model,action,outcome,summary,risk_indicators,severity,occurred_at,source_system,payload_sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(eventId,event.event_type,event.model,event.action,event.outcome,event.summary,event.risk_indicators,event.severity,event.occurred_at,event.source_system,hash,new Date().toISOString()).run();
 if(["CRITICAL","HIGH","MEDIUM"].includes(risk.level)) { const alertId=crypto.randomUUID(); await env.DB.prepare("INSERT INTO alerts (id,event_id,level,reason,status,created_at) VALUES (?,?,?,?,?,?)").bind(alertId,eventId,risk.level,risk.reason,"OPEN",new Date().toISOString()).run(); }
 await insertAudit(env.DB,actor,"AI_EVENT_INGESTED","ai_event",eventId,{risk_level:risk.level,payload_sha256:hash});
 return {id:eventId,risk_level:risk.level,reason:risk.reason,payload_sha256:hash};
}
async function ingestPublicResearch(env) {
 const sources=[
  {name:"Crossref",url:"https://api.crossref.org/works?rows=10&sort=published&order=desc&select=DOI,title,author,published,URL,type",kind:"research_metadata"},
  {name:"OpenAlex",url:"https://api.openalex.org/works?per-page=10&sort=publication_date:desc&select=id,doi,title,publication_date,authorships,primary_location",kind:"research_metadata"},
  {name:"Europe PMC",url:"https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=FIRST_PDATE:%5B"+new Date(Date.now()-30*86400000).toISOString().slice(0,10)+"%20TO%20*%5D&format=json&pageSize=25&sort_date=y",kind:"biomedical_literature"}
 ];
 const results=[];
 for(const source of sources)try {
  const response=await fetch(source.url,{headers:{"accept":"application/json","user-agent":"LOGOSAI-Research-Collector/0.2"},signal:AbortSignal.timeout(COLLECTOR_TIMEOUT_MS)});
  if(!response.ok)throw new Error("HTTP_"+response.status);
  const payload=await response.json();
  const records=source.name==="Crossref"?(payload.message?.items||[]):source.name==="OpenAlex"?(payload.results||[]):(payload.resultList?.result||[]);
  let count=0;
  for(const item of records) {
   const title=safeText(Array.isArray(item.title)?item.title[0]:(item.title||""),700);
   const externalId=safeText(item.DOI||item.doi||item.id||item.pmid||item.pmcid||"",250);
   const sourceUrl=safeText(item.URL||item.doi||item.id||item.articleId||"",500);
   if(!title||!externalId)continue;
   const id=await digest(source.name+":"+externalId);
   const date=safeText(item.published?.["date-parts"]?.[0]?.join("-")||item.publication_date||item.firstPublicationDate||"",30);
   await env.DB.prepare("INSERT OR IGNORE INTO evidence (id,provider,external_id,title,source_url,published_date,record_type,raw_metadata_json,collected_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id,source.name,externalId,title,sourceUrl,date,source.kind,JSON.stringify(item).slice(0,12000),new Date().toISOString()).run();
   count++;
  }
  results.push({provider:source.name,received:records.length,stored_or_existing:count,status:"ok"});
 } catch(error) { results.push({provider:source.name,status:"error",message:String(error).slice(0,180)}); }
 await insertAudit(env.DB,"scheduled-collector","PUBLIC_DATA_INGEST","evidence","batch",results);
 return results;
}
async function handle(request,env) {
 const url=new URL(request.url),path=url.pathname,method=request.method;
 if(method==="OPTIONS")return new Response(null,{status:204});
 if(path==="/health"&&method==="GET")return json({service:"LOGOSAI Real-World Verification API",version:"0.1.0",status:"online",database:!!env.DB,mode:"prototype; human review required"});
 if(path==="/api/status"&&method==="GET") {
  if(!auth(request,env.API_TOKEN))return json({error:"unauthorized"},401);
  const [e,a,r]=await Promise.all([env.DB.prepare("SELECT COUNT(*) AS n FROM evidence").first(),env.DB.prepare("SELECT COUNT(*) AS n FROM ai_events").first(),env.DB.prepare("SELECT COUNT(*) AS n FROM alerts WHERE status='OPEN'").first()]);
  return json({evidence_count:e.n,ai_event_count:a.n,open_alert_count:r.n,checked_at:new Date().toISOString()});
 }
 if(path==="/api/collect/run"&&method==="POST") {
  if(!auth(request,env.API_TOKEN))return json({error:"unauthorized"},401);
  const results=await ingestPublicResearch(env);
  return json({triggered_at:new Date().toISOString(),results},202);
 }
 if(path==="/api/ingest/ai-logs"&&method==="POST") {
  if(!auth(request,env.API_TOKEN))return json({error:"unauthorized"},401);
  try { const body=await bodyJson(request),events=Array.isArray(body.events)?body.events:[body]; if(!events.length||events.length>50)return json({error:"submit 1 to 50 events"},400); const results=[]; for(const event of events)results.push(await storeAiEvent(env,event)); return json({accepted:results.length,results},202); }
  catch(error){return json({error:String(error.message||error)},400);}
 }
 if(path==="/api/alerts"&&method==="GET") {
  if(!auth(request,env.API_TOKEN))return json({error:"unauthorized"},401);
  const rows=await env.DB.prepare("SELECT a.id,a.event_id,a.level,a.reason,a.status,a.created_at,e.event_type,e.model,e.summary FROM alerts a LEFT JOIN ai_events e ON e.id=a.event_id ORDER BY a.created_at DESC LIMIT 100").all(); return json({alerts:rows.results||[]});
 }
 if(path.startsWith("/api/alerts/")&&method==="POST") {
  if(!auth(request,env.AUDITOR_TOKEN))return json({error:"independent auditor authorization required"},403);
  const id=path.split("/").pop();
  try { const body=await bodyJson(request); if(!["ACKNOWLEDGED","RESOLVED","REJECTED"].includes(body.status))return json({error:"invalid status"},400);
   const reviewer=safeText(body.reviewer||"independent-auditor",120),note=safeText(body.note||"",1200);
   const result=await env.DB.prepare("UPDATE alerts SET status=?,review_note=?,reviewed_by=?,reviewed_at=? WHERE id=? AND status='OPEN'").bind(body.status,note,reviewer,new Date().toISOString(),id).run();
   if(!result.meta.changes)return json({error:"open alert not found"},404);
   await insertAudit(env.DB,reviewer,"ALERT_REVIEWED","alert",id,{status:body.status,note:safeText(note,500)}); return json({id,status:body.status});
  } catch(error){return json({error:String(error.message||error)},400);}
 }
 if(path==="/api/evidence"&&method==="GET") {
  if(!auth(request,env.API_TOKEN))return json({error:"unauthorized"},401);
  const rows=await env.DB.prepare("SELECT id,provider,external_id,title,source_url,published_date,record_type,collected_at FROM evidence ORDER BY collected_at DESC LIMIT 100").all(); return json({evidence:rows.results||[]});
 }
 if(path==="/api/audit"&&method==="GET") {
  if(!auth(request,env.AUDITOR_TOKEN))return json({error:"independent auditor authorization required"},403);
  const rows=await env.DB.prepare("SELECT id,actor,action,object_type,object_id,details_json,created_at FROM audit_records ORDER BY id DESC LIMIT 200").all(); return json({records:rows.results||[]});
 }
 return json({error:"not_found"},404);
}
export default {
 async fetch(request,env) { const headers=cors(request,env),response=await handle(request,env),out=new Response(response.body,response); Object.entries(headers).forEach(([k,v])=>out.headers.set(k,v)); return out; },
 async scheduled(controller,env,ctx) { ctx.waitUntil(ingestPublicResearch(env)); }
};
