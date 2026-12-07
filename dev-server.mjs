import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
async function loadDotEnv() {
  try {
    const raw = await readFile('.env', 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const index = trimmed.indexOf('=');
      if (index < 1) continue;
      const key = trimmed.slice(0, index).trim();
      let value = trimmed.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {}
}
await loadDotEnv();
const { default: handler } = await import('./api/[...path].js');

const root = resolve('public');
const mime = {
  '.html':'text/html; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.md':'text/markdown; charset=utf-8',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.ico':'image/x-icon',
  '.txt':'text/plain; charset=utf-8',
};
const server=createServer(async(req,res)=>{
  let url;
  try { url=new URL(req.url || '/', 'http://localhost'); }
  catch { res.writeHead(400,{'Content-Type':'text/plain'}); res.end('Bad request'); return; }
  if(url.pathname.startsWith('/api/')) return handler(req,res);
  let pathname;
  try { pathname=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname); }
  catch { res.writeHead(400,{'Content-Type':'text/plain'}); res.end('Bad request'); return; }
  const file=resolve(root,`.${pathname}`);
  if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);res.end('Forbidden');return;}
  try{const info=await stat(file);if(!info.isFile())throw new Error('Not a file');const data=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':extname(file)==='.html'?'no-store':'public, max-age=300','X-Content-Type-Options':'nosniff'});res.end(data);}catch{res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found');}
});
const port=Number(process.env.PORT)||3000;
server.listen(port,()=>console.log(`ArixDev local server: http://localhost:${port}`));
