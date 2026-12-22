// رسم التقرير كصورة PNG (لوحة Canvas) للمشاركة عبر واتساب أو غيره.
// الصورة دائماً بخلفية فاتحة لتكون واضحة عند الإرسال، والنص من اليمين لليسار.

const W = 1080, PAD = 56, S = 1;   // العرض بالبكسل
const C = {
  bg: '#f2f2f7', card: '#ffffff', text: '#111114', muted: '#6e6e73', sep: '#e3e3e8',
  accent: '#0d7c66', success: '#1f9d55', danger: '#e5341f',
};
const FONT = '"IBM Plex Sans Arabic", -apple-system, BlinkMacSystemFont, "SF Arabic", "Segoe UI", Tahoma, sans-serif';
const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;

/**
 * model = {
 *   title, subtitle, period,
 *   kpis: [{ label, value, note?, tone? }],
 *   chart: { title, max, series: [{ key: 'inc'|'exp', label }], groups: [{ label, inc, exp }] } | null,
 *   sections: [{ title, total?, tone?, rows: [{ title, sub?, value, strike? }], more?, foot? }],
 *   footer
 * }
 */
export function renderReport(model) {
  // قياس الارتفاع أولاً ثم الرسم الفعلي على اللوحة نفسها.
  const probe = document.createElement('canvas').getContext('2d');
  const height = layout(probe, model, false);
  const canvas = document.createElement('canvas');
  canvas.width = W * S; canvas.height = height * S;
  const ctx = canvas.getContext('2d');
  ctx.scale(S, S);
  layout(ctx, model, true);
  return canvas;
}

/** صفحات A4 لملف PDF: [{url, w, h}] بصيغة JPEG. تُقص بين الصفوف لا في وسطها. */
export function renderPages(model) {
  const H = Math.round(W * 297 / 210), K = 1.5, TOP = 44, FOOT = 64;
  const breaks = [];
  const total = layout(document.createElement('canvas').getContext('2d'), model, false, breaks);
  const parts = [];
  for (let start = 0; start < total;) {
    const limit = start + H - FOOT - (start ? TOP : 0);
    const end = limit >= total ? total : Math.max(...breaks.filter((b) => b <= limit && b > start), start + 1);
    parts.push([start, end === start + 1 ? limit : end]);
    start = parts.at(-1)[1];
  }
  return parts.map(([start, end], i) => {
    const canvas = document.createElement('canvas');
    canvas.width = W * K; canvas.height = H * K;
    const ctx = canvas.getContext('2d');
    ctx.scale(K, K);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.save();
    const off = start ? TOP : 0;
    ctx.beginPath(); ctx.rect(0, off, W, end - start); ctx.clip();
    ctx.translate(0, off - start);
    layout(ctx, model, true, null, [start, end]);
    ctx.restore();
    ctx.direction = 'ltr';
    if (parts.length > 1) text(ctx, `${i + 1} / ${parts.length}`, W / 2, H - 24, font(20), C.muted, 'center');
    return { url: canvas.toDataURL('image/jpeg', .9), w: canvas.width, h: canvas.height };
  });
}

/** تحويل اللوحة إلى ملف PNG بشكل متزامن (يحافظ على «لمسة المستخدم» المطلوبة للمشاركة في iOS). */
export function canvasToFile(canvas, name) {
  const url = canvas.toDataURL('image/png');
  const bin = atob(url.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { url, file: new File([bytes], name, { type: 'image/png' }) };
}

/** draw=false: قياس فقط، ويملأ breaks بمواضع القص المسموحة. win: الجزء الظاهر [من، إلى] لتخطي ما خارجه. */
function layout(ctx, m, draw, breaks = null, win = null) {
  ctx.direction = 'rtl';
  ctx.textBaseline = 'alphabetic';
  const R = W - PAD, L = PAD, inner = W - PAD * 2;
  let y = 0;

  if (draw) { ctx.fillStyle = C.bg; ctx.fillRect(0, win ? win[0] : 0, W, win ? win[1] - win[0] : 1e5); }

  // الترويسة
  if (draw) {
    ctx.fillStyle = C.accent; ctx.fillRect(0, 0, W, 236);
    text(ctx, fit(ctx, m.brand || '', 300, font(28, 600)), L, 84, font(28, 600), 'rgba(255,255,255,.9)', 'left');
    text(ctx, fit(ctx, m.title, inner - 330, font(52, 600)), R, 96, font(52, 600), '#ffffff');
    text(ctx, fit(ctx, m.subtitle, inner, font(34, 600)), R, 152, font(34, 600), 'rgba(255,255,255,.92)');
    text(ctx, fit(ctx, m.period, inner, font(28)), R, 202, font(28), 'rgba(255,255,255,.85)');
  }
  y = 236 + 36;

  // المؤشرات: بطاقتان في كل صف
  const gap = 20, kw = (inner - gap) / 2, kh = 156;
  m.kpis.forEach((k, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = R - kw - col * (kw + gap), ky = y + row * (kh + gap);
    if (!draw) return;
    card(ctx, x, ky, kw, kh);
    text(ctx, k.label, x + kw - 28, ky + 48, font(27), C.muted);
    text(ctx, fit(ctx, k.value, kw - 56, font(46, 700)), x + kw - 28, ky + 106, font(46, 700), C.text);
    if (k.note) text(ctx, fit(ctx, k.note, kw - 56, font(23, 600)), x + kw - 28, ky + 140, font(23, 600), k.tone === 'bad' ? C.danger : k.tone === 'ok' ? C.success : C.muted);
  });
  y += Math.ceil(m.kpis.length / 2) * (kh + gap) + 16;

  // الرسم البياني
  if (m.chart) {
    y = head(ctx, m.chart.title, null, null, y, draw);
    const ch = 330;
    if (draw) {
      card(ctx, L, y, inner, ch);
      const { groups, series, max } = m.chart, n = groups.length, color = { inc: C.success, exp: C.danger };
      // مفتاح الألوان
      let lx = R - 28;
      for (const s of series) {
        ctx.fillStyle = color[s.key]; roundRect(ctx, lx - 18, y + 26, 18, 18, 5, true);
        text(ctx, s.label, lx - 28, y + 43, font(23), C.muted);
        lx -= 28 + ctx.measureText(s.label).width + 32;
      }
      const area = { x: L + 28, w: inner - 56, top: y + 72, bottom: y + ch - 62 };
      const slot = area.w / n, bw = Math.max(4, Math.min(44, (slot * 0.62) / series.length)), step = Math.ceil(n / 7);
      ctx.strokeStyle = C.sep; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(area.x, area.bottom + 1); ctx.lineTo(area.x + area.w, area.bottom + 1); ctx.stroke();
      // الزمن من اليمين (الأقدم) إلى اليسار (الأحدث) كما في شاشة التطبيق
      groups.forEach((g, i) => {
        const cx = area.x + area.w - slot * i - slot / 2, full = series.length * bw + (series.length - 1) * 4;
        series.forEach((s, k) => {
          if (!g[s.key]) return;
          const h = Math.max(3, (g[s.key] / max) * (area.bottom - area.top));
          ctx.fillStyle = color[s.key];
          roundRect(ctx, cx + full / 2 - bw - k * (bw + 4), area.bottom - h, bw, h, Math.min(6, bw / 2), true);
        });
        if (i % step === 0) text(ctx, g.label, cx, area.bottom + 42, font(22), C.muted, 'center');
      });
    }
    y += ch + 28;
  }

  // الأقسام: الترتيب، التفاصيل، المحذوفات
  for (const s of m.sections) {
    if (!s.rows.length) continue;
    breaks?.push(y);
    y = head(ctx, s.title, s.total, s.tone, y, draw);
    const rh = 104, more = s.more ? 64 : 0, h = s.rows.length * rh + more;
    if (breaks) s.rows.forEach((_, i) => { if (i) breaks.push(y + i * rh); });
    if (draw) {
      card(ctx, L, y, inner, h);
      s.rows.forEach((r, i) => {
        const ry = y + i * rh;
        if (win && (ry + rh < win[0] || ry > win[1])) return;
        if (i) { ctx.fillStyle = C.sep; ctx.fillRect(L + 28, ry, inner - 28, 2); }
        const valW = 300;
        const color = r.strike || r.tone === 'out' ? C.danger : r.tone === 'in' ? C.success : C.text;
        text(ctx, fit(ctx, r.title, inner - valW - 56, font(30, 600)), R - 28, ry + (r.sub ? 46 : 62), font(30, 600), color);
        if (r.sub) text(ctx, fit(ctx, r.sub, inner - valW - 56, font(23)), R - 28, ry + 84, font(23), C.muted);
        text(ctx, r.value, L + 28, ry + 62, font(32, 700), color, 'left');
        if (r.strike) {
          const tw = ctx.measureText(r.value).width;
          ctx.fillStyle = C.danger; ctx.fillRect(L + 28, ry + 50, tw, 3);
        }
      });
      if (s.more) text(ctx, s.more, R - 28, y + h - 24, font(24), C.muted);
    }
    y += h + 14;
    if (s.foot) { if (draw) text(ctx, s.foot, R - 8, y + 26, font(22), C.muted); y += 44; }
    y += 18;
  }

  // التذييل
  if (draw) text(ctx, m.footer, W / 2, y + 40, font(22), C.muted, 'center');
  return y + 80;
}

function head(ctx, title, total, tone, y, draw) {
  if (draw) {
    text(ctx, title, W - PAD - 8, y + 30, font(26, 600), C.muted);
    if (total) text(ctx, total, PAD + 8, y + 30, font(26, 700), tone === 'bad' ? C.danger : C.muted, 'left');
  }
  return y + 50;
}

function text(ctx, s, x, y, f, color, align = 'right') {
  ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align;
  ctx.fillText(String(s ?? ''), x, y);
}

/** قص النص الطويل بإضافة «…» حتى يتسع. */
function fit(ctx, s, max, f) {
  ctx.font = f;
  s = String(s ?? '');
  if (ctx.measureText(s).width <= max) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}

function card(ctx, x, y, w, h) {
  ctx.fillStyle = C.card;
  roundRect(ctx, x, y, w, h, 24, true);
}

function roundRect(ctx, x, y, w, h, r, fill) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) ctx.fill();
}
