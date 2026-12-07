import { xmlEscape } from './office.js';

const esc = xmlEscape;
const clamp = (n, a, b) => Math.max(a, Math.min(b, Number(n) || 0));
const color = (v, fallback = '#4263eb') => /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(v || '')) ? v : fallback;

export function renderSvg(input = {}) {
  const w = clamp(input.width || 900, 100, 2400); const h = clamp(input.height || 560, 100, 1800);
  const bg = color(input.background, '#ffffff');
  const items = Array.isArray(input.shapes) ? input.shapes : [];
  if (items.length > 500) throw new Error('SVG shape limit exceeded (500)');
  const nodes = items.map((s) => {
    const x = clamp(s.x, -w, w*2); const y = clamp(s.y, -h, h*2);
    const fill = color(s.fill, 'none'); const stroke = color(s.stroke, '#263445'); const sw = clamp(s.strokeWidth ?? 2, 0, 20);
    if (s.type === 'rect') return `<rect x="${x}" y="${y}" width="${clamp(s.width,0,w*2)}" height="${clamp(s.height,0,h*2)}" rx="${clamp(s.radius,0,80)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
    if (s.type === 'circle') return `<circle cx="${x}" cy="${y}" r="${clamp(s.radius,0,Math.max(w,h))}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
    if (s.type === 'line') return `<line x1="${x}" y1="${y}" x2="${clamp(s.x2,-w,w*2)}" y2="${clamp(s.y2,-h,h*2)}" stroke="${stroke}" stroke-width="${sw}"/>`;
    if (s.type === 'text') return `<text x="${x}" y="${y}" font-family="${esc(s.fontFamily || 'Arial, sans-serif')}" font-size="${clamp(s.fontSize || 20,6,120)}" font-weight="${s.bold ? '700' : '400'}" fill="${color(s.fill,'#18212b')}">${esc(s.text || '')}</text>`;
    if (s.type === 'polyline' && Array.isArray(s.points)) return `<polyline points="${s.points.slice(0,1000).map((p) => `${clamp(p.x,-w,w*2)},${clamp(p.y,-h,h*2)}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`;
    throw new Error(`Unsupported SVG shape type: ${s.type}`);
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${bg}"/>${nodes}</svg>`;
}

export function renderChart(input = {}) {
  const type = ['bar','line','pie'].includes(input.chartType) ? input.chartType : 'bar';
  const data = Array.isArray(input.data) ? input.data : [];
  if (!data.length || data.length > 100) throw new Error('Chart requires 1-100 data points');
  const w = clamp(input.width || 900, 360, 1800); const h = clamp(input.height || 520, 240, 1200);
  const left = 66, right = 28, top = 34, bottom = 82; const pw = w-left-right; const ph = h-top-bottom;
  const series = Array.isArray(input.series) && input.series.length ? input.series : [{ dataKey: input.yKey || 'value', label: input.yKey || 'Value' }];
  if (series.length > 6) throw new Error('Charts support up to 6 series');
  const values = data.flatMap((d) => series.map((s) => Number(d[s.dataKey]))).filter(Number.isFinite);
  if (!values.length) throw new Error('Chart data must contain numeric series values');
  const min = Math.min(0, ...values); const max = Math.max(1, ...values); const span = max - min || 1;
  const colors = ['#4263eb','#12a594','#e67700','#c2255c','#7048e8','#0b7285'];
  const xOf = (i) => left + (i + .5) * pw / data.length;
  const yOf = (v) => top + ph - ((v-min)/span)*ph;
  const labels = data.map((d) => String(d[input.xKey || 'label'] ?? '')).map((v) => v.length > 13 ? `${v.slice(0,12)}…` : v);
  let body = '';
  for (let i=0;i<=4;i++) {
    const val = min + span*i/4; const y = yOf(val);
    body += `<line x1="${left}" y1="${y}" x2="${w-right}" y2="${y}" stroke="#e6eaf0"/><text x="${left-10}" y="${y+4}" text-anchor="end" font-size="12" fill="#64748b">${esc(Number(val.toFixed(2)))}</text>`;
  }
  if (type === 'bar') {
    const groupW = pw/data.length; const barW = Math.max(3, groupW/(series.length+1));
    data.forEach((d,i) => series.forEach((s,si) => {
      const value = Number(d[s.dataKey]); if (!Number.isFinite(value)) return;
      const x = left+i*groupW+groupW*.12+si*barW; const y = yOf(value); const zero = yOf(0);
      body += `<rect x="${x}" y="${Math.min(y,zero)}" width="${barW*.78}" height="${Math.max(1,Math.abs(zero-y))}" rx="3" fill="${colors[si]}"/>`;
    }));
  } else if (type === 'line') {
    series.forEach((s,si) => {
      const pts = data.map((d,i) => `${xOf(i)},${yOf(Number(d[s.dataKey]) || 0)}`).join(' ');
      body += `<polyline points="${pts}" fill="none" stroke="${colors[si]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
      data.forEach((d,i) => body += `<circle cx="${xOf(i)}" cy="${yOf(Number(d[s.dataKey]) || 0)}" r="4" fill="${colors[si]}"/>`);
    });
  } else {
    const key = series[0].dataKey; const vals = data.map((d) => Math.max(0, Number(d[key]) || 0)); const sum = vals.reduce((a,b)=>a+b,0);
    if (!sum) throw new Error('Pie chart values must sum to a positive number');
    let angle = -Math.PI/2; const cx=w/2, cy=top+ph/2, r=Math.min(pw,ph)*.38;
    vals.forEach((v,i) => {
      const next = angle + (v/sum)*Math.PI*2;
      const x1=cx+r*Math.cos(angle), y1=cy+r*Math.sin(angle), x2=cx+r*Math.cos(next), y2=cy+r*Math.sin(next);
      const large=next-angle>Math.PI?1:0;
      body += `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${colors[i%colors.length]}" stroke="#fff" stroke-width="2"/>`;
      angle=next;
    });
  }
  labels.forEach((label,i) => { if (type !== 'pie') body += `<text x="${xOf(i)}" y="${top+ph+24}" text-anchor="middle" font-size="11" fill="#64748b">${esc(label)}</text>`; });
  const legend = series.map((s,i) => `<g transform="translate(${left+i*150},${h-24})"><rect width="10" height="10" rx="2" fill="${colors[i]}"/><text x="16" y="10" font-size="12" fill="#475569">${esc(s.label || s.dataKey)}</text></g>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" rx="14" fill="#fff"/>${input.title ? `<text x="${left}" y="24" font-size="16" font-weight="700" fill="#18212b">${esc(input.title)}</text>`:''}<g>${body}</g>${legend}</svg>`;
}

export function renderDiagram(input = {}) {
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const edges = Array.isArray(input.edges) ? input.edges : [];
  if (!nodes.length || nodes.length > 80 || edges.length > 200) throw new Error('Diagram requires 1-80 nodes and up to 200 edges');
  if (nodes.some((n) => !n || typeof n !== 'object' || n.id === undefined || n.id === '')) throw new Error('Each diagram node must be an object with an id');
  if (edges.some((e) => !e || typeof e !== 'object')) throw new Error('Each diagram edge must be an object');
  const ids = new Set(nodes.map((n) => String(n.id)));
  if (ids.size !== nodes.length) throw new Error('Diagram node IDs must be unique');
  for (const edge of edges) if (!ids.has(String(edge.from)) || !ids.has(String(edge.to))) throw new Error('Diagram edge references an unknown node');
  const w = clamp(input.width || 1100, 500, 2200); const nodeW=190, nodeH=68, gapX=90, gapY=45, margin=40;
  const indegree = new Map(nodes.map((n)=>[String(n.id),0])); const outgoing = new Map(nodes.map((n)=>[String(n.id),[]]));
  edges.forEach((e)=>{ indegree.set(String(e.to),indegree.get(String(e.to))+1); outgoing.get(String(e.from)).push(String(e.to)); });
  const queue = nodes.filter((n)=>indegree.get(String(n.id))===0).map((n)=>String(n.id)); const level = new Map(queue.map((id)=>[id,0]));
  while(queue.length){ const id=queue.shift(); for(const next of outgoing.get(id)){ const nextLevel=(level.get(id)||0)+1; if(nextLevel>(level.get(next)||0)) level.set(next,nextLevel); indegree.set(next,indegree.get(next)-1); if(indegree.get(next)===0) queue.push(next); } }
  for(const n of nodes) if(!level.has(String(n.id))) level.set(String(n.id), Math.max(0, ...[...level.values()]));
  const groups=new Map(); nodes.forEach((n)=>{const l=level.get(String(n.id)); if(!groups.has(l))groups.set(l,[]); groups.get(l).push(n);});
  const maxRows=Math.max(...[...groups.values()].map((g)=>g.length)); const height=Math.max(220, margin*2+maxRows*(nodeH+gapY));
  const positions=new Map(); for(const [l,g] of groups){g.forEach((n,i)=>positions.set(String(n.id),{x:margin+l*(nodeW+gapX),y:margin+i*(nodeH+gapY)}));}
  const width=Math.max(w,margin*2+([...groups.keys()].length)*(nodeW+gapX));
  const edgeSvg=edges.map((e)=>{const a=positions.get(String(e.from)),b=positions.get(String(e.to)); const x1=a.x+nodeW,y1=a.y+nodeH/2,x2=b.x,y2=b.y+nodeH/2,mx=(x1+x2)/2;return `<path d="M ${x1} ${y1} C ${mx} ${y1},${mx} ${y2},${x2} ${y2}" fill="none" stroke="#8795a8" stroke-width="2" marker-end="url(#arrow)"/>`;}).join('');
  const nodeSvg=nodes.map((n)=>{const p=positions.get(String(n.id));return `<g><rect x="${p.x}" y="${p.y}" width="${nodeW}" height="${nodeH}" rx="12" fill="#f4f7fb" stroke="#9aabc0"/><text x="${p.x+nodeW/2}" y="${p.y+nodeH/2+5}" text-anchor="middle" font-size="14" font-weight="600" fill="#203247">${esc(n.label||n.id)}</text></g>`;}).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#8795a8"/></marker></defs><rect width="100%" height="100%" fill="#fff"/>${edgeSvg}${nodeSvg}</svg>`;
}

export function renderFormula(input = {}) {
  let s = String(input.formula || input.latex || '').trim();
  if (!s || s.length > 1000) throw new Error('Formula is required and must be at most 1000 characters');
  if (/\\(?:begin|end|left|right|sum|int|prod|lim|overline|underline|textstyle|displaystyle|matrix|cases)\b/.test(s)) throw new Error('Formula contains a command outside the supported renderer subset');
  // Render a useful, safe subset: fractions, square roots, powers, subscripts and Greek symbols.
  const symbols = { alpha:'α', beta:'β', gamma:'γ', delta:'δ', theta:'θ', lambda:'λ', mu:'μ', pi:'π', sigma:'σ', phi:'φ', omega:'ω', times:'×', cdot:'·', pm:'±', leq:'≤', geq:'≥', neq:'≠', infty:'∞' };
  function takeGroup(raw, start) {
    if (raw[start] !== '{') return { value: raw[start] || '', end: Math.min(raw.length, start + 1) };
    let depth = 0;
    for (let i = start; i < raw.length; i++) {
      if (raw[i] === '{') depth++;
      else if (raw[i] === '}') {
        depth--;
        if (depth === 0) return { value: raw.slice(start + 1, i), end: i + 1 };
      }
    }
    throw new Error('Unbalanced braces in formula');
  }
  const tokenise = (raw) => {
    const out = []; let i = 0;
    while (i < raw.length) {
      if (raw[i] === '\\') {
        const command = raw.slice(i + 1).match(/^[a-zA-Z]+/)?.[0];
        if (command) {
          i += command.length + 1;
          if (command === 'frac' || command === 'sqrt') {
            while (raw[i] === ' ') i++;
            const first = takeGroup(raw, i); i = first.end;
            if (command === 'sqrt') out.push({ type: 'sqrt', a: tokenise(first.value) });
            else {
              while (raw[i] === ' ') i++;
              const second = takeGroup(raw, i); i = second.end;
              out.push({ type: 'frac', a: tokenise(first.value), b: tokenise(second.value) });
            }
          } else out.push({ type: 'text', text: symbols[command] || command });
          continue;
        }
        i++; out.push({ type: 'text', text: raw[i++] || '' }); continue;
      }
      if (raw[i] === '^' || raw[i] === '_') {
        const type = raw[i++] === '^' ? 'sup' : 'sub';
        if (raw[i] === ' ') while (raw[i] === ' ') i++;
        const group = takeGroup(raw, i); i = group.end;
        out.push({ type, text: group.value }); continue;
      }
      if (raw[i] === '{') { const group = takeGroup(raw, i); i = group.end; out.push(...tokenise(group.value)); continue; }
      if ('}$'.includes(raw[i])) { i++; continue; }
      out.push({ type: 'text', text: raw[i++] });
    }
    return out;
  };
  let x=12; let y=62; const nodes=[];
  function draw(tokens, scale=1, baseY=y) {
    let cursor=x; const fs=28*scale;
    for(const t of tokens){
      if(t.type==='text'){nodes.push(`<text x="${cursor}" y="${baseY}" font-size="${fs}" font-family="serif" fill="#18212b">${esc(t.text)}</text>`);cursor+=Math.max(8,t.text.length*fs*.56);}
      else if(t.type==='sup'||t.type==='sub'){const offset=t.type==='sup'?-fs*.48:fs*.18;nodes.push(`<text x="${cursor}" y="${baseY+offset}" font-size="${fs*.62}" font-family="serif" fill="#18212b">${esc(t.text)}</text>`);cursor+=t.text.length*fs*.35;}
      else if(t.type==='frac'){const start=cursor; const oldX=x; x=cursor+5; const topY=baseY-fs*.42; const topW=draw(t.a,scale*.72,topY); x=cursor+5; const bottomY=baseY+fs*.72; const bottomW=draw(t.b,scale*.72,bottomY); const width=Math.max(topW,bottomW)+10; nodes.push(`<line x1="${start}" y1="${baseY+fs*.12}" x2="${start+width}" y2="${baseY+fs*.12}" stroke="#18212b" stroke-width="1.5"/>`);cursor=start+width+6;x=oldX;}
      else if(t.type==='sqrt'){const start=cursor; const oldX=x; x=cursor+28; const width=draw(t.a,scale,baseY); nodes.push(`<path d="M ${start} ${baseY-4} l 8 0 l 8 13 l 7 -31 l ${width-5} 0" fill="none" stroke="#18212b" stroke-width="1.7"/>`); cursor=start+width+30; x=oldX;}
    }
    return cursor-x;
  }
  const span=draw(tokenise(s));
  const width=clamp(span+36,180,1800); const height=130;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" rx="10" fill="#fff"/>${nodes.join('')}</svg>`;
}

export function renderDashboard(input = {}) {
  const title = String(input.title || 'Data dashboard');
  const rows = Array.isArray(input.data) ? input.data : [];
  if(rows.length>5000) throw new Error('Dashboard row limit exceeded (5000)');
  const columns = Array.isArray(input.columns) && input.columns.length ? input.columns : Object.keys(rows[0] || {});
  if(columns.length>30) throw new Error('Dashboard supports up to 30 columns');
  const safeData = JSON.stringify(rows).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const cols = JSON.stringify(columns).replace(/</g,'\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>:root{font-family:Inter,system-ui,sans-serif;color:#172536;background:#f4f7fb}body{margin:0;padding:28px}.wrap{max-width:1280px;margin:auto}.card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:20px;box-shadow:0 8px 28px #182c4510}h1{margin:0 0 18px;font-size:26px}.filters{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px}input,select{border:1px solid #d6deea;border-radius:9px;padding:10px 12px;background:#fff;color:#1d2a3a}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:11px;border-bottom:1px solid #edf0f5}th{background:#f7f9fc;position:sticky;top:0}.scroll{overflow:auto;max-height:65vh}.muted{color:#718096;font-size:12px}</style></head><body><main class="wrap"><h1>${esc(title)}</h1><section class="card"><div class="filters"><input id="q" placeholder="Search all columns"><select id="col"><option value="">All fields</option></select><span class="muted" id="count"></span></div><div class="scroll"><table><thead><tr id="head"></tr></thead><tbody id="body"></tbody></table></div></section></main><script>const rows=${safeData};const cols=${cols};const q=document.querySelector('#q'),sel=document.querySelector('#col');for(const c of cols){const o=document.createElement('option');o.value=c;o.textContent=c;sel.append(o)}function draw(){const term=q.value.toLowerCase(),field=sel.value;const filtered=rows.filter(r=>cols.some(c=>(!field||field===c)&&String(r[c]??'').toLowerCase().includes(term)));document.querySelector('#head').replaceChildren(...cols.map(c=>{const e=document.createElement('th');e.textContent=c;return e}));const body=document.querySelector('#body');body.replaceChildren(...filtered.slice(0,1000).map(r=>{const tr=document.createElement('tr');for(const c of cols){const td=document.createElement('td');td.textContent=String(r[c]??'');tr.append(td)}return tr}));document.querySelector('#count').textContent=filtered.length+' rows'}q.addEventListener('input',draw);sel.addEventListener('change',draw);draw();</script></body></html>`;
}

export function renderThumbnail(input = {}) {
  const title = String(input.title || 'Document preview');
  const text = String(input.text || input.markdown || input.html || '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  const w=620,h=800; const lines=[]; let rest=text;
  while(rest.length && lines.length<26){lines.push(rest.slice(0,78));rest=rest.slice(78)}
  const body=lines.map((line,i)=>`<text x="58" y="${175+i*20}" font-family="Arial,sans-serif" font-size="12" fill="#475569">${esc(line)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#e9eef5"/><rect x="24" y="18" width="572" height="764" rx="8" fill="#fff" stroke="#d5dde8"/><rect x="58" y="58" width="95" height="6" rx="3" fill="#4263eb"/><text x="58" y="112" font-family="Arial,sans-serif" font-size="23" font-weight="700" fill="#18212b">${esc(title.slice(0,52))}</text><line x1="58" y1="135" x2="560" y2="135" stroke="#e2e8f0"/>${body}<text x="58" y="744" font-size="10" fill="#94a3b8">Preview generated by ArixDev · layout approximation</text></svg>`;
}
