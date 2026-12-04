import { makeZip } from './binary.js';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';

export function xmlEscape(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}
function safeName(name, fallback) {
  const n = String(name || fallback).replace(/[\\/:*?"<>|]/g, '-').trim();
  return n.slice(0, 80) || fallback;
}
function docxRun(text, options = {}) {
  const props = [];
  if (options.bold) props.push('<w:b/>');
  if (options.italic) props.push('<w:i/>');
  if (options.underline) props.push('<w:u w:val="single"/>');
  if (options.color) props.push(`<w:color w:val="${xmlEscape(options.color.replace('#',''))}"/>`);
  if (options.fontSize) props.push(`<w:sz w:val="${Math.round(Number(options.fontSize) * 2)}"/>`);
  if (options.font) props.push(`<w:rFonts w:ascii="${xmlEscape(options.font)}" w:hAnsi="${xmlEscape(options.font)}"/>`);
  return `<w:r>${props.length ? `<w:rPr>${props.join('')}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
}
function docxParagraph(item, defaultFont) {
  const o = typeof item === 'string' ? { text: item } : item || {};
  const style = ['title','subtitle','heading1','heading2','heading3'].includes(o.style) ? `<w:pStyle w:val="${({title:'Title',subtitle:'Subtitle',heading1:'Heading1',heading2:'Heading2',heading3:'Heading3'})[o.style]}"/>` : '';
  const align = ['left','center','right','both'].includes(o.align) ? `<w:jc w:val="${o.align}"/>` : '';
  const after = Number.isFinite(Number(o.spacingAfter)) ? `<w:spacing w:after="${Math.max(0, Math.min(2400, Number(o.spacingAfter)))}"/>` : '';
  const pPr = style || align || after ? `<w:pPr>${style}${align}${after}</w:pPr>` : '';
  const runs = Array.isArray(o.runs) ? o.runs.map((r) => docxRun(r.text, { ...r, font: r.font || defaultFont })).join('') : docxRun(o.text ?? '', { ...o, font: o.font || defaultFont });
  return `<w:p>${pPr}${runs}</w:p>`;
}
function docxTable(rows, defaultFont) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const body = rows.map((row, ri) => `<w:tr>${(Array.isArray(row) ? row : [row]).map((cell) => {
    const text = typeof cell === 'object' ? cell.text : cell;
    const bold = (typeof cell === 'object' && cell.bold) || ri === 0;
    const fill = ri === 0 ? '<w:shd w:fill="EAF0F7"/>' : '';
    return `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/>${fill}</w:tcPr>${docxParagraph({ text: text ?? '', bold, font: defaultFont })}</w:tc>`;
  }).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="B8C4D2"/><w:left w:val="single" w:sz="4" w:color="B8C4D2"/><w:bottom w:val="single" w:sz="4" w:color="B8C4D2"/><w:right w:val="single" w:sz="4" w:color="B8C4D2"/><w:insideH w:val="single" w:sz="4" w:color="D5DDE6"/><w:insideV w:val="single" w:sz="4" w:color="D5DDE6"/></w:tblBorders></w:tblPr>${body}</w:tbl>`;
}
export function makeDocx(input = {}) {
  const font = safeName(input.fontFamily, 'Aptos');
  const blocks = [];
  if (input.title) blocks.push(docxParagraph({ text: input.title, style: 'title' }, font));
  for (const block of (input.blocks || [])) {
    if (typeof block === 'string' || block.type === 'paragraph' || block.type === 'heading') {
      const b = typeof block === 'string' ? { text: block } : block;
      blocks.push(docxParagraph({ ...b, style: b.style || (b.type === 'heading' ? `heading${Math.min(3, Math.max(1, Number(b.level) || 1))}` : undefined) }, font));
    } else if (block.type === 'table') blocks.push(docxTable(block.rows, font));
    else if (block.type === 'pageBreak') blocks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    else if (block.type === 'list') for (const item of (block.items || [])) blocks.push(docxParagraph({ text: `• ${item}` }, font));
  }
  if (!blocks.length) blocks.push(docxParagraph({ text: input.text || ' ' }, font));
  const page = input.page || {};
  const width = Math.round((Number(page.widthIn) || 8.27) * 1440);
  const height = Math.round((Number(page.heightIn) || 11.69) * 1440);
  const margin = Math.round((Number(page.marginIn) || 0.75) * 1440);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${blocks.join('')}<w:sectPr><w:pgSz w:w="${width}" w:h="${height}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${xmlEscape(font)}" w:hAnsi="${xmlEscape(font)}"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:rPr><w:i/><w:sz w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="19324D"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`;
  return makeZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
  ]);
}

function columnName(n) {
  let s = ''; let x = n + 1;
  while (x > 0) { const r = (x - 1) % 26; s = String.fromCharCode(65 + r) + s; x = Math.floor((x - 1) / 26); }
  return s;
}
function excelCell(value, ref) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
  if (typeof value === 'object' && value.formula) return `<c r="${ref}"><f>${xmlEscape(String(value.formula).replace(/^=/,''))}</f>${value.value !== undefined ? `<v>${xmlEscape(value.value)}</v>` : ''}</c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}
export function makeXlsx(input = {}) {
  const sheets = Array.isArray(input.sheets) && input.sheets.length ? input.sheets : [{ name: 'Sheet1', rows: input.rows || [] }];
  if (sheets.length > 20) throw new Error('XLSX supports at most 20 worksheets per request');
  const entries = [];
  const names = new Set();
  const sheetOverrides = [];
  const sheetRels = [];
  const workbookSheets = [];
  sheets.forEach((sheet, idx) => {
    const name = safeName(sheet.name, `Sheet${idx + 1}`).slice(0, 31);
    if (names.has(name.toLowerCase())) throw new Error(`Duplicate worksheet name: ${name}`);
    names.add(name.toLowerCase());
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    if (rows.length > 5000) throw new Error('XLSX row limit exceeded (5000)');
    const rowXml = rows.map((row, ri) => {
      const cells = (Array.isArray(row) ? row : [row]).map((v, ci) => excelCell(v, `${columnName(ci)}${ri + 1}`)).join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    }).join('');
    const maxCols = Math.max(1, ...rows.map((r) => Array.isArray(r) ? r.length : 1));
    const lastCol = columnName(maxCols - 1);
    const autoFilter = sheet.autoFilter ? `<autoFilter ref="A1:${lastCol}${Math.max(1, rows.length)}"/>` : '';
    entries.push({ name: `xl/worksheets/sheet${idx + 1}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastCol}${Math.max(1,rows.length)}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><sheetData>${rowXml}</sheetData>${autoFilter}</worksheet>` });
    sheetOverrides.push(`<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    sheetRels.push(`<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`);
    workbookSheets.push(`<sheet name="${xmlEscape(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`);
  });
  entries.push(
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetOverrides.join('')}</Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets.join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels.join('')}</Relationships>` },
  );
  return makeZip(entries);
}

function pptTextShape(id, text, x, y, w, h, options = {}) {
  const lines = String(text ?? '').split('\n');
  const runs = lines.map((line, i) => `<a:p><a:pPr algn="${options.align || 'l'}"/><a:r><a:rPr lang="en-US" sz="${options.fontSize || 2200}" b="${options.bold ? 1 : 0}"/><a:t>${xmlEscape(line)}</a:t></a:r><a:endParaRPr lang="en-US"/></a:p>`).join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"/><a:lstStyle/>${runs}</p:txBody></p:sp>`;
}
export function makePptx(input = {}) {
  const slides = Array.isArray(input.slides) && input.slides.length ? input.slides : [{ title: input.title || 'ArixDev presentation', body: input.text || '' }];
  if (slides.length > 50) throw new Error('PPTX supports at most 50 slides per request');
  const entries = [];
  const sldIds = []; const rels = [];
  const slideContentTypes = [];
  slides.forEach((slide, idx) => {
    const title = slide.title || '';
    const body = Array.isArray(slide.bullets) ? slide.bullets.map((x) => `• ${x}`).join('\n') : (slide.body || slide.text || '');
    const shapes = pptTextShape(2, title, 700000, 450000, 10800000, 1000000, { fontSize: 3000, bold: true }) + pptTextShape(3, body, 900000, 1750000, 10600000, 4700000, { fontSize: 2000 });
    entries.push({ name: `ppt/slides/slide${idx + 1}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>` });
    entries.push({ name: `ppt/slides/_rels/slide${idx + 1}.xml.rels`, data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>' });
    sldIds.push(`<p:sldId id="${256 + idx}" r:id="rId${idx + 2}"/>`);
    rels.push(`<Relationship Id="rId${idx + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx + 1}.xml"/>`);
    slideContentTypes.push(`<Override PartName="/ppt/slides/slide${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
  });
  entries.push(
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>${slideContentTypes.join('')}<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>' },
    { name: 'ppt/presentation.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds.join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
    { name: 'ppt/_rels/presentation.xml.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${rels.join('')}</Relationships>` },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: '<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap accent1="4472C4" accent2="ED7D31" accent3="A5A5A5" accent4="FFC000" accent5="5B9BD5" accent6="70AD47" bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" hlink="0563C1" folHlink="954F72"/><p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>' },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>' },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: '<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>' },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>' },
    { name: 'ppt/theme/theme1.xml', data: '<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="ArixDev"><a:themeElements><a:clrScheme name="Arix"><a:dk1><a:srgbClr val="172B3A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="EAF0F7"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Arix"><a:majorFont><a:latin typeface="Aptos Display"/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/></a:minorFont></a:fontScheme><a:fmtScheme name="Arix"><a:fillStyleLst/><a:lnStyleLst/><a:effectStyleLst/><a:bgFillStyleLst/></a:fmtScheme></a:themeElements></a:theme>' },
  );
  return makeZip(entries);
}

export function makeEpub(input = {}) {
  const title = xmlEscape(input.title || 'Untitled');
  const author = xmlEscape(input.author || 'ArixDev');
  const chapters = Array.isArray(input.chapters) && input.chapters.length ? input.chapters : [{ title: 'Chapter 1', content: input.text || '' }];
  if (chapters.length > 100) throw new Error('EPUB supports at most 100 chapters');
  const entries = [{ name: 'mimetype', data: 'application/epub+zip', store: true }];
  entries.push({ name: 'META-INF/container.xml', data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' });
  const manifest = []; const spine = []; const nav = [];
  chapters.forEach((chapter, idx) => {
    const id = `chapter${idx + 1}`; const heading = xmlEscape(chapter.title || `Chapter ${idx + 1}`);
    const content = Array.isArray(chapter.blocks) ? chapter.blocks.map((b) => `<p>${xmlEscape(typeof b === 'string' ? b : b.text || '')}</p>`).join('') : String(chapter.content || chapter.text || '').split(/\n\s*\n/).map((p) => `<p>${xmlEscape(p).replace(/\n/g,'<br/>')}</p>`).join('');
    entries.push({ name: `OEBPS/${id}.xhtml`, data: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${heading}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><h1>${heading}</h1>${content}</body></html>` });
    manifest.push(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`); spine.push(`<itemref idref="${id}"/>`); nav.push(`<li><a href="${id}.xhtml">${heading}</a></li>`);
  });
  entries.push({ name: 'OEBPS/style.css', data: 'body{font-family:serif;line-height:1.55;margin:5%;}h1{font-family:sans-serif;}' });
  entries.push({ name: 'OEBPS/nav.xhtml', data: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>${nav.join('')}</ol></nav></body></html>` });
  entries.push({ name: 'OEBPS/content.opf', data: `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:${cryptoRandomId()}</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>${xmlEscape(input.language || 'en')}</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="style" href="style.css" media-type="text/css"/>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>` });
  return makeZip(entries);
}
function cryptoRandomId() {
  return 'arixdev-' + randomBytes(16).toString('hex');
}
