import { randomUUID } from 'node:crypto';
import { Store, constantTimeEqual, readBearer, resolveRedisConfig } from '../lib/store.js';
import { TOOL_CATALOG, runTool } from '../lib/tools.js';

const MAX_BODY = 2 * 1024 * 1024;
const MAX_OUTPUT = 2.5 * 1024 * 1024;
const FREE_LIMITS = { daily: 500, monthly: 10000, perMinute: 30 };

function send(res, status, payload, requestId) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Request-Id', requestId);
  res.end(JSON.stringify(payload));
}
function cors(req, res, env) {
  const allowed = String(env.ARIX_DEV_ALLOWED_ORIGINS || '*').split(',').map((x) => x.trim()).filter(Boolean);
  const origin = req.headers?.origin;
  if (allowed.includes('*')) res.setHeader('Access-Control-Allow-Origin', '*');
  else if (origin && allowed.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Admin-Secret');
  res.setHeader('Access-Control-Max-Age', '600');
}
async function bodyOf(req) {
  if (Buffer.isBuffer(req.body)) {
    const raw = req.body.toString('utf8');
    if (!raw) return {};
    try { return JSON.parse(raw); } catch { throw Object.assign(new Error('Request body must be valid JSON'), { status: 400, code: 'INVALID_JSON' }); }
  }
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    if (!req.body) return {};
    try { return JSON.parse(req.body); } catch { throw Object.assign(new Error('Request body must be valid JSON'), { status: 400, code: 'INVALID_JSON' }); }
  }
  const chunks=[];let size=0;
  for await (const chunk of req) { size += chunk.length; if(size>MAX_BODY) throw Object.assign(new Error('Request body exceeds 2 MB'),{status:413,code:'BODY_TOO_LARGE'}); chunks.push(chunk); }
  const raw=Buffer.concat(chunks).toString('utf8');
  if(!raw) return {};
  try{return JSON.parse(raw);}catch{throw Object.assign(new Error('Request body must be valid JSON'),{status:400,code:'INVALID_JSON'});}
}
async function requireKey(req, store) {
  const raw=readBearer(req);
  const meta=await store.authenticate(raw);
  if(!meta) throw Object.assign(new Error('A valid active ArixDev API key is required. Send Authorization: Bearer arx_dev_…'),{status:401,code:'UNAUTHORIZED'});
  return meta;
}
function resolvePathname(req) {
  let url;
  try { url=new URL(req.url || '/', 'https://arix-dev.local'); }
  catch { throw Object.assign(new Error('Malformed request URL'), { status: 400, code: 'INVALID_URL' }); }
  let pathname=url.pathname.replace(/\/+$/,'') || '/';
  if ((pathname === '/api' || pathname === '/api/index' || pathname === '/api/index.js') && url.searchParams.has('__arix_path')) {
    const rewritten = String(url.searchParams.get('__arix_path') || '').replace(/^\/+/, '').replace(/\/+$/, '');
    pathname = rewritten ? `/api/${rewritten}` : '/api';
  }
  return pathname;
}

export default async function handler(req, res) {
  const requestId=randomUUID();const env=process.env;
  cors(req,res,env);
  if(req.method==='OPTIONS'){res.statusCode=204;res.end();return;}
  try {
    const pathname=resolvePathname(req);
    const method=String(req.method||'GET').toUpperCase();
    if(method==='GET' && pathname==='/api/v1/health') {
      const redisConfig = resolveRedisConfig(env);
      const redisConfigured = !redisConfig.isMemory;
      const adminConfigured = Boolean(env.ARIX_DEV_ADMIN_SECRET && String(env.ARIX_DEV_ADMIN_SECRET).trim());
      return send(res,200,{ok:true,service:'ArixDev',version:'1.0.0',status:redisConfigured?'ready':(redisConfig.memoryAllowed?'local-memory':'needs-redis'),runtime:`node-${process.versions.node}`,apiVersion:'v1',tools:TOOL_CATALOG.length,redisConfigured,adminConfigured,freePlan:FREE_LIMITS,requestId},requestId);
    }
    if(method==='GET' && pathname==='/api/v1/catalog') return send(res,200,{ok:true,tools:TOOL_CATALOG,limits:FREE_LIMITS},requestId);

    const store=new Store(env);
    if(method==='POST' && pathname==='/api/v1/keys/free') {
      await bodyOf(req);
      const forwarded=String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
      const created=await store.createSelfServeKey(forwarded);
      return send(res,201,{ok:true,apiKey:created.apiKey,key:created.meta,warning:'This key is shown only once. Save it now. One free key can be issued per network per UTC day.'},requestId);
    }
    if(method==='POST' && pathname==='/api/v1/keys') {
      const secret=req.headers?.['x-admin-secret'] || req.headers?.['X-Admin-Secret'];
      if(!env.ARIX_DEV_ADMIN_SECRET || !String(env.ARIX_DEV_ADMIN_SECRET).trim()) {
        throw Object.assign(new Error('ARIX_DEV_ADMIN_SECRET is not set on the server. Add it in Vercel Project Settings -> Environment Variables and redeploy, or use "Get a free key" instead.'),{status:503,code:'ADMIN_NOT_CONFIGURED'});
      }
      if(!constantTimeEqual(secret,env.ARIX_DEV_ADMIN_SECRET)) throw Object.assign(new Error('Owner admin secret is missing or invalid.'),{status:403,code:'ADMIN_FORBIDDEN'});
      const body=await bodyOf(req);
      const limits={
        daily:Math.max(1,Math.min(FREE_LIMITS.daily,Number(body?.dailyLimit)||FREE_LIMITS.daily)),
        monthly:Math.max(1,Math.min(FREE_LIMITS.monthly,Number(body?.monthlyLimit)||FREE_LIMITS.monthly)),
        perMinute:Math.max(1,Math.min(FREE_LIMITS.perMinute,Number(body?.perMinuteLimit)||FREE_LIMITS.perMinute)),
      };
      const created=await store.createKey({name:body?.name||'ArixDev Free Developer',dailyLimit:limits.daily,monthlyLimit:limits.monthly,rpmLimit:limits.perMinute});
      return send(res,201,{ok:true,apiKey:created.apiKey,key:created.meta,warning:'The raw API key is shown only once. Store it securely; it cannot be retrieved later.'},requestId);
    }

    if(method==='GET' && (pathname==='/api/v1/usage' || pathname==='/api/v1/account' || pathname==='/api/v1/key')) {
      const meta=await requireKey(req,store);
      const data=await store.usage(meta);
      if(pathname==='/api/v1/key') return send(res,200,{ok:true,key:data.key,developer:data.developer,storage:data.storage},requestId);
      return send(res,200,{ok:true,...data,requestId},requestId);
    }
    if(method==='DELETE' && pathname==='/api/v1/key') {
      const meta=await requireKey(req,store);
      await store.revokeKey(meta.hash);
      return send(res,200,{ok:true,revoked:true,message:'The current API key has been revoked.'},requestId);
    }

    const match=pathname.match(/^\/api\/v1\/tools\/([a-z0-9-]+)$/i);
    if(method==='POST' && match) {
      const meta=await requireKey(req,store);
      const tool=match[1].toLowerCase();
      // Unknown tools are rejected before they consume a credit.
      if(!TOOL_CATALOG.some((t)=>t.id===tool)) throw Object.assign(new Error(`Unknown tool: ${tool}`),{status:404,code:'UNKNOWN_TOOL'});
      const body=await bodyOf(req);
      const meter=await store.meter(meta,tool);
      if(!meter.allowed) {
        const retry= meter.reason==='minute' ? 60 : 3600;
        res.setHeader('Retry-After',String(retry));
        throw Object.assign(new Error(`Free plan ${meter.reason} limit reached. Usage: ${meter.dailyUsed}/${meter.limits.daily} today, ${meter.monthlyUsed}/${meter.limits.monthly} this month.`),{status:429,code:'RATE_LIMITED',details:meter});
      }
      const result=await runTool(tool,body);
      if(result.buffer.length>MAX_OUTPUT) throw Object.assign(new Error(`Generated artifact exceeds the 2.5 MB response limit (${result.buffer.length} bytes). Reduce the input size or split the artifact.`),{status:413,code:'OUTPUT_TOO_LARGE'});
      return send(res,200,{
        ok:true,tool,filename:result.filename,mimeType:result.mimeType,encoding:'base64',data:result.buffer.toString('base64'),
        bytes:result.buffer.length,meta:result.meta||{},warnings:result.warnings||[],usage:{dailyUsed:meter.dailyUsed,monthlyUsed:meter.monthlyUsed,limits:meter.limits},requestId,
      },requestId);
    }
    throw Object.assign(new Error('Route not found. See /api/v1/catalog and /API.md.'),{status:404,code:'NOT_FOUND'});
  } catch(error) {
    const status=Number(error.status)||500;
    const payload={ok:false,error:{code:error.code||'INTERNAL_ERROR',message:status>=500 && !error.code?'Internal server error':error.message, ...(error.details?{details:error.details}:{})},requestId};
    if(status>=500) console.error(JSON.stringify({requestId,code:error.code||'INTERNAL_ERROR',message:error.message,stack:env.ARIX_DEV_DEBUG==='true'?error.stack:undefined}));
    return send(res,status,payload,requestId);
  }
}
