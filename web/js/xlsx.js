// ملف Excel حقيقي (‎.xlsx) بورقة واحدة من اليمين لليسار، بلا مكتبات: ملفات XML داخل ZIP غير مضغوط.

// محارف التحكم ممنوعة في XML وتجعل Excel يرفض الملف.
const x = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const serial = (d) => { const [y, m, day] = d.split('-').map(Number); return Date.UTC(y, m - 1, day) / 864e5 + 25569; };

/** أنماط الخلايا (cellXfs): 0 عادي · 1 عريض · 2 مبلغ · 3 تاريخ */
function cell(v, ref, bold) {
  if (v === '' || v == null) return '';
  if (typeof v === 'object') return 'm' in v ? `<c r="${ref}" s="2"><v>${v.m / 100}</v></c>` : `<c r="${ref}" s="3"><v>${serial(v.d)}</v></c>`;
  if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
}

/** rows: انظر reports.tableRows ← Uint8Array */
export function makeXlsx(rows) {
  const NS = 'http://schemas.openxmlformats.org', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const REL = `${NS}/officeDocument/2006/relationships`;
  const sheet = `<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>`
    + `<cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="11" width="17" customWidth="1"/></cols><sheetData>`
    + rows.map((r, i) => `<row r="${i + 1}">${r.map((v, k) => cell(v, String.fromCharCode(65 + k) + (i + 1), r.bold)).join('')}</row>`).join('')
    + '</sheetData></worksheet>';
  return zip({
    '[Content_Types].xml': `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="التقرير" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': HEAD + sheet,
  });
}

function crc32(b) {
  let c = ~0;
  for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
  return ~c >>> 0;
}

/** ZIP بلا ضغط: {اسم: نص} ← Uint8Array */
function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = [];
  let at = 0;
  const rec = (sig, name, f, extra, tail) => {
    const h = new DataView(new ArrayBuffer(tail ? 46 : 30));
    let o = 0;
    const u16 = (v) => { h.setUint16(o, v, true); o += 2; }, u32 = (v) => { h.setUint32(o, v, true); o += 4; };
    u32(sig); if (tail) u16(20);
    u16(20); u16(0x800); u16(0); u16(0); u16(0x21);   // UTF-8، بلا ضغط، تاريخ 1980-01-01
    u32(f.crc); u32(f.data.length); u32(f.data.length); u16(name.length); u16(0);
    if (tail) { u16(0); u16(0); u16(0); u32(0); u32(extra); }
    return [new Uint8Array(h.buffer), name];
  };
  const total = (list) => list.reduce((t, b) => t + b.length, 0);
  for (const [n, text] of Object.entries(files)) {
    const name = enc.encode(n), data = enc.encode(text), f = { data, crc: crc32(data) };
    const local = [...rec(0x04034b50, name, f), data];
    dir.push(...rec(0x02014b50, name, f, at, true));
    parts.push(...local); at += total(local);
  }
  const end = new DataView(new ArrayBuffer(22)), n = Object.keys(files).length;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, n, true); end.setUint16(10, n, true);
  end.setUint32(12, total(dir), true); end.setUint32(16, at, true);
  const all = [...parts, ...dir, new Uint8Array(end.buffer)], out = new Uint8Array(total(all));
  let p = 0;
  for (const b of all) { out.set(b, p); p += b.length; }
  return out;
}
