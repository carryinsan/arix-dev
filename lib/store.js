import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const DEFAULT_UPSTASH_REDIS_REST_URL = 'https://immortal-eagle-36171.upstash.io';
export const DEFAULT_UPSTASH_REDIS_REST_TOKEN = 'AY1LAAIgcDE5MjFiMmNkNGQ4M2M0ODQ2YWNhYjU0YmFmMzlhNjliNw';

const memory = new Map();
const memoryLists = new Map();
function sha(value) { return createHash('sha256').update(String(value)).digest('hex'); }
function safeJsonParse(value, fallback = null) {
  if (typeof value !== 'string') return value ?? fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}
function nowKeys() {
  const d = new Date();
  const date = `${d.getUTCFullYear()}${String(d.getUTCMonth()+1).padStart(2,'0')}${String(d.getUTCDate()).padStart(2,'0')}`;
  const month = `${d.getUTCFullYear()}${String(d.getUTCMonth()+1).padStart(2,'0')}`;
  return { date, month, minute: Math.floor(Date.now()/60000) };
}

export function resolveRedisConfig(env = process.env) {
  const memoryAllowed = env.ARIX_DEV_ALLOW_MEMORY_STORE === 'true';
  const hasExplicitEnv = Boolean(env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN);
  if (memoryAllowed && !hasExplicitEnv) {
    return { url: '', token: '', isMemory: true, memoryAllowed: true };
  }
  const url = String(env.UPSTASH_REDIS_REST_URL || DEFAULT_UPSTASH_REDIS_REST_URL).trim().replace(/\/+$/, '');
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || DEFAULT_UPSTASH_REDIS_REST_TOKEN).trim();
  const isMemory = !url || !token;
  return { url, token, isMemory, memoryAllowed };
}

export class Store {
  constructor(env = process.env) {
    const config = resolveRedisConfig(env);
    this.url = config.url;
    this.token = config.token;
    this.memoryAllowed = config.memoryAllowed;
    this.isMemory = config.isMemory;
    if (this.isMemory && !this.memoryAllowed) {
      throw Object.assign(new Error('Upstash Redis is not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.'), { status: 503, code: 'REDIS_NOT_CONFIGURED' });
    }
  }
  async command(...args) {
    if (this.isMemory) return this.memoryCommand(...args);
    let response;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(4500),
      });
    } catch (err) {
      throw Object.assign(new Error(`Upstash Redis unreachable: ${err?.message || 'network error'}`), { status: 503, code: 'REDIS_UNAVAILABLE' });
    }
    if (!response.ok) throw Object.assign(new Error(`Upstash Redis HTTP ${response.status}`), { status: 503, code: 'REDIS_UNAVAILABLE' });
    let data;
    try { data = await response.json(); } catch { throw Object.assign(new Error('Upstash Redis returned invalid JSON'), { status: 503, code: 'REDIS_UNAVAILABLE' }); }
    if (data?.error) throw Object.assign(new Error(`Upstash Redis error: ${data.error}`), { status: 503, code: 'REDIS_COMMAND_FAILED' });
    return data?.result;
  }
  async pipeline(commands) {
    if (this.isMemory) return Promise.all(commands.map((args) => this.command(...args)));
    let response;
    try {
      response = await fetch(`${this.url}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(4500),
      });
    } catch (err) {
      throw Object.assign(new Error(`Upstash pipeline unreachable: ${err?.message || 'network error'}`), { status: 503, code: 'REDIS_UNAVAILABLE' });
    }
    if (!response.ok) throw Object.assign(new Error(`Upstash pipeline HTTP ${response.status}`), { status: 503, code: 'REDIS_UNAVAILABLE' });
    let rows;
    try { rows = await response.json(); } catch { throw Object.assign(new Error('Upstash pipeline returned invalid JSON'), { status: 503, code: 'REDIS_UNAVAILABLE' }); }
    if (!Array.isArray(rows) || rows.some((r) => r?.error)) throw Object.assign(new Error('Upstash pipeline command failed'), { status: 503, code: 'REDIS_COMMAND_FAILED' });
    return rows.map((r) => r.result);
  }
  async memoryCommand(...args) {
    const [op, ...rest] = args; const key = String(rest[0] ?? '');
    if (op === 'GET') return memory.get(key) ?? null;
    if (op === 'SET') { memory.set(key, String(rest[1])); return 'OK'; }
    if (op === 'DEL') { const existed=memory.delete(key);memoryLists.delete(key);return existed?1:0; }
    if (op === 'INCR') { const n=Number(memory.get(key)||0)+1;memory.set(key,String(n));return n; }
    if (op === 'EXPIRE') return 1;
    if (op === 'HGETALL') return memory.get(key) || {};
    if (op === 'HINCRBY') { const hash={...(memory.get(key)||{})};hash[String(rest[1])]=Number(hash[String(rest[1])]||0)+Number(rest[2]);memory.set(key,hash);return hash[String(rest[1])]; }
    if (op === 'LPUSH') { const list=memoryLists.get(key)||[];list.unshift(String(rest[1]));memoryLists.set(key,list);return list.length; }
    if (op === 'LTRIM') { const list=memoryLists.get(key)||[];memoryLists.set(key,list.slice(Number(rest[1]),Number(rest[2])+1));return 'OK'; }
    if (op === 'LRANGE') { const list=memoryLists.get(key)||[];const start=Number(rest[1]);const end=Number(rest[2]);return list.slice(start,end<0?undefined:end+1); }
    if (op === 'SADD') { const set=memory.get(key)||new Set();set.add(String(rest[1]));memory.set(key,set);return set.size; }
    if (op === 'SMEMBERS') return [...(memory.get(key)||new Set())];
    if (op === 'EVAL') return this.memoryEval(rest);
    throw new Error(`Unsupported memory Redis command: ${op}`);
  }
  async memoryEval(args) {
    // Local-only atomic approximation. Hosted deployments use Redis Lua EVAL.
    const numKeys=Number(args[1]);const keys=args.slice(2,2+numKeys).map(String);const argv=args.slice(2+numKeys);
    const [dailyLimit,monthlyLimit,rpmLimit,tool,stamp] = argv.map(String);
    const day=Number(memory.get(keys[0])||0), month=Number(memory.get(keys[1])||0), rpm=Number(memory.get(keys[2])||0);
    if(day>=Number(dailyLimit))return [0,day,month,rpm,'daily'];
    if(month>=Number(monthlyLimit))return [0,day,month,rpm,'monthly'];
    if(rpm>=Number(rpmLimit))return [0,day,month,rpm,'minute'];
    memory.set(keys[0],String(day+1));memory.set(keys[1],String(month+1));memory.set(keys[2],String(rpm+1));
    const tools={...(memory.get(keys[3])||{})};tools[tool]=Number(tools[tool]||0)+1;memory.set(keys[3],tools);
    const history=memoryLists.get(keys[4])||[];history.unshift(stamp);memoryLists.set(keys[4],history.slice(0,50));
    return [1,day+1,month+1,rpm+1,'ok'];
  }
  async getKey(hash) {
    const value = await this.command('GET', `arixdev:key:${hash}`);
    if (!value) return null;
    return safeJsonParse(value, null);
  }
  async createKey({ name, dailyLimit = 500, monthlyLimit = 10000, rpmLimit = 30, developerId = null }) {
    const apiKey = `arx_dev_${randomBytes(32).toString('base64url')}`;
    const hash = sha(apiKey);
    const id = developerId || `dev_${randomBytes(8).toString('hex')}`;
    const meta = { id: `key_${randomBytes(6).toString('hex')}`, developerId: id, name: String(name || 'ArixDev API key').slice(0,80), createdAt: new Date().toISOString(), active: true, plan: 'free', limits: { daily: dailyLimit, monthly: monthlyLimit, perMinute: rpmLimit } };
    await this.command('SET', `arixdev:key:${hash}`, JSON.stringify(meta));
    await this.command('SADD', `arixdev:keys:${id}`, hash);
    await this.command('SET', `arixdev:developer:${id}`, JSON.stringify({ id, name: meta.name, createdAt: meta.createdAt }));
    return { apiKey, meta };
  }
  async createSelfServeKey(ip) {
    const { date } = nowKeys();
    const fingerprint = sha(`${String(ip || 'unknown')}|${process.env.ARIX_DEV_IP_SALT || 'arixdev-public-issue'}`);
    const limiterKey = `arixdev:signup:${fingerprint}:${date}`;
    const count = Number(await this.command('INCR', limiterKey));
    if (count === 1) await this.command('EXPIRE', limiterKey, 86400);
    if (count > 1) throw Object.assign(new Error('A free developer key has already been issued from this network today. Try again tomorrow or contact the service owner.'), { status: 429, code: 'KEY_ISSUE_LIMIT' });
    return this.createKey({ name: 'ArixDev Free Developer', dailyLimit: 500, monthlyLimit: 10000, rpmLimit: 30 });
  }
  async revokeKey(hash) {
    const meta = await this.getKey(hash);
    if (!meta) return false;
    meta.active = false; meta.revokedAt = new Date().toISOString();
    await this.command('SET', `arixdev:key:${hash}`, JSON.stringify(meta));
    return true;
  }
  async authenticate(rawKey) {
    if (!rawKey || !String(rawKey).startsWith('arx_dev_')) return null;
    const hash = sha(rawKey);
    const meta = await this.getKey(hash);
    if (!meta || meta.active !== true) return null;
    return { ...meta, hash };
  }
  async meter(meta, tool) {
    const { date, month, minute } = nowKeys();
    const prefix = `arixdev:usage:${meta.developerId}`;
    const keys = [`${prefix}:day:${date}`,`${prefix}:month:${month}`,`${prefix}:minute:${minute}`,`${prefix}:tools:${month}`,`${prefix}:history`];
    const limits = meta.limits || { daily: 500, monthly: 10000, perMinute: 30 };
    const script = `local d=tonumber(redis.call('GET',KEYS[1]) or '0')\nlocal m=tonumber(redis.call('GET',KEYS[2]) or '0')\nlocal r=tonumber(redis.call('GET',KEYS[3]) or '0')\nif d>=tonumber(ARGV[1]) then return {0,d,m,r,'daily'} end\nif m>=tonumber(ARGV[2]) then return {0,d,m,r,'monthly'} end\nif r>=tonumber(ARGV[3]) then return {0,d,m,r,'minute'} end\nd=redis.call('INCR',KEYS[1]); if d==1 then redis.call('EXPIRE',KEYS[1],172800) end\nm=redis.call('INCR',KEYS[2]); if m==1 then redis.call('EXPIRE',KEYS[2],3456000) end\nr=redis.call('INCR',KEYS[3]); if r==1 then redis.call('EXPIRE',KEYS[3],120) end\nredis.call('HINCRBY',KEYS[4],ARGV[4],1); redis.call('EXPIRE',KEYS[4],3456000)\nredis.call('LPUSH',KEYS[5],ARGV[5]); redis.call('LTRIM',KEYS[5],0,49); redis.call('EXPIRE',KEYS[5],3456000)\nreturn {1,d,m,r,'ok'}`;
    const stamp = JSON.stringify({ at: new Date().toISOString(), tool });
    const result = await this.command('EVAL', script, keys.length, ...keys, limits.daily, limits.monthly, limits.perMinute, tool, stamp);
    return { allowed: Number(result?.[0]) === 1, dailyUsed: Number(result?.[1]||0), monthlyUsed: Number(result?.[2]||0), minuteUsed: Number(result?.[3]||0), reason: result?.[4] || 'unknown', limits, month };
  }
  async usage(meta) {
    const { date, month } = nowKeys(); const p=`arixdev:usage:${meta.developerId}`;
    const [daily,monthly,tools,history,dev] = await this.pipeline([
      ['GET',`${p}:day:${date}`],['GET',`${p}:month:${month}`],['HGETALL',`${p}:tools:${month}`],['LRANGE',`${p}:history`,0,19],['GET',`arixdev:developer:${meta.developerId}`],
    ]);
    const recent = Array.isArray(history) ? history.map((s) => safeJsonParse(s, null)).filter(Boolean) : [];
    const developer = safeJsonParse(dev, null);
    const toolCounts = Array.isArray(tools) ? Object.fromEntries(Array.from({length: Math.floor(tools.length/2)}, (_,i)=>[String(tools[i*2]), Number(tools[i*2+1])])) : (tools || {});
    return { developer, key:{ id:meta.id,name:meta.name,createdAt:meta.createdAt,plan:meta.plan,limits:meta.limits }, period:{ date,month }, usage:{ daily:Number(daily||0),monthly:Number(monthly||0),byTool:toolCounts,recent }, limits:meta.limits, storage:this.isMemory?'ephemeral-memory':'upstash-redis' };
  }
}

export function constantTimeEqual(a,b) {
  const aa=Buffer.from(String(a||''));const bb=Buffer.from(String(b||''));
  return aa.length===bb.length && aa.length>0 && timingSafeEqual(aa,bb);
}
export function hashApiKey(key) { return sha(key); }
export function readBearer(req) {
  const auth = req.headers?.authorization || req.headers?.Authorization || '';
  const match = String(auth).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}
