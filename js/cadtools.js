/* AutoCAD-style tools for the two sheet editors (the electrical sheets and the wiring sheet),
 * AYK 1 Dec 2026: a ribbon with Draw / Modify / Annotation dropdowns, a command line that takes
 * AutoCAD's aliases (L, PL, C, A, REC, M, CO, RO, MI, SC, AR, E, G, T, DIM, DAL, LE, TB), and
 * the shapes these tools add. Everything is in sheet millimetres with Y up, as both sheets draw.
 *
 * Shapes the tools add (kept in each editor's list of added items, drawn by cadDrawShape):
 *   { kind: 'pline', pts: [x, y, …], closed, color, style, lw }
 *   { kind: 'circle', cx, cy, r, … }      { kind: 'arc', cx, cy, r, a0, a1 }  (degrees, CCW from a0)
 *   { kind: 'dim', x1, y1, x2, y2, px, py, dir: 'h' | 'v' | 'a', text?, size }
 *   { kind: 'leader', pts: [tip, …, landing], text, size }
 *   { kind: 'table', x, y (top-left), cols, rows, cw, rh, cells: [[…]], size }
 * Lines, rectangles and text stay each editor's own kinds (made through env.makeLine/Box/Text). */
'use strict';

const CAD_INK = '#111827';
const CAD_STYLES = { solid: null, dashed: [1.6, 1.1], dotted: [0.15, 0.9] };
const CAD_SHAPES = ['pline', 'circle', 'arc', 'dim', 'leader', 'table'];
const cadIsShape = a => !!a && CAD_SHAPES.includes(a.kind);
const cadR = v => Math.round(v * 1000) / 1000;
const cadStroke = a => ({ color: a.color || CAD_INK, w: a.lw || 0.3, dash: CAD_STYLES[a.style || 'solid'] || null });

/** Points of an arc (flat), counter-clockwise from a0 to a1 degrees. */
function cadtArcPts(cx, cy, r, a0, a1) {
  let e = a1;
  while (e <= a0) e += 360;
  const n = Math.max(6, Math.ceil((e - a0) / 5)), out = [];
  for (let i = 0; i <= n; i++) { const t = (a0 + (e - a0) * i / n) * Math.PI / 180; out.push(cx + r * Math.cos(t), cy + r * Math.sin(t)); }
  return out;
}
/** A filled arrow head at x2, y2 pointing away from x1, y1. */
function cadHead(doc, x1, y1, x2, y2, color, L) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  L = L || 2.2;
  doc.poly([x2, y2, x2 - L * Math.cos(ang - 0.3), y2 - L * Math.sin(ang - 0.3), x2 - L * Math.cos(ang + 0.3), y2 - L * Math.sin(ang + 0.3)], { close: true, fill: color, stroke: false });
}
/** Where a linear dimension's line runs and what it measures. */
function cadDimGeom(a) {
  const { x1, y1, x2, y2 } = a, px = a.px, py = a.py;
  let d1, d2, val, ang;
  if (a.dir === 'h') { d1 = [x1, py]; d2 = [x2, py]; val = Math.abs(x2 - x1); ang = 0; }
  else if (a.dir === 'v') { d1 = [px, y1]; d2 = [px, y2]; val = Math.abs(y2 - y1); ang = 90; }
  else {
    const L = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
    const off = (px - x1) * nx + (py - y1) * ny;
    d1 = [x1 + nx * off, y1 + ny * off]; d2 = [x2 + nx * off, y2 + ny * off]; val = L;
    ang = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    if (ang > 90.01) ang -= 180;
    if (ang < -90.01) ang += 180;
  }
  return { d1: d1, d2: d2, val: val, ang: ang };
}
const cadFmt = v => String(Math.round(v * 10) / 10);
/** The words of a dimension: the engineer's, else the measured length (sheet mm × a.k). */
const cadDimText = a => (a.text != null && String(a.text).trim() !== '' ? String(a.text) : cadFmt(cadDimGeom(a).val * (a.k || 1)));
const cadTableCw = a => Array.isArray(a.cw) ? a.cw : Array.from({ length: a.cols }, () => a.cw);

/** Draws one shape the tools added (screen or PDF). */
function cadDrawShape(doc, a) {
  const st = cadStroke(a), col = st.color, screen = typeof doc.svg === 'function';
  /* on screen: a wide invisible line, so a thin shape is easy to grab */
  const hit = pts => { if (screen) doc.poly(pts, { color: 'rgba(0,0,0,0)', w: 2.4 }); };
  if (a.kind === 'pline') {
    const q = a.closed ? a.pts.concat(a.pts.slice(0, 2)) : a.pts;
    doc.poly(q, st); hit(q);
  } else if (a.kind === 'circle') {
    doc.circle(a.cx, a.cy, a.r, st);
    if (screen) doc.circle(a.cx, a.cy, a.r, { color: 'rgba(0,0,0,0)', w: 2.4 });
  } else if (a.kind === 'arc') {
    const q = cadtArcPts(a.cx, a.cy, a.r, a.a0, a.a1);
    doc.poly(q, st); hit(q);
  } else if (a.kind === 'dim') {
    const g = cadDimGeom(a), size = a.size || 2.2, thin = { color: col, w: 0.2 };
    for (const [p, d] of [[[a.x1, a.y1], g.d1], [[a.x2, a.y2], g.d2]]) {
      const L = Math.hypot(d[0] - p[0], d[1] - p[1]);
      if (L < 0.3) continue;
      const ux = (d[0] - p[0]) / L, uy = (d[1] - p[1]) / L;
      doc.line(p[0] + ux * 0.8, p[1] + uy * 0.8, d[0] + ux * 1.2, d[1] + uy * 1.2, thin);
    }
    doc.line(g.d1[0], g.d1[1], g.d2[0], g.d2[1], thin);
    const mx = (g.d1[0] + g.d2[0]) / 2, my = (g.d1[1] + g.d2[1]) / 2;
    if (Math.hypot(g.d2[0] - g.d1[0], g.d2[1] - g.d1[1]) > 0.5) {
      cadHead(doc, mx, my, g.d1[0], g.d1[1], col, 1.8);
      cadHead(doc, mx, my, g.d2[0], g.d2[1], col, 1.8);
    }
    const r = g.ang * Math.PI / 180;
    doc.text(cadDimText(a), mx - Math.sin(r) * 0.9, my + Math.cos(r) * 0.9, { size: size, align: 'center', rot: g.ang, color: col });
    hit([g.d1[0], g.d1[1], g.d2[0], g.d2[1]]);
  } else if (a.kind === 'leader') {
    const q = a.pts, n = q.length, size = a.size || 2.5;
    doc.poly(q, { color: col, w: 0.3 });
    if (n >= 4) cadHead(doc, q[2], q[3], q[0], q[1], col, 2);
    hit(q);
    const lines = String(a.text || '').split('\n'), lx = q[n - 2], ly = q[n - 1];
    const right = n < 4 || lx >= q[n - 4];
    lines.forEach((t, i) => doc.text(t, right ? lx + 1 : lx - 1, ly + (lines.length - 1) * size * 1.3 / 2 - size * 0.35 - i * size * 1.3, { size: size, align: right ? 'left' : 'right', color: col }));
  } else if (a.kind === 'table') {
    const cw = cadTableCw(a), W = cw.reduce((s, v) => s + v, 0), H = a.rows * a.rh, size = a.size || 2.2;
    const x0 = a.x, y1 = a.y, y0 = a.y - H, ln = { color: col, w: 0.25 };
    doc.rect(x0, y0, W, H, { color: col, w: 0.35 });
    for (let r = 1; r < a.rows; r++) doc.line(x0, y1 - r * a.rh, x0 + W, y1 - r * a.rh, ln);
    let cx = x0;
    for (let c = 0; c < a.cols; c++) {
      if (c) doc.line(cx, y0, cx, y1, ln);
      for (let r = 0; r < a.rows; r++) {
        const t = ((a.cells || [])[r] || [])[c];
        if (t) doc.text(String(t), cx + cw[c] / 2, y1 - r * a.rh - a.rh / 2 - size * 0.35, { size: size, align: 'center', bold: r === 0 && !!a.head, color: col });
      }
      cx += cw[c];
    }
    if (screen) doc.rect(x0, y0, W, H, { fill: 'rgba(0,0,0,0)', stroke: false });
  }
}

/* ---------- moving, rotating, mirroring, scaling ---------- */
const cadT = {
  move: (dx, dy) => ({ f: p => [p[0] + dx, p[1] + dy], s: 1, rot: 0 }),
  rotate: (bx, by, deg) => {
    const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return { f: p => [bx + (p[0] - bx) * c - (p[1] - by) * s, by + (p[0] - bx) * s + (p[1] - by) * c], s: 1, rot: deg };
  },
  scale: (bx, by, k) => ({ f: p => [bx + (p[0] - bx) * k, by + (p[1] - by) * k], s: k, rot: 0 }),
  mirror: (ax, ay, bx, by) => {
    const th = Math.atan2(by - ay, bx - ax), c = Math.cos(2 * th), s = Math.sin(2 * th);
    return { f: p => { const x = p[0] - ax, y = p[1] - ay; return [ax + x * c + y * s, ay + x * s - y * c]; }, s: 1, rot: 0, mirror: th * 180 / Math.PI };
  },
};
const cadNorm = d => { let v = d % 360; if (v < 0) v += 360; return cadR(v); };
/** A transformed copy of an added item (same id). A rectangle that no longer lies square
    becomes a closed polyline. */
function cadXform(a0, T) {
  const a = JSON.parse(JSON.stringify(a0)), f = T.f;
  const mapFlat = q => { const o = []; for (let i = 0; i + 1 < q.length; i += 2) { const p = f([q[i], q[i + 1]]); o.push(cadR(p[0]), cadR(p[1])); } return o; };
  const set = (kx, ky) => { const p = f([a[kx], a[ky]]); a[kx] = cadR(p[0]); a[ky] = cadR(p[1]); };
  const grow = k => { if (a[k] != null && T.s !== 1) a[k] = cadR(a[k] * T.s); };
  const centred = (w, h) => { const c = f([a.x + w / 2, a.y + h / 2]); return c; };
  switch (a.kind) {
    case 'pline': a.pts = mapFlat(a.pts); break;
    case 'leader': a.pts = mapFlat(a.pts); grow('size'); break;
    case 'line': if (a.pts) a.pts = mapFlat(a.pts); else { set('x', 'y'); set('x2', 'y2'); } break;
    case 'arrow': set('x', 'y'); set('x2', 'y2'); grow('size'); break;
    case 'circle': set('cx', 'cy'); grow('r'); break;
    case 'arc':
      set('cx', 'cy'); grow('r');
      if (T.mirror != null) { const m = 2 * T.mirror, b0 = a.a0; a.a0 = cadNorm(m - a.a1); a.a1 = cadNorm(m - b0); }
      else { a.a0 = cadNorm(a.a0 + T.rot); a.a1 = cadNorm(a.a1 + T.rot); }
      break;
    case 'dim': {
      set('x1', 'y1'); set('x2', 'y2'); set('px', 'py'); grow('size');
      const q = ((T.rot % 180) + 180) % 180;
      if (T.mirror != null || (q !== 0 && q !== 90)) a.dir = 'a';
      else if (q === 90 && a.dir !== 'a') a.dir = a.dir === 'h' ? 'v' : 'h';
      break;
    }
    case 'box': {
      /* electrical boxes are x, y, w, h; the wiring sheet's are two corners x, y, x2, y2 */
      const two = a.x2 != null;
      const X0 = two ? Math.min(a.x, a.x2) : a.x, Y0 = two ? Math.min(a.y, a.y2) : a.y;
      const X1 = two ? Math.max(a.x, a.x2) : a.x + a.w, Y1 = two ? Math.max(a.y, a.y2) : a.y + a.h;
      const m = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]].map(f);
      const square = (Math.abs(m[0][0] - m[1][0]) < 1e-6 || Math.abs(m[0][1] - m[1][1]) < 1e-6);
      if (!square) {
        return { id: a.id, page: a.page, kind: 'pline', pts: m.flat().map(cadR), closed: true, color: a.color || CAD_INK, style: a.style || 'dashed' };
      }
      const xs = m.map(p => p[0]), ys = m.map(p => p[1]);
      const nx0 = cadR(Math.min(...xs)), ny0 = cadR(Math.min(...ys)), nx1 = cadR(Math.max(...xs)), ny1 = cadR(Math.max(...ys));
      if (two) { a.x = nx0; a.y = ny0; a.x2 = nx1; a.y2 = ny1; }
      else { a.x = nx0; a.y = ny0; a.w = cadR(nx1 - nx0); a.h = cadR(ny1 - ny0); }
      break;
    }
    case 'table': {
      const cw = cadTableCw(a), W = cw.reduce((s, v) => s + v, 0), H = a.rows * a.rh;
      const c = f([a.x + W / 2, a.y - H / 2]);
      if (T.s !== 1) { a.cw = Array.isArray(a.cw) ? a.cw.map(v => cadR(v * T.s)) : cadR(a.cw * T.s); a.rh = cadR(a.rh * T.s); grow('size'); }
      const W2 = W * T.s, H2 = H * T.s;
      a.x = cadR(c[0] - W2 / 2); a.y = cadR(c[1] + H2 / 2);
      break;
    }
    case 'part': {
      const c = centred(a.w, a.h);
      grow('w'); grow('h');
      a.x = cadR(c[0] - a.w / 2); a.y = cadR(c[1] - a.h / 2);
      break;
    }
    case 'clone': {
      /* a copy of a part of the sheet: it can only move */
      const p = f([0, 0]);
      a.dx = cadR((a.dx || 0) + p[0]); a.dy = cadR((a.dy || 0) + p[1]);
      break;
    }
    default:
      /* text, note, tag: the place moves; text also turns; sizes follow a scale */
      if (a.x != null) set('x', 'y');
      grow('size');
      if (a.kind === 'note') grow('w');
      if (a.kind === 'text' && T.rot) a.rot = cadNorm((a.rot || 0) + T.rot);
  }
  return a;
}
/** True when an added item can turn, mirror or scale (a copy of part of the sheet only moves). */
const cadCanTurn = a => !!a && a.kind !== 'clone';

/** Group (an array of ids) the item belongs to, else just the item. */
function cadGroupOf(groups, id) {
  const g = (groups || []).find(x => x.includes(id));
  return g ? g.slice() : [id];
}

/* ---------- the ribbon and the command line ---------- */
const CAD_MENU = [
  ['Draw', [['line', 'Line', 'L'], ['pline', 'Polyline', 'PL'], ['circle', 'Circle', 'C'], ['arc', 'Arc (3 points)', 'A'], ['rect', 'Rectangle', 'REC']]],
  ['Modify', [['move', 'Move', 'M'], ['copy', 'Copy', 'CO'], ['rotate', 'Rotate', 'RO'], ['mirror', 'Mirror', 'MI'], ['scale', 'Scale', 'SC'], ['array', 'Array (rectangular)', 'AR'], ['erase', 'Erase', 'E'], ['group', 'Group', 'G'], ['ungroup', 'Ungroup', 'UG']]],
  ['Annotation', [['text', 'Text', 'T'], ['dim', 'Dimension (linear)', 'DIM'], ['dimal', 'Dimension (aligned)', 'DAL'], ['leader', 'Leader', 'LE'], ['table', 'Table', 'TB']]],
];
const CAD_ALIAS = { L: 'line', LINE: 'line', PL: 'pline', PLINE: 'pline', C: 'circle', CIRCLE: 'circle', A: 'arc', ARC: 'arc', REC: 'rect', RECTANG: 'rect', RECTANGLE: 'rect',
  M: 'move', MOVE: 'move', CO: 'copy', CP: 'copy', COPY: 'copy', RO: 'rotate', ROTATE: 'rotate', MI: 'mirror', MIRROR: 'mirror', SC: 'scale', SCALE: 'scale',
  AR: 'array', ARRAY: 'array', E: 'erase', ERASE: 'erase', G: 'group', GROUP: 'group', UG: 'ungroup', UNGROUP: 'ungroup',
  T: 'text', DT: 'text', MT: 'text', TEXT: 'text', MTEXT: 'text', DIM: 'dim', DLI: 'dim', DIMLINEAR: 'dim', DAL: 'dimal', DIMALIGNED: 'dimal',
  LE: 'leader', LEAD: 'leader', LEADER: 'leader', MLD: 'leader', TB: 'table', TABLE: 'table' };
const CAD_ICON = {
  line: '<path d="M2 14L14 2"/>', pline: '<path d="M2 13L6 5L10 11L14 3"/>', circle: '<circle cx="8" cy="8" r="6"/>',
  arc: '<path d="M2 13A7 7 0 0 1 14 13"/>', rect: '<rect x="2" y="4" width="12" height="8"/>',
  move: '<path d="M8 1V15M1 8H15M8 1L6 3M8 1L10 3M8 15L6 13M8 15L10 13M1 8L3 6M1 8L3 10M15 8L13 6M15 8L13 10"/>',
  copy: '<rect x="2" y="2" width="8" height="8"/><rect x="6" y="6" width="8" height="8"/>',
  rotate: '<path d="M13 8A5 5 0 1 1 8 3M8 3L10 1M8 3L10 5"/>', mirror: '<path d="M8 1V15" stroke-dasharray="2 1.5"/><path d="M6 4L2 12H6ZM10 4L14 12H10Z"/>',
  scale: '<path d="M2 14V8H8V14ZM2 8V2H14V14H8"/>', array: '<rect x="2" y="2" width="4" height="4"/><rect x="10" y="2" width="4" height="4"/><rect x="2" y="10" width="4" height="4"/><rect x="10" y="10" width="4" height="4"/>',
  erase: '<path d="M3 3L13 13M13 3L3 13"/>', group: '<rect x="1.5" y="1.5" width="13" height="13" stroke-dasharray="2 1.5"/><rect x="4" y="4" width="4" height="4"/><circle cx="10.5" cy="10.5" r="2"/>',
  ungroup: '<rect x="2" y="2" width="5" height="5"/><circle cx="11.5" cy="11.5" r="2.5"/>',
  text: '<path d="M3 3H13M8 3V14"/>', dim: '<path d="M2 5V12M14 5V12M2 9H14M2 9L4 8M2 9L4 10M14 9L12 8M14 9L12 10"/>',
  dimal: '<path d="M3 12L12 3M2 9L5 12M9 2L12 5M5 10L10 5"/>', leader: '<path d="M2 14L9 6H14M2 14L3 11M2 14L5 13"/>',
  table: '<rect x="2" y="3" width="12" height="10"/><path d="M2 7H14M2 10H14M6 3V13M10 3V13"/>',
};
const cadIcon = k => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CAD_ICON[k] || ''}</svg>`;

/**
 * The ribbon (Draw, Modify, Annotation dropdowns) and the command line for one sheet editor.
 * env: {
 *   mountAfter: element the ribbon goes after;  svg: the sheet <svg>;  layer(): the <g> drawn in
 *   toSheet(ev) -> [x, y] sheet mm (Y up);  hitId(ev) -> the selectable item under the pointer
 *   selectable() -> [[id, element], ...] every selectable item (for window / crossing selection)
 *   getSel() / setSel(ids);  groups() -> live array of id groups (saved with the sheet)
 *   item(id) -> the live added item or null;  add(obj) -> obj with id (and page) added
 *   moveOther(id, dx, dy), copyOther(id, dx, dy) -> new id | null, eraseIds(ids)
 *   makeLine(p0, p1), makeBox(p0, p1), makeText(p) -> new added items (not yet added)
 *   nodes(id) -> elements showing the item (for the preview while moving)
 *   remember(), commit(), say(text, kind), afterAdd(obj)
 * }
 */
function cadTools(env) {
  const bar = document.createElement('div');
  bar.className = 'cad-ribbon';
  bar.innerHTML = CAD_MENU.map(([title, items]) => `<div class="cad-rib-group">
      <button type="button" class="cad-rib-btn" data-menu="${title}" aria-haspopup="true" aria-expanded="false">${title} <span aria-hidden="true">▾</span></button>
      <div class="cad-rib-menu" role="menu" data-menu-of="${title}">${items.map(([k, label, al]) =>
        `<button type="button" role="menuitem" data-cad="${k}">${cadIcon(k)}<span>${label}</span><kbd>${al}</kbd></button>`).join('')}</div></div>`).join('') +
    `<div class="cad-cmdline"><span class="cad-cmdprompt" id="cad-prompt">Command:</span><input id="cad-cmd" autocomplete="off" spellcheck="false" placeholder="Type a command: L, PL, C, A, REC, M, CO, RO, MI, SC, AR, E, G, T, DIM, LE, TB" aria-label="Command line"></div>`;
  env.mountAfter.after(bar);
  const input = bar.querySelector('#cad-cmd'), promptEl = bar.querySelector('#cad-prompt');
  const svg = env.svg;
  let cmd = null;

  /* dropdowns */
  const closeMenus = () => bar.querySelectorAll('.cad-rib-group').forEach(g => { g.classList.remove('open'); g.querySelector('.cad-rib-btn').setAttribute('aria-expanded', 'false'); });
  bar.querySelectorAll('.cad-rib-btn').forEach(b => b.onclick = ev => {
    ev.stopPropagation();
    const g = b.parentElement, was = g.classList.contains('open');
    closeMenus();
    if (!was) { g.classList.add('open'); b.setAttribute('aria-expanded', 'true'); }
  });
  bar.querySelectorAll('[data-cad]').forEach(b => b.onclick = () => { closeMenus(); start(b.dataset.cad); });
  document.addEventListener('pointerdown', ev => { if (!ev.target.closest || !ev.target.closest('.cad-ribbon')) closeMenus(); }, true);

  const ask = t => { promptEl.textContent = t; };
  const idle = () => { ask('Command:'); input.value = ''; svg.classList.remove('cad-cmd-on'); clearPv(); };
  const snap = v => Math.round(v * 2) / 2;
  const pointOf = ev => {
    let p = env.toSheet(ev);
    p = [snap(p[0]), snap(p[1])];
    /* Shift: straight across or down from the last point (AutoCAD's Ortho) */
    const last = cmd && cmd.last;
    if (ev.shiftKey && last) { if (Math.abs(p[0] - last[0]) >= Math.abs(p[1] - last[1])) p[1] = last[1]; else p[0] = last[0]; }
    return p;
  };
  /* preview layer, inside the sheet's own group */
  const pvLayer = () => {
    let g = env.layer().querySelector('#cad-pv');
    if (!g) { g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.id = 'cad-pv'; env.layer().appendChild(g); }
    return g;
  };
  const clearPv = () => { const g = env.layer().querySelector('#cad-pv'); if (g) g.remove(); };
  const pvShape = (shapes, extra) => {
    const t = sheetSvgTarget();
    for (const s of shapes) cadDrawShape(t, Object.assign({ color: '#2563eb' }, s));
    pvLayer().innerHTML = t.svg() + (extra || '');
  };
  const rubber = (a, b) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#2563eb" stroke-width="0.25" stroke-dasharray="1.2 0.9"/>`;
  const ghost = (ids, transform, extra) => {
    const g = pvLayer();
    g.innerHTML = `<g class="cad-ghost" transform="${transform}"></g>` + (extra || '');
    const host = g.firstChild;
    for (const id of ids) for (const n of env.nodes(id)) { const c = n.cloneNode(true); c.removeAttribute('id'); host.appendChild(c); }
  };
  const rid = id => id;
  const added = id => env.item(rid(id));
  const replaceItem = (id, nu) => { const live = env.item(id); if (!live) return; for (const k of Object.keys(live)) delete live[k]; Object.assign(live, nu); };

  /* ---- commands ---- */
  const needSel = ['move', 'copy', 'rotate', 'mirror', 'scale', 'array', 'erase', 'group', 'ungroup'];
  const TITLE = { line: 'LINE', pline: 'PLINE', circle: 'CIRCLE', arc: 'ARC', rect: 'RECTANG', move: 'MOVE', copy: 'COPY', rotate: 'ROTATE', mirror: 'MIRROR', scale: 'SCALE',
    array: 'ARRAY', erase: 'ERASE', group: 'GROUP', ungroup: 'UNGROUP', text: 'TEXT', dim: 'DIMLINEAR', dimal: 'DIMALIGNED', leader: 'LEADER', table: 'TABLE' };
  function start(name) {
    cancel(true);
    if (!TITLE[name]) { env.say(`Unknown command "${name}".`, 'warn'); return; }
    cmd = { name: name, pts: [], last: null, sel: env.getSel().slice() };
    svg.classList.add('cad-cmd-on');
    input.value = '';
    if (needSel.includes(name) && !cmd.sel.length) { cmd.selecting = true; ask(`${TITLE[name]} Select objects (click, or drag a window), then Enter / right-click:`); return; }
    begin();
  }
  function begin() {
    const n = cmd.name, T = TITLE[n];
    if (n === 'erase') { erase(cmd.sel); return done(); }
    if (n === 'group') { group(cmd.sel); return done(); }
    if (n === 'ungroup') { ungroup(cmd.sel); return done(); }
    if (n === 'array') { cmd.step = 'rows'; return ask(`${T} Number of rows <3>:`); }
    ask({ line: `${T} Specify first point:`, pline: `${T} Specify start point:`, circle: `${T} Specify center point:`, arc: `${T} Specify start point of arc:`,
      rect: `${T} Specify first corner point:`, move: `${T} Specify base point:`, copy: `${T} Specify base point:`, rotate: `${T} Specify base point:`,
      mirror: `${T} Specify first point of mirror line:`, scale: `${T} Specify base point:`, text: `${T} Specify start point of text:`,
      dim: `${T} Specify first extension line origin:`, dimal: `${T} Specify first extension line origin:`, leader: `${T} Specify leader arrowhead location:`,
      table: `${T} Specify insertion point (top-left corner):` }[n]);
  }
  /* as in AutoCAD, a Modify command ends with nothing selected: the next Move / Copy asks
     "Select objects" again instead of quietly reusing the last items */
  const endSel = () => { if (cmd && needSel.includes(cmd.name)) env.setSel([]); };
  function done(msg) {
    if (msg) env.say(msg, 'cad-ok');
    endSel();
    cmd = null; idle();
  }
  function cancel(quiet) {
    if (!cmd) return;
    /* a polyline or leader in progress is kept as far as it was drawn (Enter does the same) */
    endSel();
    cmd = null; idle();
    if (!quiet) env.say('Command cancelled.');
  }
  const commitAdd = objs => { env.remember(); const out = objs.map(o => env.add(o)); env.commit(); return out; };

  /* the selection, moved / copied / turned / mirrored / scaled */
  const turnable = ids => ids.filter(id => cadCanTurn(added(id)));
  function applyT(ids, T, keep) {
    /* keep: add transformed copies (copy, mirror keeping the source); else change in place */
    const made = [];
    for (const id of ids) {
      const a = added(id);
      if (a) {
        const b = cadXform(a, T);
        if (keep) { delete b.id; made.push(env.add(b).id); } else replaceItem(id, b);
      } else if (T.dx != null) {
        if (keep) { const n = env.copyOther(id, T.dx, T.dy); if (n) made.push(n); } else env.moveOther(id, T.dx, T.dy);
      }
    }
    return made;
  }
  function erase(ids) {
    if (!ids.length) return;
    env.remember(); env.eraseIds(ids); env.setSel([]); env.commit();
    env.say(`${ids.length} item${ids.length === 1 ? '' : 's'} erased (Ctrl+Z brings ${ids.length === 1 ? 'it' : 'them'} back).`, 'cad-ok');
  }
  function group(ids) {
    if (ids.length < 2) { env.say('Select two or more items to group them.', 'warn'); return; }
    env.remember();
    const gs = env.groups();
    for (let i = gs.length - 1; i >= 0; i--) { gs[i] = gs[i].filter(x => !ids.includes(x)); if (gs[i].length < 2) gs.splice(i, 1); }
    gs.push(ids.slice());
    env.commit();
    env.say(`${ids.length} items grouped: click one to pick the group, drag it to move them together.`, 'cad-ok');
  }
  function ungroup(ids) {
    const gs = env.groups(), before = gs.length;
    env.remember();
    for (let i = gs.length - 1; i >= 0; i--) if (gs[i].some(x => ids.includes(x))) gs.splice(i, 1);
    env.commit();
    env.say(before > gs.length ? 'Ungrouped.' : 'Nothing selected is in a group.', before > gs.length ? 'cad-ok' : '');
  }
  /** Copies of the selection, 5 mm down and right, and selects them (the right-click Copy). */
  function copySel(ids) {
    ids = ids || env.getSel();
    if (!ids.length) return;
    env.remember();
    const T = Object.assign(cadT.move(5, -5), { dx: 5, dy: -5 });
    const made = applyT(ids, T, true);
    /* a group copied stays a group */
    const gs = env.groups();
    for (const g of gs.slice()) if (g.every(x => ids.includes(x))) { const m = g.map(x => made[ids.indexOf(x)]).filter(Boolean); if (m.length > 1) gs.push(m); }
    env.setSel(made); env.commit();
    env.say(`${made.length} cop${made.length === 1 ? 'y' : 'ies'} made, 5 mm down and right: drag ${made.length === 1 ? 'it' : 'them'} into place.`, 'cad-ok');
  }

  /* ---- "Select objects", as in AutoCAD: click an item (a few pixels off still picks it), or
     click/drag on empty paper for a window: left to right = window (only what is fully inside),
     right to left = crossing (everything it touches). Shift + click/window removes. ---- */
  const PICK = 5;   /* pick box, screen pixels each side */
  const idAt = (x, y) => {
    const id = env.hitId({ target: document.elementFromPoint(x, y) || svg });
    if (id) return id;
    /* nothing exactly under the pointer: the nearest item inside the pick box */
    for (let r = 1; r <= PICK; r++) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r], [r, -r], [-r, r]]) {
      const el = document.elementFromPoint(x + dx, y + dy);
      const h = el && svg.contains(el) ? env.hitId({ target: el }) : null;
      if (h) return h;
    }
    return null;
  };
  const selectable = () => (env.selectable ? env.selectable() : []);
  function addToSel(ids, remove) {
    const all = [];
    for (const id of ids) for (const x of cadGroupOf(env.groups(), id)) if (!all.includes(x)) all.push(x);
    cmd.sel = remove ? cmd.sel.filter(x => !all.includes(x)) : cmd.sel.concat(all.filter(x => !cmd.sel.includes(x)));
    env.setSel(cmd.sel);
    ask(`${TITLE[cmd.name]} ${cmd.sel.length} selected. Select more (click or window), or Enter / right-click to go on:`);
  }
  function windowIds(a, b) {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const crossing = b[0] < a[0];
    const boxes = new Map();
    for (const [id, el] of selectable()) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const bx = boxes.get(id);
      boxes.set(id, bx ? [Math.min(bx[0], r.left), Math.min(bx[1], r.top), Math.max(bx[2], r.right), Math.max(bx[3], r.bottom)] : [r.left, r.top, r.right, r.bottom]);
    }
    const out = [];
    for (const [id, r] of boxes) {
      const inside = r[0] >= x0 && r[2] <= x1 && r[1] >= y0 && r[3] <= y1;
      const touch = r[0] <= x1 && r[2] >= x0 && r[1] <= y1 && r[3] >= y0;
      if (crossing ? touch : inside) out.push(id);
    }
    return out;
  }
  function drawWindow(b) {
    const w = cmd.win, a = env.toSheet({ clientX: w.c[0], clientY: w.c[1] }), q = env.toSheet(b.ev);
    const crossing = b.c[0] < w.c[0];
    const x = Math.min(a[0], q[0]), y = Math.min(a[1], q[1]), ww = Math.abs(q[0] - a[0]), hh = Math.abs(q[1] - a[1]);
    pvLayer().innerHTML = `<rect x="${x}" y="${y}" width="${ww}" height="${hh}" fill="${crossing ? 'rgba(22,163,74,.12)' : 'rgba(37,99,235,.12)'}" stroke="${crossing ? '#16a34a' : '#2563eb'}" stroke-width="0.3"${crossing ? ' stroke-dasharray="1.5 1"' : ''}/>`;
  }
  function finishWindow(c, shift) {
    const w = cmd.win; cmd.win = null; clearPv();
    addToSel(windowIds(w.c, c), shift || w.shift);
  }
  function selectDown(ev) {
    const c = [ev.clientX, ev.clientY];
    if (cmd.win) { finishWindow(c, ev.shiftKey); return; }      /* second corner of a click-click window */
    const id = idAt(ev.clientX, ev.clientY);
    if (id) { addToSel([id], ev.shiftKey); return; }
    cmd.win = { c: c, shift: ev.shiftKey, dragging: true };
    ask(`${TITLE[cmd.name]} Specify opposite corner (left to right: window, right to left: crossing):`);
  }

  function click(p, ev) {
    const n = cmd.name, T = TITLE[n], P = cmd.pts;
    if (cmd.selecting) { selectDown(ev); return; }
    P.push(p); cmd.last = p;
    switch (n) {
      case 'line':
        if (P.length >= 2) { commitAdd([env.makeLine(P[P.length - 2], p)]); }
        ask(`${T} Specify next point (Enter to finish):`);
        break;
      case 'pline':
        if (P.length >= 3 && Math.hypot(p[0] - P[0][0], p[1] - P[0][1]) < 1) { P.pop(); finishPline(true); return; }
        ask(`${T} Specify next point (Enter to finish, click the start point to close):`);
        break;
      case 'circle':
        if (P.length === 1) ask(`${T} Specify radius (click, or type it and Enter):`);
        else { const r = Math.hypot(p[0] - P[0][0], p[1] - P[0][1]); if (r > 0.2) commitAdd([{ kind: 'circle', cx: P[0][0], cy: P[0][1], r: cadR(r) }]); done(); }
        break;
      case 'arc':
        if (P.length === 1) ask(`${T} Specify second point of arc:`);
        else if (P.length === 2) ask(`${T} Specify end point of arc:`);
        else { const a = arc3(P[0], P[1], P[2]); if (!a) { env.say('The three points are in a line: no arc.', 'warn'); P.pop(); return; } commitAdd([Object.assign({ kind: 'arc' }, a)]); done(); }
        break;
      case 'rect':
        if (P.length === 1) ask(`${T} Specify other corner point:`);
        else { if (Math.abs(p[0] - P[0][0]) > 0.5 && Math.abs(p[1] - P[0][1]) > 0.5) commitAdd([env.makeBox(P[0], p)]); done(); }
        break;
      case 'text': {
        const [o] = commitAdd([env.makeText(p)]);
        done(); env.afterAdd(o);
        break;
      }
      case 'dim': case 'dimal':
        if (P.length === 1) ask(`${T} Specify second extension line origin:`);
        else if (P.length === 2) ask(`${T} Specify dimension line location:`);
        else {
          const [o] = commitAdd([dimOf(P[0], P[1], p, n === 'dimal')]);
          done(); env.afterAdd(o);
        }
        break;
      case 'leader':
        ask(P.length === 1 ? `${T} Specify next point:` : `${T} Specify next point, or Enter for the text:`);
        break;
      case 'table':
        cmd.at = p; cmd.step = 'cols'; ask(`${T} Number of columns <3>:`);
        break;
      case 'move': case 'copy':
        if (P.length === 1) ask(`${T} Specify second point${n === 'copy' ? ' (more copies: keep clicking; Enter to finish)' : ''}:`);
        else {
          const b = P[0], d = [p[0] - b[0], p[1] - b[1]];
          const T2 = Object.assign(cadT.move(d[0], d[1]), { dx: d[0], dy: d[1] });
          env.remember();
          const made = applyT(cmd.sel, T2, n === 'copy');
          env.commit();
          if (n === 'move') { env.setSel(cmd.sel); done(`${cmd.sel.length} item${cmd.sel.length === 1 ? '' : 's'} moved.`); }
          else { P.pop(); env.say(`${made.length} cop${made.length === 1 ? 'y' : 'ies'} placed.`, 'cad-ok'); }
        }
        break;
      case 'rotate':
        if (P.length === 1) ask(`${T} Specify rotation angle (click, or type degrees and Enter):`);
        else { const ang = Math.atan2(p[1] - P[0][1], p[0] - P[0][0]) * 180 / Math.PI; turn(cadR(ang)); }
        break;
      case 'mirror':
        if (P.length === 1) ask(`${T} Specify second point of mirror line:`);
        else { cmd.step = 'erase-src'; ask(`${T} Erase source objects? [Yes/No] <No>:`); }
        break;
      case 'scale':
        ask(`${T} Specify scale factor (type it and Enter):`);
        break;
    }
  }
  function turn(ang) {
    const ids = turnable(cmd.sel), skipped = cmd.sel.length - ids.length;
    env.remember(); applyT(ids, cadT.rotate(cmd.pts[0][0], cmd.pts[0][1], ang), false); env.setSel(cmd.sel); env.commit();
    done(`Rotated ${cadFmt(ang)}°.${skipped ? ` ${skipped} part${skipped === 1 ? '' : 's'} of the drawing itself can only move.` : ''}`);
  }
  const finishPline = closed => {
    const P = cmd.pts;
    if (P.length >= 2) commitAdd([{ kind: 'pline', pts: P.flat().map(cadR), closed: !!closed }]);
    done();
  };
  function arc3(a, b, c) {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-9) return null;
    const s = p => p[0] * p[0] + p[1] * p[1];
    const cx = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
    const cy = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
    const ang = p => Math.atan2(p[1] - cy, p[0] - cx) * 180 / Math.PI;
    const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
    return { cx: cadR(cx), cy: cadR(cy), r: cadR(Math.hypot(a[0] - cx, a[1] - cy)), a0: cadNorm(ccw ? ang(a) : ang(c)), a1: cadNorm(ccw ? ang(c) : ang(a)) };
  }
  function dimOf(p1, p2, at, aligned) {
    const mx = (p1[0] + p2[0]) / 2, my = (p1[1] + p2[1]) / 2;
    const dir = aligned ? 'a' : Math.abs(at[1] - my) >= Math.abs(at[0] - mx) ? 'h' : 'v';
    return { kind: 'dim', x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], px: at[0], py: at[1], dir: dir, size: 2.2, k: env.unit ? env.unit() : 1 };
  }

  /* Enter (or right-click): finish a step, or take what was typed */
  function enter(text) {
    const t = String(text || '').trim(), n = cmd && cmd.name, T = TITLE[n];
    if (!cmd) {
      if (!t) return;
      const k = CAD_ALIAS[t.toUpperCase()];
      if (!k) { env.say(`Unknown command "${t}". Try L, PL, C, A, REC, M, CO, RO, MI, SC, AR, E, G, T, DIM, LE or TB.`, 'warn'); input.value = ''; return; }
      start(k); return;
    }
    input.value = '';
    if (cmd.selecting) {
      if (cmd.win) { cmd.win = null; clearPv(); }
      if (!cmd.sel.length) { cancel(); return; }
      cmd.selecting = false; begin(); return;
    }
    const num = parseFloat(t);
    if (n === 'line' || (n === 'copy' && cmd.pts.length)) return done();
    if (n === 'pline') return finishPline(/^c(lose)?$/i.test(t));
    if (n === 'circle' && cmd.pts.length === 1 && num > 0) { commitAdd([{ kind: 'circle', cx: cmd.pts[0][0], cy: cmd.pts[0][1], r: cadR(num) }]); return done(); }
    if (n === 'rotate' && cmd.pts.length === 1 && isFinite(num)) return turn(num);
    if (n === 'scale' && cmd.pts.length === 1) {
      if (!(num > 0)) { ask(`${T} Type a scale factor above 0 and Enter:`); return; }
      const ids = turnable(cmd.sel);
      env.remember(); applyT(ids, cadT.scale(cmd.pts[0][0], cmd.pts[0][1], num), false); env.setSel(cmd.sel); env.commit();
      return done(`Scaled ×${cadFmt(num)}.`);
    }
    if (n === 'mirror' && cmd.step === 'erase-src') {
      const [a, b] = cmd.pts, ids = turnable(cmd.sel), del = /^y/i.test(t);
      env.remember();
      const made = applyT(ids, cadT.mirror(a[0], a[1], b[0], b[1]), !del);
      env.setSel(del ? ids : made); env.commit();
      return done(`Mirrored${del ? '' : ' (the source kept)'}.`);
    }
    if (n === 'leader' && cmd.pts.length >= 2) {
      if (cmd.step !== 'text') { cmd.step = 'text'; ask(`${T} Enter the text (Enter alone: "Text"):`); input.focus(); return; }
      const [o] = commitAdd([{ kind: 'leader', pts: cmd.pts.flat().map(cadR), text: t || 'Text', size: 2.5 }]);
      done(); env.afterAdd(o); return;
    }
    if (n === 'table' && cmd.step) {
      if (cmd.step === 'cols') { cmd.cols = Math.max(1, Math.min(20, Math.round(num) || 3)); cmd.step = 'rows'; ask(`${T} Number of rows <3>:`); return; }
      const rows = Math.max(1, Math.min(40, Math.round(num) || 3));
      const [o] = commitAdd([{ kind: 'table', x: cmd.at[0], y: cmd.at[1], cols: cmd.cols, rows: rows, cw: 20, rh: 6, size: 2.2, head: true, cells: Array.from({ length: rows }, () => Array.from({ length: cmd.cols }, () => '')) }]);
      done(); env.afterAdd(o); return;
    }
    if (n === 'array' && cmd.step) {
      const def = { rows: 3, cols: 3, dy: 20, dx: 20 }[cmd.step];
      const v = t === '' ? def : num;
      if (!isFinite(v)) { ask(`${T} Type a number and Enter:`); return; }
      const next = { rows: ['cols', 'Number of columns <3>:'], cols: ['dy', 'Distance between rows, mm (up; negative: down) <20>:'], dy: ['dx', 'Distance between columns, mm <20>:'], dx: null };
      cmd[cmd.step] = cmd.step === 'rows' || cmd.step === 'cols' ? Math.max(1, Math.min(50, Math.round(v))) : v;
      if (next[cmd.step]) { const [s, q] = next[cmd.step]; cmd.step = s; ask(`${T} ${q}`); return; }
      env.remember();
      let made = 0;
      for (let r = 0; r < cmd.rows; r++) for (let c = 0; c < cmd.cols; c++) {
        if (!r && !c) continue;
        const dx = c * cmd.dx, dy = r * cmd.dy;
        made += applyT(cmd.sel, Object.assign(cadT.move(dx, dy), { dx: dx, dy: dy }), true).length;
      }
      env.commit();
      return done(`Array: ${made} cop${made === 1 ? 'y' : 'ies'} made.`);
    }
    if (n === 'arc' || n === 'rect' || n === 'dim' || n === 'dimal' || n === 'move' || n === 'circle' || n === 'rotate' || n === 'mirror' || n === 'scale' || n === 'text' || n === 'leader') cancel();
  }

  /* preview while the pointer moves */
  function move(p, ev) {
    const n = cmd.name, P = cmd.pts, last = P[P.length - 1];
    if (cmd.selecting && cmd.win && ev) { drawWindow({ c: [ev.clientX, ev.clientY], ev: ev }); return; }
    if (cmd.selecting || !P.length) { clearPv(); return; }
    switch (n) {
      case 'line': pvLayer().innerHTML = rubber(last, p); break;
      case 'pline': pvShape([{ kind: 'pline', pts: P.concat([p]).flat() }]); break;
      case 'leader': if (cmd.step !== 'text') pvShape([{ kind: 'leader', pts: P.concat([p]).flat(), text: '' }]); break;
      case 'circle': pvShape([{ kind: 'circle', cx: P[0][0], cy: P[0][1], r: Math.max(0.1, Math.hypot(p[0] - P[0][0], p[1] - P[0][1])) }], rubber(P[0], p)); break;
      case 'arc': if (P.length === 2) { const a = arc3(P[0], P[1], p); if (a) pvShape([Object.assign({ kind: 'arc' }, a)]); } else pvLayer().innerHTML = rubber(last, p); break;
      case 'rect': pvShape([{ kind: 'pline', pts: [P[0][0], P[0][1], p[0], P[0][1], p[0], p[1], P[0][0], p[1]], closed: true }]); break;
      case 'dim': case 'dimal': if (P.length === 2) pvShape([dimOf(P[0], P[1], p, n === 'dimal')]); else pvLayer().innerHTML = rubber(last, p); break;
      case 'move': case 'copy': ghost(cmd.sel, `translate(${p[0] - P[0][0]} ${p[1] - P[0][1]})`, rubber(P[0], p)); break;
      case 'rotate': { const ang = Math.atan2(p[1] - P[0][1], p[0] - P[0][0]) * 180 / Math.PI; ghost(turnable(cmd.sel), `rotate(${ang} ${P[0][0]} ${P[0][1]})`, rubber(P[0], p)); break; }
      case 'mirror': {
        if (P.length !== 1) break;
        const a = P[0], th = Math.atan2(p[1] - a[1], p[0] - a[0]), c = Math.cos(2 * th), s = Math.sin(2 * th);
        const e = a[0] - (a[0] * c + a[1] * s), f = a[1] - (a[0] * s - a[1] * c);
        ghost(turnable(cmd.sel), `matrix(${c} ${s} ${s} ${-c} ${e} ${f})`, rubber(a, p)); break;
      }
      default: pvLayer().innerHTML = rubber(last, p);
    }
  }

  /* pointer and keys: while a command runs it takes the sheet's clicks */
  svg.addEventListener('pointerdown', ev => {
    if (!cmd) return;
    ev.stopPropagation(); ev.preventDefault();
    if (ev.button === 2) return;
    if (ev.button !== 0) return;
    click(pointOf(ev), ev);
  }, true);
  svg.addEventListener('pointermove', ev => { if (cmd) { ev.stopPropagation(); move(pointOf(ev), ev); } }, true);
  /* a window dragged out: let go to finish it; a plain click on empty paper waits for the second corner */
  document.addEventListener('pointerup', ev => {
    const w = cmd && cmd.selecting && cmd.win;
    if (!w || !w.dragging) return;
    w.dragging = false;
    if (Math.hypot(ev.clientX - w.c[0], ev.clientY - w.c[1]) > 4) finishWindow([ev.clientX, ev.clientY], ev.shiftKey);
  }, true);
  svg.addEventListener('contextmenu', ev => { if (!cmd) return; ev.stopPropagation(); ev.preventDefault(); enter(input.value); }, true);
  svg.addEventListener('dblclick', ev => { if (cmd) { ev.stopPropagation(); ev.preventDefault(); } }, true);
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' || (ev.key === ' ' && !cmd && input.value.trim())) { ev.preventDefault(); const v = input.value; input.value = ''; enter(v); if (!cmd) input.blur(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); input.value = ''; if (cmd) cancel(); else env.setSel([]); input.blur(); }
  });
  const keys = ev => {
    if (!document.body.contains(bar)) { document.removeEventListener('keydown', keys, true); return; }
    const tag = (ev.target && ev.target.tagName) || '';
    if (ev.target === input) return;
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (cmd && ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); cancel(); return; }
    if (cmd && ev.key === 'Enter') { ev.preventDefault(); ev.stopImmediatePropagation(); enter(''); return; }
    if (cmd && (ev.key === 'Delete' || ev.key === 'Backspace')) { ev.stopImmediatePropagation(); return; }
    /* letters and numbers go to the command line, as in AutoCAD */
    if (ev.key.length === 1 && /[a-z]/i.test(ev.key) || (cmd && /[0-9.\-]/.test(ev.key) && ev.key.length === 1)) {
      ev.stopImmediatePropagation();
      input.focus();
    }
  };
  document.addEventListener('keydown', keys, true);
  idle();

  return { start: start, cancel: cancel, active: () => !!cmd, copySel: copySel, group: () => group(env.getSel()), ungroup: () => ungroup(env.getSel()), erase: () => erase(env.getSel()) };
}

if (typeof module !== 'undefined') module.exports = { cadDrawShape, cadXform, cadT, cadDimGeom, cadDimText, cadtArcPts, cadGroupOf, cadIsShape, CAD_SHAPES, CAD_ALIAS, CAD_MENU };
