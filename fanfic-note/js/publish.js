/* ===== publish.js: exportar para publicar (EPUB, Word, copiar para AO3 / Wattpad) e importar (.txt, .md, .docx) ===== */
import { makeZip, readZip } from './zip.js';
import { sanitizeDom, footnotes, toXhtml, toPlain, esc, mdToHtml, wordCount } from './text.js';

const prep = content => { const dom = sanitizeDom(content || ''), notes = footnotes(dom); return { dom, notes }; };   // HTML limpio + notas al pie numeradas
const dataUri = uri => { const m = /^data:([^;,]+);base64,(.*)$/s.exec(uri || ''); return m ? { mime: m[1], bytes: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) } : null; };

/* ===== SECCIÓN: EPUB 3 (portada, página de título, índice, capítulos con imágenes y notas) ===== */
const CSS = 'body{font-family:Georgia,serif;line-height:1.5}h1,h2{text-align:center}p{margin:0 0 .8em;text-indent:1.2em}hr{border:0;text-align:center}hr:after{content:"* * *"}blockquote{margin:1em 1.5em;font-style:italic}.by,.desc{text-indent:0;text-align:center}.cover{text-align:center}img{max-width:100%}';
export function buildEpub({ title, author, description, cover, chapters }) {
  const lang = 'es', id = 'urn:uuid:' + crypto.randomUUID(), mod = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const XH = (t, body) => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}"><head><meta charset="utf-8"/><title>${esc(t)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>${body}</body></html>`;
  const files = [{ name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: '<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
    { name: 'OEBPS/style.css', data: CSS }];
  const man = [], spine = [], toc = []; let n = 0, coverId = '';
  const addImg = (uri, prefix) => {                                   // guarda una imagen como archivo del EPUB y devuelve su ruta
    const b = dataUri(uri), ext = b && ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' })[b.mime]; if (!ext) return null;
    const href = `img/${prefix}${++n}.${ext}`; files.push({ name: 'OEBPS/' + href, data: b.bytes }); man.push(`<item id="i${n}" href="${href}" media-type="${b.mime}"/>`); return { href, id: 'i' + n };
  };
  const cv = cover && addImg(cover, 'cover');
  if (cv) {
    coverId = cv.id; man[man.length - 1] = man[man.length - 1].replace('/>', ' properties="cover-image"/>');
    files.push({ name: 'OEBPS/cover.xhtml', data: XH('Portada', `<div class="cover"><img src="${cv.href}" alt="Portada"/></div>`) });
    man.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>'); spine.push('<itemref idref="cover"/>');
  }
  files.push({ name: 'OEBPS/title.xhtml', data: XH(title, `<h1>${esc(title)}</h1>${author ? `<p class="by">${esc(author)}</p>` : ''}${description ? `<p class="desc">${esc(description)}</p>` : ''}`) });
  man.push('<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>'); spine.push('<itemref idref="title"/>');
  chapters.forEach((c, i) => {
    const { dom, notes } = prep(c.content), name = c.title || `Capítulo ${i + 1}`;
    dom.querySelectorAll('img').forEach(im => { const r = addImg(im.getAttribute('src'), `c${i + 1}-`); r ? im.setAttribute('src', r.href) : im.remove(); });
    const body = `<h2>${esc(name)}</h2>` + toXhtml(dom) + (notes.length ? `<hr/><h3>Notas</h3><ol>${notes.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : '');
    files.push({ name: `OEBPS/ch${i + 1}.xhtml`, data: XH(name, body) });
    man.push(`<item id="ch${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`); spine.push(`<itemref idref="ch${i + 1}"/>`); toc.push(`<li><a href="ch${i + 1}.xhtml">${esc(name)}</a></li>`);
  });
  files.push({ name: 'OEBPS/nav.xhtml', data: XH('Índice', `<nav epub:type="toc" id="toc"><h1>Índice</h1><ol>${toc.join('')}</ol></nav>`) });
  man.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>', '<item id="css" href="style.css" media-type="text/css"/>');
  files.push({ name: 'OEBPS/content.opf', data: `<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid" xml:lang="${lang}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bid">${id}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:language>${lang}</dc:language>${author ? `<dc:creator>${esc(author)}</dc:creator>` : ''}${description ? `<dc:description>${esc(description)}</dc:description>` : ''}<meta property="dcterms:modified">${mod}</meta>${coverId ? `<meta name="cover" content="${coverId}"/>` : ''}</metadata><manifest>${man.join('')}</manifest><spine>${spine.join('')}</spine></package>` });
  return new Blob([makeZip(files)], { type: 'application/epub+zip' });
}

/* ===== SECCIÓN: Word (.docx) escrito a mano: títulos, negrita, cursiva, subrayado, tachado, listas, citas y notas ===== */
const X = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (t, f = {}) => `<w:r>${f.b || f.i || f.u || f.s ? `<w:rPr>${f.b ? '<w:b/>' : ''}${f.i ? '<w:i/>' : ''}${f.u ? '<w:u w:val="single"/>' : ''}${f.s ? '<w:strike/>' : ''}</w:rPr>` : ''}<w:t xml:space="preserve">${X(t)}</w:t></w:r>`;
const runs = (node, f = {}) => [...node.childNodes].map(n => n.nodeType === 3 ? (n.nodeValue ? run(n.nodeValue, f) : '') : n.nodeType !== 1 ? '' : n.tagName === 'BR' ? '<w:r><w:br/></w:r>' : n.tagName === 'IMG' ? '' : runs(n, { b: f.b || /^(B|STRONG)$/.test(n.tagName), i: f.i || /^(I|EM)$/.test(n.tagName), u: f.u || n.tagName === 'U', s: f.s || n.tagName === 'S' })).join('');
const para = (inner, { style, jc, ind, pb } = {}) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${pb ? '<w:pageBreakBefore/>' : ''}${ind ? `<w:ind w:left="${ind}"/>` : ''}${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${inner}</w:p>`;
const blocks = root => [...root.children].map(el => {
  const t = el.tagName;
  if (t === 'P') return para(runs(el));
  if (/^H[1-3]$/.test(t)) return para(runs(el), { style: 'Heading' + (+t[1] + 1) });
  if (t === 'HR') return para(run('* * *'), { jc: 'center' });
  if (t === 'BLOCKQUOTE') return para(runs(el, { i: true }), { ind: 720 });
  if (t === 'UL' || t === 'OL') return [...el.children].map((li, i) => para(run(t === 'UL' ? '• ' : `${i + 1}. `) + runs(li), { ind: 720 })).join('');
  return '';
}).join('');
export function buildDocx({ title, author, description, chapters, titlePage = true }) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  let body = titlePage ? para(run(title), { style: 'Title' }) + (author ? para(run(author), { style: 'Subtitle' }) : '') + (description ? para(run(description), { jc: 'center' }) : '') : '';
  chapters.forEach((c, i) => {
    const { dom, notes } = prep(c.content);
    body += para(run(c.title || `Capítulo ${i + 1}`), { style: 'Heading1', pb: titlePage || i > 0 }) + blocks(dom) + (notes.length ? para(run('Notas'), { style: 'Heading3' }) + notes.map((t, k) => para(run(`${k + 1}. ${t}`))).join('') : '');
  });
  const st = (id, name, ppr, rpr) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/><w:sz w:val="24"/><w:lang w:val="es-MX"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    st('Title', 'Title', '<w:spacing w:before="2400" w:after="240"/><w:jc w:val="center"/>', '<w:b/><w:sz w:val="56"/>') + st('Subtitle', 'Subtitle', '<w:jc w:val="center"/>', '<w:i/><w:sz w:val="28"/>') +
    st('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="240" w:after="240"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="36"/>') + st('Heading2', 'heading 2', '<w:keepNext/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="30"/>') +
    st('Heading3', 'heading 3', '<w:keepNext/><w:outlineLvl w:val="2"/>', '<w:b/><w:sz w:val="26"/>') + st('Heading4', 'heading 4', '<w:keepNext/><w:outlineLvl w:val="3"/>', '<w:b/><w:i/>') + '</w:styles>';
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return new Blob([makeZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>` },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'word/document.xml', data: doc }, { name: 'word/styles.xml', data: styles }])], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

/* ===== SECCIÓN: copiar para AO3 (código HTML) y para Wattpad u otros (texto con formato) ===== */
export function siteCopy(content, mode) {
  const { dom, notes } = prep(content); dom.querySelectorAll('img').forEach(i => i.remove());
  if (notes.length) dom.insertAdjacentHTML('beforeend', `<hr><p><strong>Notas</strong></p><ol>${notes.map(t => `<li>${esc(t)}</li>`).join('')}</ol>`);
  return mode === 'ao3' ? { html: '', text: dom.innerHTML.replace(/<hr>/g, '<hr />').replace(/<br>/g, '<br />') } : { html: dom.innerHTML, text: toPlain(dom) };
}

/* ===== SECCIÓN: importar .txt, .md y .docx dividiendo en capítulos ===== */
const HEAD = /^\s*((cap[ií]tulo|chapter|parte|part)\s+(\d+|[ivxlc]+|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|one|two|three|four|five|six|seven|eight|nine|ten)\b.{0,70}|(pr[oó]logo|ep[ií]logo|prologue|epilogue|interludio)\b.{0,60})$/i;
function splitBy(lines, test) {                                       // test(línea) → título del capítulo o null
  const out = []; let cur = { title: '', lines: [] };
  for (const l of lines) { const t = test(l); if (t !== null) { if (cur.title || cur.lines.join('').trim()) out.push(cur); cur = { title: t, lines: [] }; } else cur.lines.push(l); }
  if (cur.title || cur.lines.join('').trim()) out.push(cur); return out;
}
function fromTxt(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'), dense = lines.filter(l => !l.trim()).length / Math.max(1, lines.length) < 0.05;   // sin líneas en blanco: cada línea es un párrafo
  const html = ls => (dense ? ls.join('\n').split('\n') : ls.join('\n').split(/\n\s*\n/)).map(p => { const t = p.trim(); return !t ? '' : /^([*\-_~=]\s*){3,}$/.test(t) ? '<hr>' : '<p>' + esc(t).replace(/\n/g, '<br>') + '</p>'; }).join('');
  const cs = splitBy(lines, l => { const m = /^#{1,2}\s+(.*)$/.exec(l); return m ? m[1].trim() : HEAD.test(l) && l.trim().length <= 80 ? l.trim() : null; });
  return { title: '', chapters: cs.map(c => ({ title: c.title, html: html(c.lines) })) };
}
function fromMd(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'), lv = l => { const m = /^(#{1,2})\s+(.*)$/.exec(l); return m ? [m[1].length, m[2].trim()] : null; };
  const h1 = lines.filter(l => lv(l)?.[0] === 1).length, h2 = lines.filter(l => lv(l)?.[0] === 2).length; let title = '', at = 1;
  if (h1 === 1 && h2 >= 2) { title = lv(lines.find(l => lv(l)?.[0] === 1))[1]; at = 2; } else if (!h1) at = 2;
  const cs = splitBy(lines.filter(l => !(title && lv(l)?.[0] === 1)), l => { const x = lv(l); return x && x[0] === at ? x[1] : null; });
  return { title, chapters: cs.map(c => ({ title: c.title, html: mdToHtml(c.lines.join('\n')) })) };
}
async function fromDocx(buf) {
  const z = await readZip(buf); if (!z['word/document.xml']) throw new Error('No es un archivo .docx');
  const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', q = (el, t) => [...el.getElementsByTagNameNS(NS, t)];
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(await z['word/document.xml']()), 'application/xml');
  const on = (rp, t) => { const e = rp && q(rp, t)[0]; return !!e && !['0', 'false', 'none'].includes(e.getAttributeNS(NS, 'val')); };
  const chapters = []; let title = '', cur = { title: '', html: '' };
  const push = () => { if (cur.html.trim()) chapters.push(cur); cur = { title: '', html: '' }; };
  for (const p of [...(q(doc, 'body')[0]?.children || [])]) {
    if (p.localName !== 'p') continue;
    const style = q(p, 'pStyle')[0]?.getAttributeNS(NS, 'val') || '', ol = q(p, 'outlineLvl')[0]?.getAttributeNS(NS, 'val'), text = p.textContent.trim();
    const hm = /^(heading|ttulo|titulo|t[ií]tulo)\s*([1-6])$/i.exec(style), level = hm ? +hm[2] : ol != null && +ol < 9 ? +ol + 1 : 0;
    if (/^(title|ttulo|titulo|t[ií]tulo)$/i.test(style) && !title) { title = text; continue; }
    if (!text) continue;
    if (level && level <= 2) { push(); cur.title = text; continue; }
    if (level) { cur.html += `<h3>${esc(text)}</h3>`; continue; }
    if (/^([*\-–—•~=#]\s*){3,}$/.test(text)) { cur.html += '<hr>'; continue; }
    cur.html += '<p>' + q(p, 'r').map(r => {
      const rp = q(r, 'rPr')[0]; let s = [...r.childNodes].map(n => n.localName === 't' ? esc(n.textContent) : n.localName === 'tab' ? ' ' : n.localName === 'br' ? '<br>' : '').join('');
      if (!s) return ''; if (on(rp, 'b')) s = `<b>${s}</b>`; if (on(rp, 'i')) s = `<i>${s}</i>`; if (on(rp, 'u')) s = `<u>${s}</u>`; if (on(rp, 'strike')) s = `<s>${s}</s>`; return s;
    }).join('') + '</p>';
  }
  push(); if (title && chapters.length > 1 && !chapters[0].title) chapters.shift();   // portada del documento (autor, descripción): no es un capítulo
  return { title, chapters };
}
export async function parseImport(file) {                             // → { title, chapters: [{ title, html, wordCount }] }
  const ext = (file.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase(), base = file.name.replace(/\.[^.]+$/, '');
  const r = ext === 'docx' ? await fromDocx(await file.arrayBuffer()) : ext === 'md' || ext === 'markdown' ? fromMd(await file.text()) : fromTxt(await file.text());
  r.chapters = r.chapters.filter(c => c.html.trim()).map(c => ({ title: c.title || '', html: c.html, wordCount: wordCount(c.html) }));
  if (!r.chapters.length) throw new Error('el archivo no tiene texto');
  return { title: r.title || base, chapters: r.chapters };
}
