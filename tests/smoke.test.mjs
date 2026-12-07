import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeZip, makeTar, validateZip, validateTar } from '../lib/binary.js';
import { runTool, TOOL_CATALOG } from '../lib/tools.js';
import handler from '../api/index.js';
import { ArixDevClient } from '../sdk/arixdev.mjs';
import { resolveRedisConfig, DEFAULT_UPSTASH_REDIS_REST_URL, DEFAULT_UPSTASH_REDIS_REST_TOKEN } from '../lib/store.js';

const base64=(b)=>Buffer.from(b).toString('base64');
const inputs = {
  'html-generator': { title:'Test', body:'<h1>Hello</h1>' },
  'css-engine': { rules:{ body:{margin:'0',color:'#111'} } },
  'javascript-bundler': {entry:'main.js',files:[{path:'main.js',content:'import { greet } from "./greet.js"; console.log(greet("test"));'},{path:'greet.js',content:'export function greet(name) { return "hello " + name; }'}]},
  'svg-generator': {width:300,height:160,shapes:[{type:'rect',x:10,y:10,width:100,height:80,fill:'#abc'}]},
  'canvas-renderer': {width:300,height:160,shapes:[{type:'circle',x:80,y:70,radius:30,fill:'#abc'}]},
  'chart-renderer': {chartType:'line',xKey:'x',series:[{dataKey:'v',label:'Value'}],data:[{x:'A',v:2},{x:'B',v:4}]},
  'interactive-dashboard-engine': {title:'Table',columns:['name','value'],data:[{name:'A',value:1}]},
  'pdf-generator': {title:'Test PDF',blocks:[{type:'heading',text:'Heading'},{type:'paragraph',text:'Text paragraph.'}]},
  'docx-generator': {title:'Test DOCX',blocks:[{type:'heading',level:1,text:'Heading'},{type:'paragraph',text:'Content'},{type:'table',rows:[['A','B'],['1','2']]}]},
  'xlsx-generator': {sheets:[{name:'Data',rows:[['Name','Value'],['Item',42]]}]},
  'pptx-generator': {slides:[{title:'Title',body:'Body text'},{title:'Second',bullets:['One','Two']}]},
  'epub-generator': {title:'Book',chapters:[{title:'One',content:'Chapter text.'}]},
  'markdown-generator': {title:'Markdown',sections:[{heading:'Heading',body:'Content'}]},
  'document-layout-engine': {page:{size:'a4',margin:48},columns:2},
  'font-manager': {family:'Aptos'},
  'citation-bibliography-engine': {style:'apa',sources:[{author:'Author',year:'2025',title:'Title'}]},
  'table-of-contents-generator': {headings:[{text:'Intro',level:1},{text:'Part A',level:2}]},
  'pdf-form-generator': {title:'Form',fields:[{name:'first_name',type:'text',value:'A'},{name:'accept',type:'checkbox',checked:true}]},
  'zip-tar-packager': {format:'zip',files:[{path:'readme.txt',content:'Hello'}]},
  'compression-engine': {algorithm:'gzip',data:'Compress me '.repeat(40)},
  'archive-integrity-validator': {archiveBase64:base64(makeZip([{name:'hello.txt',data:'hello'}]))},
  'thumbnail-preview-generator': {title:'Preview',text:'This is the document body preview.'},
  'application-packaging-engine': {name:'test-app',files:[{path:'index.html',content:'<h1>app</h1>'}]},
  'diagram-renderer': {nodes:[{id:'a',label:'A'},{id:'b',label:'B'}],edges:[{from:'a',to:'b'}]},
  'mathematical-formula-renderer': {formula:'x = \\frac{a}{b} + y^2'},
};

test('catalog contains capabilities 98 through 122 exactly',()=>{
  assert.equal(TOOL_CATALOG.length,25);
  assert.equal(TOOL_CATALOG[0].number,98);
  assert.equal(TOOL_CATALOG.at(-1).number,122);
  assert.equal(new Set(TOOL_CATALOG.map((t)=>t.id)).size,25);
});

test('all 25 tools return real non-empty artifacts',async()=>{
  for(const tool of TOOL_CATALOG){
    const result=await runTool(tool.id,inputs[tool.id]);
    assert.ok(Buffer.isBuffer(result.buffer),`${tool.id} should return a Buffer`);
    assert.ok(result.buffer.length>0,`${tool.id} should return bytes`);
    assert.ok(result.filename,`${tool.id} should return a filename`);
    assert.ok(result.mimeType,`${tool.id} should return a MIME type`);
  }
});

test('Office and EPUB packages are valid ZIP archives with expected structures',async()=>{
  for(const id of ['docx-generator','xlsx-generator','pptx-generator','epub-generator','application-packaging-engine']){
    const result=await runTool(id,inputs[id]);
    const report=validateZip(result.buffer);
    assert.equal(report.valid,true,id);
    assert.ok(report.fileCount>=2,id);
  }
});

test('ZIP and TAR packagers produce archives that pass integrity checks',async()=>{
  const zip=await runTool('zip-tar-packager',{format:'zip',files:[{path:'dir/readme.txt',content:'zip'}]});
  assert.equal(validateZip(zip.buffer).fileCount,1);
  const tar=await runTool('zip-tar-packager',{format:'tar',files:[{path:'readme.txt',content:'tar'}]});
  assert.equal(validateTar(tar.buffer).fileCount,1);
});

test('PDF generator emits a parseable PDF header and a fillable AcroForm structure',async()=>{
  const pdf=await runTool('pdf-form-generator',inputs['pdf-form-generator']);
  assert.equal(pdf.buffer.subarray(0,8).toString('ascii'),'%PDF-1.7');
  const raw=pdf.buffer.toString('latin1');
  assert.match(raw,/\/AcroForm/);
  assert.match(raw,/\/Subtype \/Widget/);
});

test('dependency-free JS bundle executes a local module graph',async()=>{
  const result=await runTool('javascript-bundler',inputs['javascript-bundler']);
  const code=result.buffer.toString('utf8');
  let captured='';
  vm.runInNewContext(code,{console:{log:(s)=>{captured=s;}}});
  assert.equal(captured,'hello test');
});

function mockRequest(method,url,body={},headers={}){return {method,url,body,headers, [Symbol.asyncIterator]:async function*(){}};}
function mockResponse(){return {headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=s;},statusCode:200};}
async function call(method,url,body,headers={}){const req=mockRequest(method,url,body,headers);const res=mockResponse();await handler(req,res);return {status:res.statusCode,headers:res.headers,data:JSON.parse(res.body||'{}')};}

test('API key issuance, authentication, tool call and metering work in local test mode',async()=>{
  process.env.ARIX_DEV_ALLOW_MEMORY_STORE='true';
  delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;
  const issued=await call('POST','/api/v1/keys/free',{}, {'x-forwarded-for':'198.51.100.11'});
  assert.equal(issued.status,201);
  assert.ok(issued.data.apiKey.startsWith('arx_dev_'));
  const key=issued.data.apiKey;
  const usage0=await call('GET','/api/v1/usage',{}, {authorization:`Bearer ${key}`});
  assert.equal(usage0.status,200);
  const result=await call('POST','/api/v1/tools/markdown-generator',{title:'Test'}, {authorization:`Bearer ${key}`});
  assert.equal(result.status,200);
  assert.equal(result.data.tool,'markdown-generator');
  assert.ok(Buffer.from(result.data.data,'base64').toString('utf8').includes('# Test'));
  const usage1=await call('GET','/api/v1/usage',{}, {authorization:`Bearer ${key}`});
  assert.equal(usage1.data.usage.daily,1);
  assert.equal(usage1.data.usage.monthly,1);
  const denied=await call('POST','/api/v1/keys/free',{}, {'x-forwarded-for':'198.51.100.11'});
  assert.equal(denied.status,429);
});


test('owner key limits are enforced and revoked keys are rejected',async()=>{
  process.env.ARIX_DEV_ALLOW_MEMORY_STORE='true';
  process.env.ARIX_DEV_ADMIN_SECRET='test-owner-secret-32-char-minimum';
  const issued=await call('POST','/api/v1/keys',{name:'limit-test',dailyLimit:1,monthlyLimit:2,perMinuteLimit:1},{'x-admin-secret':process.env.ARIX_DEV_ADMIN_SECRET});
  assert.equal(issued.status,201);
  const key=issued.data.apiKey;
  const first=await call('POST','/api/v1/tools/markdown-generator',{title:'one'},{authorization:`Bearer ${key}`});
  assert.equal(first.status,200);
  const second=await call('POST','/api/v1/tools/markdown-generator',{title:'two'},{authorization:`Bearer ${key}`});
  assert.equal(second.status,429);
  assert.equal(second.data.error.code,'RATE_LIMITED');
  const revoked=await call('DELETE','/api/v1/key',{}, {authorization:`Bearer ${key}`});
  assert.equal(revoked.status,200);
  const after=await call('GET','/api/v1/usage',{}, {authorization:`Bearer ${key}`});
  assert.equal(after.status,401);
});


test('Node SDK decodes artifact bytes and surfaces API metadata',async()=>{
  const content=Buffer.from('real artifact');
  const mockFetch=async()=>new Response(JSON.stringify({ok:true,tool:'markdown-generator',filename:'doc.md',mimeType:'text/markdown',encoding:'base64',data:content.toString('base64'),bytes:content.length,warnings:[],meta:{}}),{status:200,headers:{'content-type':'application/json'}});
  const client=new ArixDevClient({baseUrl:'https://arix-dev.example',apiKey:'arx_dev_test_key',fetchImpl:mockFetch});
  const result=await client.generate('markdown-generator',{markdown:'# Test'});
  assert.equal(result.filename,'doc.md');
  assert.deepEqual(result.buffer,content);
});

test('hardcoded Upstash Redis defaults are active when env vars are unset',()=>{
  const cfg=resolveRedisConfig({});
  assert.equal(cfg.isMemory,false);
  assert.equal(cfg.url,DEFAULT_UPSTASH_REDIS_REST_URL);
  assert.equal(cfg.token,DEFAULT_UPSTASH_REDIS_REST_TOKEN);
});

test('health reports ready with hardcoded Upstash Redis and tool input errors return 400',async()=>{
  const prevMem=process.env.ARIX_DEV_ALLOW_MEMORY_STORE;
  const prevUrl=process.env.UPSTASH_REDIS_REST_URL;
  const prevTok=process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.ARIX_DEV_ALLOW_MEMORY_STORE;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  const health=await call('GET','/api/v1/health');
  assert.equal(health.status,200);
  assert.equal(health.data.redisConfigured,true);
  assert.equal(health.data.status,'ready');

  process.env.ARIX_DEV_ALLOW_MEMORY_STORE='true';
  const issued=await call('POST','/api/v1/keys/free',{},{'x-forwarded-for':'198.51.100.77'});
  assert.equal(issued.status,201);
  const key=issued.data.apiKey;
  const badTool=await call('POST','/api/v1/tools/zip-tar-packager',{format:'zip',files:[]},{authorization:`Bearer ${key}`});
  assert.equal(badTool.status,400);
  assert.equal(badTool.data.error.code,'INVALID_INPUT');

  const badJsonReq={method:'POST',url:'/api/v1/tools/markdown-generator',body:'{invalid json',headers:{authorization:`Bearer ${key}`},[Symbol.asyncIterator]:async function*(){}};
  const badJsonRes=mockResponse();
  await handler(badJsonReq,badJsonRes);
  assert.equal(badJsonRes.statusCode,400);
  assert.equal(JSON.parse(badJsonRes.body).error.code,'INVALID_JSON');

  if(prevMem===undefined) delete process.env.ARIX_DEV_ALLOW_MEMORY_STORE; else process.env.ARIX_DEV_ALLOW_MEMORY_STORE=prevMem;
  if(prevUrl===undefined) delete process.env.UPSTASH_REDIS_REST_URL; else process.env.UPSTASH_REDIS_REST_URL=prevUrl;
  if(prevTok===undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN; else process.env.UPSTASH_REDIS_REST_TOKEN=prevTok;
});

test('corrupt or truncated ZIP fails cleanly without RangeError',()=>{
  const zip=makeZip([{name:'a.txt',data:'hello'}]);
  const truncated=zip.subarray(0, zip.length - 5);
  assert.throws(()=>validateZip(truncated), /ZIP/);
});

test('Vercel rewritten URL (/api/index?__arix_path=...) resolves API routes cleanly',async()=>{
  const cat=await call('GET','/api/index?__arix_path=v1/catalog');
  assert.equal(cat.status,200);
  assert.equal(cat.data.ok,true);
  assert.equal(cat.data.tools.length,25);
});

test('admin key endpoint distinguishes missing server secret from invalid secret',async()=>{
  const prevAdmin=process.env.ARIX_DEV_ADMIN_SECRET;
  const prevMem=process.env.ARIX_DEV_ALLOW_MEMORY_STORE;
  process.env.ARIX_DEV_ALLOW_MEMORY_STORE='true';
  delete process.env.ARIX_DEV_ADMIN_SECRET;
  const noCfg=await call('POST','/api/v1/keys',{name:'test'},{'x-admin-secret':'anything'});
  assert.equal(noCfg.status,503);
  assert.equal(noCfg.data.error.code,'ADMIN_NOT_CONFIGURED');

  process.env.ARIX_DEV_ADMIN_SECRET='real-secret-32-chars-minimum-12345';
  const badSecret=await call('POST','/api/v1/keys',{name:'test'},{'x-admin-secret':'wrong'});
  assert.equal(badSecret.status,403);
  assert.equal(badSecret.data.error.code,'ADMIN_FORBIDDEN');

  if(prevAdmin===undefined) delete process.env.ARIX_DEV_ADMIN_SECRET; else process.env.ARIX_DEV_ADMIN_SECRET=prevAdmin;
  if(prevMem===undefined) delete process.env.ARIX_DEV_ALLOW_MEMORY_STORE; else process.env.ARIX_DEV_ALLOW_MEMORY_STORE=prevMem;
});
