import { Buffer } from 'node:buffer';

function pdfText(value) {
  let s = String(value ?? '');
  // Standard PDF fonts do not cover arbitrary Unicode; replace unsupported glyphs visibly.
  s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2022/g, '*').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
function num(n) { return Number(n).toFixed(2).replace(/\.00$/, ''); }
function parseJpeg(value) {
  const b = Buffer.isBuffer(value) ? value : Buffer.from(value, 'base64');
  if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('Image must be a valid JPEG encoded as base64');
  let p = 2;
  while (p + 4 < b.length) {
    if (b[p] !== 0xFF) { p++; continue; }
    const marker = b[p + 1];
    if ([0xD8,0xD9,0x01].includes(marker) || (marker >= 0xD0 && marker <= 0xD7)) { p += 2; continue; }
    const len = b.readUInt16BE(p + 2);
    if (len < 2 || p + 2 + len > b.length) break;
    if ([0xC0,0xC1,0xC2,0xC3,0xC5,0xC6,0xC7,0xC9,0xCA,0xCB,0xCD,0xCE,0xCF].includes(marker)) {
      const height = b.readUInt16BE(p + 5); const width = b.readUInt16BE(p + 7); const components = b[p + 9];
      if (!width || !height || ![1,3,4].includes(components)) throw new Error('Unsupported JPEG colour model');
      return { data: b, width, height, colorSpace: components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB', components };
    }
    p += 2 + len;
  }
  throw new Error('Could not read JPEG dimensions');
}

export function makePdf(input = {}) {
  const pageW = Number(input.page?.widthPt) || 595.28;
  const pageH = Number(input.page?.heightPt) || 841.89;
  const margin = Number(input.page?.marginPt) || 48;
  if (pageW < 200 || pageW > 2000 || pageH < 200 || pageH > 3000 || margin < 10 || margin > Math.min(pageW,pageH)/3) throw new Error('Invalid PDF page dimensions or margins');
  const fontMap = { Helvetica: '/Helvetica', Times: '/Times-Roman', Courier: '/Courier' };
  const fontName = fontMap[input.fontFamily] || '/Helvetica';
  const blocks = Array.isArray(input.blocks) ? input.blocks : (input.text ? String(input.text).split(/\n\s*\n/).map((text) => ({ type: 'paragraph', text })) : []);
  const fields = Array.isArray(input.fields) ? input.fields : [];
  const images = (Array.isArray(input.images) ? input.images : []).slice(0, 10).map((im) => parseJpeg(String(im.data || '').replace(/^data:image\/jpeg;base64,/, '')));
  const pages = [];
  let ops = []; let y = pageH - margin;
  const lineHeight = 14;
  function startPage() { if (ops.length) pages.push(ops.join('\n')); ops = []; y = pageH - margin; }
  function writeLine(text, size = 10, opts = {}) {
    if (y < margin + lineHeight) startPage();
    const x = margin + (Number(opts.indent) || 0);
    ops.push(`BT ${opts.bold ? '/F2' : '/F1'} ${size} Tf ${num(x)} ${num(y)} Td (${pdfText(text)}) Tj ET`);
    y -= Number(opts.leading) || Math.max(lineHeight, size * 1.35);
  }
  function wrap(text, maxChars = 92) {
    const words = String(text ?? '').split(/\s+/); const lines = []; let line = '';
    for (const word of words) {
      if (!word) continue;
      if (line && (line.length + word.length + 1) > maxChars) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line); return lines.length ? lines : [''];
  }
  if (input.title) { writeLine(input.title, 22, { bold: true, leading: 32 }); y -= 6; }
  for (const block of blocks) {
    if (block?.type === 'pageBreak') { startPage(); continue; }
    if (block?.type === 'heading') {
      writeLine(block.text || '', Math.max(12, Math.min(22, Number(block.level || 1) === 1 ? 18 : 14)), { bold: true, leading: 23 });
      continue;
    }
    if (block?.type === 'table') {
      const rows = Array.isArray(block.rows) ? block.rows : [];
      const cols = Math.max(1, ...rows.map((r) => Array.isArray(r) ? r.length : 1));
      const colW = (pageW - margin * 2) / cols;
      for (let ri = 0; ri < rows.length; ri++) {
        const row = Array.isArray(rows[ri]) ? rows[ri] : [rows[ri]];
        const values = row.map((v) => typeof v === 'object' ? v.text : v);
        const text = values.map((v) => String(v ?? '').slice(0, Math.max(4, Math.floor(colW / 5.2)))).join(' | ');
        writeLine(text, 8.5, { bold: ri === 0, leading: 15 });
      }
      y -= 5; continue;
    }
    const text = typeof block === 'string' ? block : block?.text || '';
    const maxChars = Math.max(30, Math.floor((pageW - margin * 2) / 5.1));
    for (const line of wrap(text, maxChars)) writeLine(line, Number(block?.fontSize) || 10, { bold: !!block?.bold });
    y -= 4;
  }
  // Place JPEGs in sequence with aspect-preserving fit.
  for (let i = 0; i < images.length; i++) {
    const im = images[i];
    const maxW = pageW - margin * 2; const maxH = Math.min(260, pageH * 0.32);
    const scale = Math.min(maxW / im.width, maxH / im.height);
    const w = im.width * scale; const h = im.height * scale;
    if (y - h < margin) startPage();
    const x = (pageW - w) / 2; const yy = y - h;
    ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(yy)} cm /Im${i+1} Do Q`);
    y = yy - 18;
  }
  if (ops.length || pages.length === 0) pages.push(ops.join('\n'));

  const objects = [];
  const add = (s) => { objects.push(Buffer.isBuffer(s) ? s : Buffer.from(s, 'binary')); return objects.length; };
  const set = (id, s) => { objects[id - 1] = Buffer.isBuffer(s) ? s : Buffer.from(s, 'binary'); };
  // Reserve catalog and pages tree.
  add(''); add('');
  const font1 = add('<< /Type /Font /Subtype /Type1 /BaseFont ' + fontName + ' /Encoding /WinAnsiEncoding >>');
  const font2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const imageRefs = [];
  images.forEach((im, i) => {
    const head = Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${im.colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n`, 'binary');
    const tail = Buffer.from('\nendstream', 'binary');
    imageRefs.push(add(Buffer.concat([head, im.data, tail])));
  });
  const pageRefs = []; const contentRefs = [];
  pages.forEach((pageContent, idx) => {
    const content = `${pageContent}\n`;
    const contentBuf = Buffer.from(content, 'binary');
    const contentRef = add(Buffer.concat([Buffer.from(`<< /Length ${contentBuf.length} >>\nstream\n`, 'binary'), contentBuf, Buffer.from('endstream','binary')]));
    contentRefs.push(contentRef);
    const xobj = images.length ? `/XObject << ${imageRefs.map((ref, i) => `/Im${i+1} ${ref} 0 R`).join(' ')} >>` : '';
    const pageRef = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pageW)} ${num(pageH)}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> ${xobj} >> /Contents ${contentRef} 0 R >>`);
    pageRefs.push(pageRef);
  });
  const widgetRefs = [];
  fields.forEach((field, i) => {
    const pageIndex = Math.min(pages.length - 1, Math.max(0, Number(field.page || 1) - 1));
    const x = Number(field.x) || margin; const y0 = Number(field.y) || (pageH - margin - 40 - i * 34);
    const w = Math.max(40, Math.min(500, Number(field.width) || 180)); const h = Math.max(16, Math.min(60, Number(field.height) || 22));
    const name = pdfText(field.name || `field_${i+1}`);
    const type = field.type === 'checkbox' ? '/Btn' : '/Tx';
    const base = `<< /Type /Annot /Subtype /Widget /FT ${type} /T (${name}) /Rect [${num(x)} ${num(y0)} ${num(x+w)} ${num(y0+h)}] /P ${pageRefs[pageIndex]} 0 R /F 4 /MK << /BC [0 0 0] /BG [1 1 1] >> /BS << /W 1 /S /S >> /DA (/Helv 10 Tf 0 g) `;
    let extra;
    if (field.type === 'checkbox') {
      const onContent = Buffer.from('q 1 1 10 10 re S 2 2 m 10 10 l 2 w S 2 10 m 10 2 l S Q', 'binary');
      const offContent = Buffer.from('q 1 1 10 10 re S Q', 'binary');
      const makeAppearance = (content) => add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Form /FormType 1 /BBox [0 0 12 12] /Resources << >> /Length ${content.length} >>\nstream\n`, 'binary'), content, Buffer.from('\nendstream', 'binary')]));
      const onRef = makeAppearance(onContent); const offRef = makeAppearance(offContent);
      const state = field.checked ? '/Yes' : '/Off';
      extra = `/V ${state} /AS ${state} /AP << /N << /Yes ${onRef} 0 R /Off ${offRef} 0 R >> >>`;
    } else {
      extra = `/V (${pdfText(field.value || '')}) /DV (${pdfText(field.value || '')}) /MaxLen ${Math.max(1, Math.min(5000, Number(field.maxLength) || 500))}`;
    }
    widgetRefs.push(add(`${base}${extra} >>`));
  });
  // Patch page annotations after all widgets have stable references.
  pageRefs.forEach((ref, idx) => {
    const base = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pageW)} ${num(pageH)}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> ${images.length ? `/XObject << ${imageRefs.map((r, i) => `/Im${i+1} ${r} 0 R`).join(' ')} >>` : ''} >> /Contents ${contentRefs[idx]} 0 R`;
    const annots = widgetRefs.filter((wid) => objects[wid - 1].toString('binary').includes(`/P ${ref} 0 R`));
    set(ref, `${base}${annots.length ? ` /Annots [${annots.map((r) => `${r} 0 R`).join(' ')}]` : ''} >>`);
  });
  const acroForm = fields.length ? add(`<< /Fields [${widgetRefs.map((r) => `${r} 0 R`).join(' ')}] /NeedAppearances true /DR << /Font << /Helv ${font1} 0 R >> >> /DA (/Helv 10 Tf 0 g) >>`) : null;
  set(2, `<< /Type /Pages /Kids [${pageRefs.map((r) => `${r} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`);
  set(1, `<< /Type /Catalog /Pages 2 0 R${acroForm ? ` /AcroForm ${acroForm} 0 R` : ''} >>`);

  const chunks = [Buffer.from('%PDF-1.7\n%âãÏÓ\n', 'binary')];
  const offsets = [0]; let length = chunks[0].length;
  objects.forEach((obj, idx) => {
    offsets.push(length);
    const wrapped = Buffer.concat([Buffer.from(`${idx+1} 0 obj\n`, 'binary'), obj, Buffer.from('\nendobj\n','binary')]);
    chunks.push(wrapped); length += wrapped.length;
  });
  const xrefOffset = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) xref += `${String(offsets[i]).padStart(10,'0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(Buffer.from(xref, 'binary'));
  return { buffer: Buffer.concat(chunks), warnings: [...(images.some((im) => im.components === 4) ? ['CMYK JPEGs are embedded as supplied; some viewers may render colour differently.'] : []), 'Built-in PDF fonts are used; unsupported Unicode characters are replaced with ?.'], pageCount: pageRefs.length };
}
