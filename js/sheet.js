/* ============================================================
 * WireFlow — A3 wiring sheet in AYK's DWG2396 format
 * ------------------------------------------------------------
 * One layout, two outputs: the on-screen sheet editor (SVG) and
 * the PDF (js/pdf.js). Sheet coordinates are millimetres on an
 * A3 landscape page, origin bottom-left, Y up.
 * The engineer can change the words of the notes, legend and labels,
 * hide any of them, and add text, dashed boxes and lines (edits.texts,
 * edits.hidden, edits.added); the frame and title block layout are fixed.
 * A rack can take several sheets (AYK DWG2586): every sheet draws the
 * whole rack, the wiring of the SSC strings given to it, and a purple
 * outline round the strings wired on another sheet ("Please see
 * sheet 3, SSC6 & SSC7, for wiring connections.").
 * ============================================================ */

const A3_W = 420, A3_H = 297;
const SHEET_SCALES = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100];
const SHEET_COLORS = { power: '#e11d1d', comm: '#16a34a', plugA: '#0ea5e9', plugB: '#f2b600', label: '#7c3aed', rack: '#1f2937' };
const SHEET_AREA = { x0: 14, y0: 80, x1: 406, y1: 283 };   // drawing area above the bottom strip
const SHEET_PT = 25.4 / 72;                                   // one typographic point in mm

/** Splits a paragraph into lines no wider than `width` mm at font size `size` mm. */
function sheetWrap(text, size, width, bold) {
  const out = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (line && pdfTextWidth(next, size, bold) > width) { out.push(line); line = word; }
    else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** The font size (at most `size`) at which `text` fits `width` mm: a long value in a narrow
    title-block cell is set smaller instead of running over the lines. */
function sheetFit(text, size, width, bold) {
  const w = pdfTextWidth(String(text || ''), size, bold);
  return w > width && w > 0 ? Math.max(1.2, size * width / w) : size;
}
const SHEET_STAGES = ['For Review', 'For Approval', 'For Construction'];

function sheetDefaults(name) {
  const d = new Date();
  const date = d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
  return {
    docNumber: '', docType: 'Wiring Diagram', designNumber: '', designName: name || '',
    bankSize: '', bankWeight: '', scale: 'auto', sheet: '1 OF 1',
    /* the heading in the top-left corner (AYK DWG2595 / DWG2600): 'Wiring Diagram: <design name>'
       unless typed, and the drawing's stage boxed under it */
    heading: '', stage: 'For Review',
    revs: [{ rev: '0', date: date, desn: '', dran: '', chkd: '', states: '', notes: 'Initial Released' }],
  };
}
/** Settings with defaults filled in (fields, plugs, labels, edits). */
function sheetSettings(saved, name, cooling) {
  const s = saved || {};
  const f = Object.assign(sheetDefaults(name), s.fields || {});
  if (!Array.isArray(f.revs) || !f.revs.length) f.revs = sheetDefaults(name).revs;
  return { fields: f, plugs: s.plugs !== false, edits: Object.assign({ cables: {}, labels: {}, kinds: {}, ground: null, plugLabel: null, texts: {}, hidden: {}, added: [] }, s.edits || {}),
    pages: Object.assign({ count: 1, of: {}, notes: {} }, s.pages || {}),
    racks: Array.isArray(s.racks) ? s.racks.slice() : [], cooling: cooling === 'liquid' ? 'liquid' : 'air' };
}

/* ---------------- several racks on one sheet ---------------- */
/**
 * Racks of one project drawn side by side on one sheet (AYK DWG2586 sheet 2: Rack 2 and Rack 3).
 * racks: [{ key, name, flat, wiring, components, parts, jbs, unit }], the sheet's own rack first.
 * Every further rack is scaled to the first rack's drawing units and set gapMm (real mm) to the
 * right of the one before, bottoms level; its ids get the rack's key, so its edits stay its own,
 * and an SSC name another rack already has is given the rack's name ("Rack 3 SSC1").
 * shifts: { key: [x, y] } real mm the engineer moved a rack by (each rack on its own); the racks
 * are first laid out as if none had moved, so moving one never moves another.
 * Returns one model: { flat, jbs, parts, wiring, components, ground0, grounds, racks, layoutBounds }.
 */
/**
 * Factor that brings a further rack to the first rack's drawing units. Each rack's unit comes from
 * its module boxes (sheetUnit), so a box drawn a little looser, or another module model, gives a
 * slightly different unit for a rack drawn at the same scale; scaling by it made racks on one sheet
 * different sizes. Racks of one project are drawn at the same scale unless the units differ
 * clearly (1:1 next to 1:44), so only a clear difference (more than 1.5x) is scaled.
 */
function sheetRackScale(u0, u) {
  const k = u0 / (u > 0 ? u : 1);
  return k > 1.5 || k < 1 / 1.5 ? k : 1;
}

function sheetMergeRacks(racks, gapMm, shifts) {
  const u0 = racks[0].unit > 0 ? racks[0].unit : 1;
  const out = { flat: { polylines: [], circles: [], texts: [], bounds: null }, jbs: [], parts: [], components: [], grounds: [], racks: [],
    wiring: { cables: [], strings: [], outline: [], crossings: [], portHits: [], warnings: [] } };
  const names = new Set(), linkNames = new Map(), ends = [];
  let right = null, floor = null, anyWiring = false;
  racks.forEach((r, i) => {
    const B = r.flat.bounds, k = sheetRackScale(u0, r.unit);
    const dx = i ? right + gapMm * u0 - B.minX * k : 0, dy = i ? floor - B.minY * k : 0;
    const sh = (shifts && shifts[r.key]) || [0, 0], sx = (+sh[0] || 0) * u0, sy = (+sh[1] || 0) * u0;
    const X = x => x * (i ? k : 1) + dx + sx, Y = y => y * (i ? k : 1) + dy + sy, sc = i ? k : 1;
    const pt = p => [X(p[0]), Y(p[1])];
    const pre = i ? r.key + ':' : '';
    const box = c => Object.assign({}, c, { id: pre + c.id, x0: X(c.x0), y0: Y(c.y0), x1: X(c.x1), y1: Y(c.y1) });
    for (const p of r.flat.polylines) { const a = p.pts, q = new Array(a.length); for (let j = 0; j < a.length; j += 2) { q[j] = X(a[j]); q[j + 1] = Y(a[j + 1]); } out.flat.polylines.push(Object.assign({}, p, { pts: q })); }
    for (const c of r.flat.circles) out.flat.circles.push(Object.assign({}, c, { cx: X(c.cx), cy: Y(c.cy), r: c.r * sc }));
    for (const t of r.flat.texts || []) out.flat.texts.push(Object.assign({}, t, { x: X(t.x), y: Y(t.y), h: (t.h || 0) * sc }));
    const b = { minX: X(B.minX), minY: Y(B.minY), maxX: X(B.maxX), maxY: Y(B.maxY) };
    const ob = out.flat.bounds;
    out.flat.bounds = ob ? { minX: Math.min(ob.minX, b.minX), minY: Math.min(ob.minY, b.minY), maxX: Math.max(ob.maxX, b.maxX), maxY: Math.max(ob.maxY, b.maxY) } : b;
    /* the racks as laid out before any was moved: the sheet is placed (scale, centre) on these,
       so moving one rack leaves the others where they are */
    const lb = { minX: b.minX - sx, minY: b.minY - sy, maxX: b.maxX - sx, maxY: b.maxY - sy }, ol = out.layoutBounds;
    out.layoutBounds = ol ? { minX: Math.min(ol.minX, lb.minX), minY: Math.min(ol.minY, lb.minY), maxX: Math.max(ol.maxX, lb.maxX), maxY: Math.max(ol.maxY, lb.maxY) } : lb;
    /* the next rack is placed from where this one stands before it was moved */
    if (i === 0) floor = b.minY - sy;
    right = b.maxX - sx;
    out.racks.push({ key: r.key, name: r.name, bounds: b });
    for (const j of r.jbs || []) out.jbs.push(box(j));
    for (const c of r.components || []) out.components.push(box(c));
    for (const p of r.parts || []) out.parts.push(Object.assign({}, p, { id: pre + p.id, x: X(p.x), y: Y(p.y) }));
    /* every rack's own grounding point (the sheet's rack keeps the draggable one) */
    const g = sheetGroundPoint(r.flat, B, r.unit), gp = { x: X(g.x), y: Y(g.y), r: g.r * sc };
    if (i) out.grounds.push(gp); else out.ground0 = gp;
    const W = r.wiring;
    if (!W) return;
    anyWiring = true;
    const rename = new Map();
    /* a string across racks (its SSC here, its modules there, or the other way) keeps its name */
    const linkOf = name => { const c = W.cables.find(k => k.ssc === name && k.link); return c ? c.link.key : null; };
    for (const st of W.strings) {
      let n = st.name;
      const lk = linkOf(st.name);
      if (names.has(n) && !(lk && linkNames.get(lk) === n)) n = (r.name || r.key) + ' ' + n;
      names.add(n); rename.set(st.name, n);
      if (lk) linkNames.set(lk, n);
    }
    const nm = n => rename.get(n) || n;
    /* each lead to the ceiling: its end there (the SSC rack's lead ends at the ceiling, the module
       rack's starts at it) */
    for (const c of W.cables) if (c.link) { const p = c.to === 'ceiling' ? c.pts[c.pts.length - 1] : c.pts[0]; ends.push({ key: c.link.key, role: c.link.role, kind: c.kind, id: pre + c.id, ssc: nm(c.ssc), at: pt(p) }); }
    for (const c of W.cables) out.wiring.cables.push(Object.assign({}, c, { id: pre + c.id, ssc: nm(c.ssc), pts: c.pts.map(pt),
      ways: c.ways ? c.ways.map(w => Object.assign({}, w, { pts: w.pts.map(pt) })) : undefined }));
    for (const st of W.strings) out.wiring.strings.push(Object.assign({}, st, { name: nm(st.name), modules: (st.modules || []).map(m => pre + m),
      labels: st.labels.map(l => Object.assign({}, l, { id: pre + l.id, x: X(l.x), y: Y(l.y) })) }));
    for (const o of W.outline || []) out.wiring.outline.push({ ssc: nm(o.ssc), segs: o.segs.map(g => g.map(pt)) });
    for (const x of W.crossings || []) out.wiring.crossings.push(Object.assign({}, x, x.a ? { a: pre + x.a, b: pre + x.b } : {}));
    if (i === 0) Object.assign(out.wiring, { key: W.key, pair: W.pair, custom: W.custom, generated: W.generated });
  });
  if (!anyWiring) out.wiring = null;
  else {
    /* the two ends of each lead across racks, joined over the top of both racks */
    out.wiring.links = [];
    const used = new Set();
    for (const e of ends) {
      if (used.has(e)) continue;
      const o = ends.find(x => x !== e && !used.has(x) && x.key === e.key && x.role === e.role);
      if (!o) continue;
      used.add(e); used.add(o);
      out.wiring.links.push({ key: e.key, role: e.role, kind: e.kind, ssc: e.ssc, a: e.at, b: o.at, ids: [e.id, o.id] });
    }
  }
  return out;
}

/* ---------------- sheets of one rack ---------------- */
/** How many sheets, and which sheet each SSC string is wired on (1 unless given). */
function sheetPagesOf(st, W) {
  const pg = st.pages || { count: 1, of: {} };
  const count = Math.max(1, Math.round(+pg.count || 1));
  const of = {};
  for (const s of (W && W.strings) || []) { const n = Math.round(+((pg.of || {})[s.name])) || 1; of[s.name] = Math.min(count, Math.max(1, n)); }
  return { count: count, of: of };
}
/** One outline round a set of rectangles [x0, y0, x1, y1] (drawing units), each padded by
    padX / padY so neighbours across a cable tray join into one area: the area's boundary as
    merged straight segments. */
function sheetFence(rects, padX, padY) {
  const R = rects.map(r => [r[0] - padX, r[1] - padY, r[2] + padX, r[3] + padY]);
  if (!R.length) return [];
  const xs = Array.from(new Set(R.flatMap(r => [r[0], r[2]]))).sort((a, b) => a - b);
  const ys = Array.from(new Set(R.flatMap(r => [r[1], r[3]]))).sort((a, b) => a - b);
  const inside = (i, j) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
    return R.some(r => cx > r[0] && cx < r[2] && cy > r[1] && cy < r[3]);
  };
  const segs = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    if (!inside(i, j)) continue;
    if (!inside(i, j - 1)) segs.push([[xs[i], ys[j]], [xs[i + 1], ys[j]]]);
    if (!inside(i, j + 1)) segs.push([[xs[i], ys[j + 1]], [xs[i + 1], ys[j + 1]]]);
    if (!inside(i - 1, j)) segs.push([[xs[i], ys[j]], [xs[i], ys[j + 1]]]);
    if (!inside(i + 1, j)) segs.push([[xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]]]);
  }
  const merged = [];
  for (const horiz of [true, false]) {
    const list = segs.filter(g => (g[0][1] === g[1][1]) === horiz).sort((a, b) => horiz ? (a[0][1] - b[0][1] || a[0][0] - b[0][0]) : (a[0][0] - b[0][0] || a[0][1] - b[0][1]));
    for (const g of list) {
      const m = merged[merged.length - 1];
      if (m && horiz && m[0][1] === g[0][1] && m[1][1] === g[0][1] && m[1][0] === g[0][0]) { m[1] = g[1]; continue; }
      if (m && !horiz && m[0][0] === g[0][0] && m[1][0] === g[0][0] && m[1][1] === g[0][1]) { m[1] = g[1]; continue; }
      merged.push([g[0].slice(), g[1].slice()]);
    }
  }
  return merged;
}
/** The rectangles a string covers: its modules and SSC from the drawing's parts when given,
    else the boxes of its saved dotted outline. */
function sheetStringRects(W, s, comps) {
  const outline = (W.outline || []).find(o => o.ssc === s.name);
  const box = segs => { const xs = segs.flatMap(g => [g[0][0], g[1][0]]), ys = segs.flatMap(g => [g[0][1], g[1][1]]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  if (comps && comps.length) {
    const byId = new Map(comps.map(c => [c.id, c]));
    const rects = (s.modules || []).map(id => byId.get(id)).filter(Boolean).map(c => [c.x0, c.y0, c.x1, c.y1]);
    if (outline && outline.segs.length) {
      const b = box(outline.segs);
      for (const c of comps) if (c.kind === 'ssc' && c.x0 >= b[0] && c.x1 <= b[2] && c.y0 >= b[1] && c.y1 <= b[3]) rects.push([c.x0, c.y0, c.x1, c.y1]);
    }
    if (rects.length) return rects;
  }
  return outline && outline.segs.length ? [box(outline.segs)] : [];
}
/** The SHEET field of sheet k (1-based): the title block's "1 OF 14" is the first sheet;
    the next sheets count on from it. */
function sheetNumber(F, k, count) {
  const m = String(F.sheet || '').match(/(\d+)\s*OF\s*(\d+)/i);
  const first = m ? +m[1] : 1, total = Math.max(m ? +m[2] : 1, first + count - 1);
  return { n: first + k - 1, text: `${first + k - 1} OF ${total}` };
}

/* ---------------- geometry: drawing mm -> sheet mm ---------------- */
/**
 * Places the rack on the sheet.
 * @param {Object} bounds {minX,minY,maxX,maxY} of the rack drawing.
 * @param {Array} jbs junction boxes {x0,y0,x1,y1}.
 * @param {Object} st settings from sheetSettings.
 */
function sheetPlace(bounds, jbs, st, u) {
  u = u > 0 ? u : 1;                                      // drawing units per real millimetre
  const plugTop = st.plugs && jbs.length ? Math.max(...jbs.map(j => j.y1)) + 330 * u : bounds.maxY;
  const top = Math.max(bounds.maxY, plugTop);
  const bottom = bounds.minY - 420 * u;                   // room for the grounding-point arrow and label
  const w = (bounds.maxX - bounds.minX) / u + 160, h = (top - bottom) / u;
  const aw = SHEET_AREA.x1 - SHEET_AREA.x0, ah = SHEET_AREA.y1 - SHEET_AREA.y0;
  /* scale in real millimetres (1:20 = 20 mm of rack per sheet mm), whatever the drawing's own scale */
  let scale = +st.fields.scale;
  if (!(scale > 0)) scale = SHEET_SCALES.find(sc => w / sc <= aw && h / sc <= ah) || Math.ceil(Math.max(w / aw, h / ah));
  const k = 1 / (scale * u);
  /* centred in the drawing area, then moved by the engineer (edits.rackShift, sheet mm) */
  const sh = (st.edits && Array.isArray(st.edits.rackShift)) ? st.edits.rackShift : [0, 0];
  const ox = (SHEET_AREA.x0 + SHEET_AREA.x1) / 2 - ((bounds.minX + bounds.maxX) / 2) * k + (+sh[0] || 0);
  const oy = (SHEET_AREA.y0 + SHEET_AREA.y1) / 2 - ((bottom + top) / 2) * k + (+sh[1] || 0);
  return { scale: scale, u: u, k: k, plugTop: plugTop, X: x => ox + x * k, Y: y => oy + y * k, pt: p => [ox + p[0] * k, oy + p[1] * k] };
}

/** Power plug leads (customer side, Note 2): from the end of each junction box on the side of
    the tray its B+ / B- cables come up (AYK 1 Dec 2026: a box cabled from the left column tray
    is connected at its left port). The right end when the box has no cables (DWG2396).
    cables: the sheet's cables (drawing units), to find the tray each box is cabled from. */
function sheetJbFromLeft(j, cables) {
  const cx = (j.x0 + j.x1) / 2;
  const tol = Math.max(1e-6, (j.x1 - j.x0) * 0.01);
  for (const c of cables || []) {
    if (c.kind !== 'power' || !c.pts || c.pts.length < 2) continue;
    const e = c.pts[c.pts.length - 1];
    if (e[0] < j.x0 - tol || e[0] > j.x1 + tol || e[1] < j.y0 - tol || e[1] > j.y1 + tol) continue;
    /* the last long vertical run into the box: the tray it comes up */
    for (let i = c.pts.length - 2; i >= 0; i--) {
      const a = c.pts[i], b = c.pts[i + 1];
      if (Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) > (j.x1 - j.x0) * 0.5) return a[0] < cx;
    }
  }
  return false;
}
function sheetPlugLeads(jbs, plugTop, u, cables) {
  u = u > 0 ? u : 1;
  return jbs.map(j => {
    const left = sheetJbFromLeft(j, cables);
    /* the right end's leads, mirrored onto the left end */
    const X = d => left ? j.x0 + d * u : j.x1 - d * u;
    /* out of the box's end edge, a short slant away from it, up beside the box, a small jog
       outward and on up (AYK review, Dec 2026: "should come out from the edge of the JB").
       A leaves higher on the edge and stays nearer the box, B leaves lower and runs outside it,
       so the two never cross. */
    const h = j.y1 - j.y0, ya = j.y0 + h * 0.7, yb = j.y0 + h * 0.4;
    return {
      jb: j, left: left,
      a: [[X(0), ya], [X(-12), ya + 6 * u], [X(-12), j.y1 + 30 * u], [X(-28), j.y1 + 50 * u], [X(-28), plugTop]],
      b: [[X(0), yb], [X(-36), yb + 10 * u], [X(-36), j.y1 + 22 * u], [X(-52), j.y1 + 42 * u], [X(-52), plugTop]],
    };
  });
}

/** Grounding point: the upper hole of the lowest bolt pair on the rack's right-most
    upright (as on AYK drawings); falls back to the bottom-right corner. */
function sheetGroundPoint(flat, B, u) {
  u = u > 0 ? u : 1;
  const holes = ((flat && flat.circles) || []).filter(c => c.cx > B.maxX - 400 * u && c.cy < B.minY + 260 * u && c.r > 2 * u && c.r < 12 * u);
  if (!holes.length) return { x: B.maxX - 25 * u, y: B.minY + 12 * u, r: 0 };
  const maxX = Math.max(...holes.map(c => c.cx));
  const col = holes.filter(c => c.cx > maxX - u);
  const ys = Array.from(new Set(col.map(c => Math.round(c.cy / u * 10) / 10 * u))).sort((a, b) => a - b);
  const y = ys.length > 1 && ys[1] - ys[0] < 30 * u ? ys[1] : ys[0];
  const r = Math.max(...col.filter(c => Math.abs(c.cy - y) < 0.2 * u).map(c => c.r));
  return { x: maxX, y: y, r: r };
}

/* ---------------- SVG target with the same API as pdfDoc ---------------- */
function sheetSvgTarget() {
  const parts = [];
  const n = v => (Math.round(v * 1000) / 1000);
  const attrs = o => (o && o.id ? ` data-id="${o.id}"` : '') + (o && o.cls ? ` class="${o.cls}"` : '') + (o && o.data ? Object.keys(o.data).map(k => ` data-${k}="${String(o.data[k]).replace(/"/g, '&quot;')}"`).join('') : '');
  const strokeAttrs = o => ` fill="none" stroke="${o.color || '#000'}" stroke-width="${n(o.w == null ? 0.25 : o.w)}"${o.dash ? ` stroke-dasharray="${o.dash.map(n).join(' ')}"` : ''} stroke-linecap="round" stroke-linejoin="round"`;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const api = {
    poly(pts, o) {
      o = o || {};
      const flat = Array.isArray(pts[0]) ? pts.flat() : pts;
      let d = '';
      for (let i = 0; i < flat.length; i += 2) d += (i ? ' ' : '') + n(flat[i]) + ',' + n(flat[i + 1]);
      const tag = o.close ? 'polygon' : 'polyline';
      const fill = o.fill ? ` fill="${o.fill}"` : '';
      parts.push(`<${tag} points="${d}"${o.stroke === false ? ` fill="${o.fill}" stroke="none"` : strokeAttrs(o).replace(' fill="none"', fill || ' fill="none"')}${attrs(o)}/>`);
      /* wide invisible twin so thin cables are easy to grab in the editor */
      if (o.hit) parts.push(`<${tag} points="${d}" fill="none" stroke="transparent" stroke-width="2.4" stroke-linecap="round" class="sh-hit" data-id="${o.id}"/>`);
      return api;
    },
    line(x1, y1, x2, y2, o) { return api.poly([x1, y1, x2, y2], o); },
    rect(x, y, w, h, o) {
      o = o || {};
      parts.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${o.stroke === false ? ` fill="${o.fill}" stroke="none"` : strokeAttrs(o).replace(' fill="none"', o.fill ? ` fill="${o.fill}"` : ' fill="none"')}${attrs(o)}/>`);
      return api;
    },
    circle(cx, cy, r, o) {
      o = o || {};
      parts.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}"${o.fill && o.stroke === false ? ` fill="${o.fill}" stroke="none"` : strokeAttrs(o).replace(' fill="none"', o.fill ? ` fill="${o.fill}"` : ' fill="none"')}${attrs(o)}/>`);
      return api;
    },
    text(str, x, y, o) {
      o = o || {};
      const anchor = o.align === 'center' ? 'middle' : o.align === 'right' ? 'end' : 'start';
      const rot = o.rot ? ` rotate(${-o.rot})` : '';
      parts.push(`<text transform="translate(${n(x)} ${n(y)}) scale(1 -1)${rot}" font-family="Arial, Helvetica, sans-serif" font-size="${n(o.size || 2.5)}"${o.bold ? ' font-weight="700"' : ''} fill="${o.color || '#000'}" text-anchor="${anchor}"${attrs(o)}>${esc(pdfNorm(str))}</text>`);
      return api;
    },
    image(src, pxW, pxH, x, y, w, h) {
      parts.push(`<image href="${src}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" transform="translate(0 ${n(2 * y + h)}) scale(1 -1)" preserveAspectRatio="xMidYMid meet"/>`);
      return api;
    },
    group(open, o) { parts.push(open ? `<g${attrs(o)}>` : '</g>'); return api; },
    svg() { return parts.join(''); },
  };
  return api;
}

/* ---------------- words the engineer can change ----------------
 * Every note, legend line and label has an id. edits.texts[id] replaces its words (a new line
 * starts a new paragraph or line), edits.hidden[id] leaves it off the sheet. */
const SHEET_NOTE_TEXT = [
  "1. Customer can chose a single point to connect a wiring by using a M6_L16_Button Screw, and let this wiring connect to the customer's grounding point.",
  '2. This cable is made by customer. Power Cable: 1*95mm², 0.6kV/1kV, Flame retardant properties according to IEC 60332. Please refer to TN0088 Junction Box Installation and Wiring Instructions for connection requirements.',
  '3. If the modules of one string are located on separate racks, AYK will supply the DC power cable + communication cable between the modules. Customers need to route and secure them. Customer needs to confirm the length.',
].join('\n');
/** A yellow arrow pointing up, its tail at x, y, with the words reading upwards inside it
    (as AYK's "To Sheet1 SSC2 S" on DWG2516). */
function sheetUpArrow(doc, x, y, text) {
  const ts = 2.2, b = (ts + 1.6) / 2, hh = b + 1.4, hl = 3.2;
  const tw = pdfTextWidth(String(text), ts, false), L = Math.max(22, tw + hl + 3), top = y + L;
  doc.poly([[x, top], [x + hh, top - hl], [x + b, top - hl], [x + b, y], [x - b, y], [x - b, top - hl], [x - hh, top - hl]], { close: true, fill: '#fcd34d', color: '#111827', w: 0.2 });
  doc.text(String(text), x + ts * 0.36, y + 1.5, { size: ts, rot: 90, color: '#111827' });
}
function sheetWords(E, id, text) { const t = E && E.texts && E.texts[id]; return t != null ? t : text; }
function sheetHidden(E, id) { return !!(E && E.hidden && E.hidden[id]); }
/** Options that make a text item clickable in the editor (data-edit) and, when `drag` is
    given, draggable as before. */
function sheetEd(ia, id, o, drag) {
  if (!ia) return o;
  const cls = ['sh-edit'].concat(drag ? ['sh-drag'] : []).concat(o.cls ? [o.cls] : []).join(' ');
  return Object.assign({}, o, { cls: cls, data: Object.assign({ edit: id }, drag || {}, o.data || {}) });
}

/* ---------------- the fixed format (frame, notes, legend, title block) ---------------- */
function sheetFrame(doc, st, nStrings, logo, ia) {
  const F = st.fields, E = st.edits;
  /* the notes and the legend box sit where the format puts them, moved by the engineer's offset */
  const off = k => { const o = (E && E.offsets && E.offsets[k]) || [0, 0]; return [+o[0] || 0, +o[1] || 0]; };
  const thin = { w: 0.18 }, med = { w: 0.35 }, bold = { w: 0.6 };
  /* border and zone marks: 8 columns (8 … 1 from left), 6 rows (A … F from bottom) */
  doc.rect(5, 5, 410, 287, med).rect(10, 10, 400, 277, bold);
  for (let i = 0; i < 8; i++) {
    const x = 10 + i * 50;
    if (i) { doc.line(x, 5, x, 10, thin); doc.line(x, 287, x, 292, thin); }
    doc.text(String(8 - i), x + 25, 6.6, { size: 2.6, align: 'center' });
    doc.text(String(8 - i), x + 25, 288.6, { size: 2.6, align: 'center' });
  }
  const rh = 277 / 6;
  for (let i = 0; i < 6; i++) {
    const y = 10 + i * rh;
    if (i) { doc.line(5, y, 10, y, thin); doc.line(410, y, 415, y, thin); }
    const L = 'ABCDEF'[i];
    doc.text(L, 7.5, y + rh / 2 - 1, { size: 2.6, align: 'center' });
    doc.text(L, 412.5, y + rh / 2 - 1, { size: 2.6, align: 'center' });
  }

  /* bottom strip */
  const y0 = 10, y1 = 55;
  doc.line(10, y1, 410, y1, med);
  doc.line(112, y0, 112, y1, med).line(198, y0, 198, y1, med).line(250, y0, 250, y1, med);
  /* notes: bold, wrapped to the 100 mm notes box (1 pt = 0.3528 mm); 9 pt as on DWG2396,
     smaller in half-point steps (down to 5 pt) until every line fits the box */
  if (!sheetHidden(E, 'notes')) {
    const paras = String(sheetWords(E, 'notes', SHEET_NOTE_TEXT)).split('\n');
    let NOTE, step, notes;
    for (let pt = 9; pt >= 5; pt -= 0.5) {
      NOTE = pt * SHEET_PT; step = NOTE * 1.3;
      notes = ['Note:'];
      for (const para of paras) notes.push(...sheetWrap(para, NOTE, 98, true));
      if (NOTE * 0.75 + (notes.length - 1) * step <= 51 - 11.5) break;
    }
    const [nx, ny] = off('notes');
    if (ia) doc.group(true, { cls: 'sh-edit', data: { edit: 'notes' } });
    notes.forEach((t, i) => doc.text(t, 12 + nx, 51 - NOTE * 0.75 - i * step + ny, { size: NOTE, bold: true }));
    if (ia) doc.group(false);
  }
  /* confidentiality (fixed) */
  ['UNLESS OTHERWISE NOTED, THIS DOCUMENT', 'CONTAINS AYK POWER LTD. CONFIDENTIAL', 'INFORMATION. REPRODUCTION, USE, DISCLOSURE OR',
    'TRANSMITTAL OF ALL OR ANY PORTION OF THIS', 'DOCUMENT IS PROHIBITED, EXCEPT TO THE EXTENT', 'APPROVED BY AYK POWER LTD.. AYK POWER LTD.',
    'EXPRESSLY RESERVES ALL RIGHTS UNDER PATENTS,', 'TRADEMARKS, COPYRIGHTS AND TRADE SECRETS.', 'COPYRIGHT (C) 2023, AYK POWER LTD.']
    .forEach((t, i) => doc.text(t, 114, 50.2 - i * 4.4, { size: 2.45 }));
  /* tolerances (fixed) */
  doc.text('UNLESS OTHERWISE SPECIFIED', 200, 50.8, { size: 2.4 });
  doc.line(198, 48.5, 250, 48.5, thin);
  ['DIMENSIONS ARE IN MM', 'TOLERANCES:', 'ANGULAR: ±0.5°', 'LINEAR', 'X        = ±0.5', 'X.X     = ±0.1', 'X.XX   = ±0.05']
    .forEach((t, i) => doc.text(t, 200, 44.6 - i * 3.9, { size: 2.45 }));
  doc.line(198, 17, 250, 17, thin);
  doc.text('DO NOT SCALE DRAWING', 224, 12.3, { size: 2.6, align: 'center' });

  /* title block: the editable part (revision rows + document fields) */
  const tb = { x0: 250, x1: 410, mid: 355 };
  doc.line(tb.mid, y0, tb.mid, y1, med);
  const cols = [250, 259, 276, 291, 306, 321, 334, 355];
  const heads = ['REV.', 'DATE', 'DESN BY', 'DRAN BY', 'CHKD BY', 'STATES', 'NOTES'];
  const rowY = [55, 49.5, 44, 38.5, 33, 27.5];
  rowY.slice(1).forEach(y => doc.line(250, y, 355, y, thin));
  cols.slice(1, -1).forEach(x => doc.line(x, 27.5, x, 55, thin));
  heads.forEach((h, i) => doc.text(h, (cols[i] + cols[i + 1]) / 2, 51.1, { size: sheetFit(h, 2.2, cols[i + 1] - cols[i] - 1, true), bold: true, align: 'center' }));
  (F.revs || []).slice(0, 4).forEach((r, ri) => {
    const vals = [r.rev, r.date, r.desn, r.dran, r.chkd, r.states, r.notes];
    vals.forEach((v, i) => { if (v) doc.text(v, (cols[i] + cols[i + 1]) / 2, rowY[ri + 2] + 1.7, { size: sheetFit(v, 2.2, cols[i + 1] - cols[i] - 1), align: 'center' }); });
  });
  doc.line(250, 27.5, 355, 27.5, med);
  /* projection symbol, sheet size, bank size / weight, scale, sheet */
  doc.line(276, 10, 276, 27.5, thin).line(291, 10, 291, 27.5, thin).line(323, 10, 323, 27.5, thin);
  doc.line(291, 18.5, 355, 18.5, thin);
  doc.circle(259.5, 18.75, 3.6, thin).circle(259.5, 18.75, 1.6, thin);
  doc.line(254.5, 18.75, 264.5, 18.75, { w: 0.12 }).line(259.5, 13.75, 259.5, 23.75, { w: 0.12 });
  doc.poly([[266, 16.6], [266, 20.9], [274, 22.8], [274, 14.7]], { w: 0.18, close: true });
  doc.text('A3', 283.5, 17.2, { size: 3.8, align: 'center' });
  doc.text('Rack Size:', 292.5, 24.3, { size: 2.3 });
  doc.text(F.bankSize || '', 307, 20, { size: sheetFit(F.bankSize || '', 2.8, 30), align: 'center', cls: 'tb-val' });
  doc.text('Rack Weight:', 324.5, 24.3, { size: 2.3 });
  doc.text(F.bankWeight || '', 339, 20, { size: sheetFit(F.bankWeight || '', 2.8, 30), align: 'center' });
  doc.text('SCALE: ' + (F.scaleText || ''), 292.5, 12.8, { size: 2.8 });
  doc.text('SHEET ' + (F.sheetText || F.sheet || ''), 324.5, 12.8, { size: sheetFit('SHEET ' + (F.sheetText || F.sheet || ''), 2.8, 30) });
  /* company block (fixed logo + name) and document fields */
  doc.line(355, 45, 410, 45, thin).line(355, 37, 410, 37, thin).line(355, 29, 410, 29, thin).line(355, 21, 410, 21, thin);
  /* logo kept in proportion, as tall as the company cell allows */
  if (logo) {
    const lh = 8.4, lw = lh * logo.w / logo.h;
    doc.image(typeof doc.svg === 'function' ? logo.src : logo.bytes, logo.w, logo.h, 357.2, 45.8, lw, lh);
  }
  doc.text('AYK POWER LTD.', 366.2, 48.2, { size: 3.8, color: '#1f2937' });
  const field = (label, value, y) => { doc.text(label, 356.5, y, { size: 2.4 }); doc.text(value || '', 382.5, y - 4.4, { size: sheetFit(value || '', 3.2, 52), align: 'center' }); };
  field('Document Number:', F.docNumber, 42.6);
  field('Document Type:', F.docType, 34.6);
  field('Design Number:', F.designNumber, 26.6);
  field('Design Name:', F.designName, 18.6);

  /* legend (fixed) */
  /* liquid-cooled racks use 1.8kV/3kV cable (AYK's water-cooling layout, DWG2588) */
  const kv = st.cooling === 'liquid' ? '1.8kV/3kV' : '0.6kV/1kV', od = st.cooling === 'liquid' ? 'OD:19±0.5mm Max' : 'OD:18.5mm Max';
  let legend = [['comm', 'Comm. Line: Cat6 Ethernet cable or higher grade, 23AWG'], ['power', `Main Power Line: ${kv} 1*95mm², ${od}`]];
  if (st.plugs) legend.push(['plugB', `Customer Side Power Line: ${kv}, 1*95mm²`], ['plugA', `Customer Side Power Line: ${kv}, 1*95mm²`]);
  legend = legend.filter(l => !sheetHidden(E, 'legend:' + l[0])).map(l => [l[0], sheetWords(E, 'legend:' + l[0], l[1])]);
  /* boxed, bold, sitting on top of the title block (as on DWG2396) */
  const [lx, ly] = off('legend');
  const lh = 4.5, boxH = legend.length * lh + 2.6, bx = 276 + lx, by = 55 + ly;
  if (legend.length) doc.rect(bx, by, 134, boxH, { w: 0.35 });
  legend.forEach((l, i) => {
    const y = by + boxH - 4.1 - i * lh;
    doc.line(bx + 3, y + 0.9, bx + 10, y + 0.9, { w: 0.55, color: SHEET_COLORS[l[0]] });
    doc.text(l[1], bx + 12, y, sheetEd(ia, 'legend:' + l[0], { size: 2.55, bold: true }));
  });
  /* the heading, top left (AYK DWG2595 "Wiring Diagram -:Bank1" over a boxed "FOR REVIEW"):
     underlined, with the stage boxed in grey under it; both move together and can be hidden */
  const [hx, hy] = off('heading');
  const head = sheetWords(E, 'heading', F.heading || ('Wiring Diagram: ' + (F.designName || '')).trim());
  if (head && !sheetHidden(E, 'heading')) {
    const HS = 5.2, x = 16 + hx, y = 276 + hy, w = pdfTextWidth(head, HS);
    doc.text(head, x, y, sheetEd(ia, 'heading', { size: HS }));
    doc.line(x, y - 1.2, x + w, y - 1.2, { w: 0.3 });
  }
  const stage = sheetWords(E, 'heading:stage', F.stage == null ? 'For Review' : String(F.stage));
  if (stage && !sheetHidden(E, 'heading:stage')) {
    const SS = 6.2, x = 16 + hx, y = 264.5 + hy, w = pdfTextWidth(stage.toUpperCase(), SS);
    doc.rect(x, y - 2, w + 3, SS + 2.6, { w: 0.35, color: '#9ca3af' });
    doc.text(stage.toUpperCase(), x + 1.5, y, sheetEd(ia, 'heading:stage', { size: SS, color: '#6b7280' }));
  }
  /* the two lines above the notes ("This Rack has N strings…", "The harness numbers…") were
     dropped at AYK's request (Nov 2026); Add text puts any such line back by hand */
}

/* ---------------- the rack, wiring and annotations ---------------- */
/**
 * Draws the whole sheet onto `doc` (pdfDoc or sheetSvgTarget).
 * model: {flat, bounds, jbs, wiring, settings, logo, rack:boolean, interactive:boolean,
 *         unit: drawing units per real mm (1 for mm drawings, ~0.0225 for a 1:44 rack),
 *         page: which sheet of the rack (1 when not given),
 *         components: the drawing's parts (so a fence follows the modules exactly),
 *         ground0 / grounds: the sheet's rack's grounding point and the further racks' (sheetMergeRacks)}
 * Returns the placement (scale, transform) used.
 */
/** Drops cable routes moved by hand whose cable now joins other ports: an edit is saved under
    the cable's name ("S1 M16→M17 power"), and after the modules are numbered again the same
    name can belong to modules elsewhere. An edit keeps its two ends on the ports, so it is
    kept only while both ends still lie within `tol` drawing units of the planned ends.
    Returns the names of the routes dropped. */
function sheetDropStaleEdits(edits, W, tol) {
  const gone = [];
  if (!edits || !edits.cables || !W) return gone;
  const planned = new Map(W.cables.map(c => [c.id, c.pts]));
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  for (const id of Object.keys(edits.cables)) {
    const e = edits.cables[id], c = planned.get(id);
    if (!c) continue;                                   // a cable not in this plan: left alone
    const ok = e && e.length >= 2 && near(e[0], c[0]) && near(e[e.length - 1], c[c.length - 1]);
    if (!ok) { delete edits.cables[id]; if (edits.kinds) delete edits.kinds[id]; gone.push(id); }
  }
  return gone;
}

/* ---------- how a cable is drawn ----------
 * straight, bent (right-angle corners), rounded (the same route with cable-like bends) or curved.
 * The cables at an SSC (B+/B- to the junction box, S-/S+ to the ends of its string, S/N comms)
 * are drawn rounded unless the engineer chose otherwise: AYK's review (Dec 2026) found their
 * square corners did not look like real cable runs. Module-to-module jumps stay as planned. */
const SHEET_SSC_ENDS = /^(S|N|S\+|S−|S-|B\+|B−|B-)$/;
function sheetSscCable(c) {
  return !!c && (SHEET_SSC_ENDS.test(String(c.from || '').trim()) || SHEET_SSC_ENDS.test(String(c.to || '').trim()) || /→ JB/.test(c.id || ''));
}
/** The planned look of a cable (no edits). */
function sheetPlannedKind(c) {
  return c.curve ? 'curved' : c.pts.length <= 2 ? 'straight' : sheetSscCable(c) ? 'rounded' : 'bent';
}
function sheetCableKind(E, c) { return (E && E.kinds && E.kinds[c.id]) || sheetPlannedKind(c); }
/** A route with its corners rounded: each corner is cut back by up to r (never more than half of
    either side, so short steps stay tidy) and replaced by a smooth bend through the corner. */
function sheetRounded(pts, r) {
  if (!pts || pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], q = pts[i], n = pts[i + 1];
    const l1 = Math.hypot(q[0] - p[0], q[1] - p[1]), l2 = Math.hypot(n[0] - q[0], n[1] - q[1]);
    const d = Math.min(r, l1 / 2, l2 / 2);
    if (!(d > 0)) { out.push(q); continue; }
    const a = [q[0] + (p[0] - q[0]) * d / l1, q[1] + (p[1] - q[1]) * d / l1], b = [q[0] + (n[0] - q[0]) * d / l2, q[1] + (n[1] - q[1]) * d / l2];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8, s = 1 - t;
      out.push([s * s * a[0] + 2 * s * t * q[0] + t * t * b[0], s * s * a[1] + 2 * s * t * q[1] + t * t * b[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function sheetDraw(doc, model) {
  const st = model.settings;
  const u = model.unit > 0 ? model.unit : 1;
  const P = sheetPlace(model.bounds, model.jbs, st, u);
  /* AYK sheets are never to scale */
  st.fields.scaleText = 'NTS';
  const W = model.wiring;
  const E = st.edits;
  sheetDropStaleEdits(E, W, 30 * u);
  const ia = !!model.interactive;
  /* this sheet of the rack: its strings are wired here, the others are fenced */
  const pages = sheetPagesOf(st, W), page = Math.min(pages.count, Math.max(1, model.page || 1));
  const here = name => (pages.of[name] || 1) === page;
  /* a duplicated sheet of the rack is numbered on from the rack's other sheets (model.sheetNo) */
  const num = k => model.sheetNo ? { n: model.sheetNo.first + k - 1, text: `${model.sheetNo.first + k - 1} OF ${model.sheetNo.total}` } : sheetNumber(st.fields, k, pages.count);
  st.fields.sheetText = num(page).text;
  if (!E.texts) E.texts = {};
  if (!E.hidden) E.hidden = {};
  if (!E.added) E.added = [];
  sheetFrame(doc, st, W ? W.strings.length : 0, model.logo, ia);
  /* text, dashed boxes and lines the engineer added to this sheet (sheet mm) */
  sheetAdded(doc, E.added.filter(a => (a.page || 1) === page), ia);
  delete st.fields.sheetText;

  /* rack linework (PDF only; the editor paints it on a canvas underneath) */
  if (model.rack && model.flat) {
    const o = { w: 0.07, color: SHEET_COLORS.rack };
    for (const p of model.flat.polylines) {
      const a = p.pts, q = new Array(a.length);
      for (let i = 0; i < a.length; i += 2) { q[i] = P.X(a[i]); q[i + 1] = P.Y(a[i + 1]); }
      if (p.closed) q.push(q[0], q[1]);
      doc.poly(q, o);
    }
    for (const c of model.flat.circles) doc.circle(P.X(c.cx), P.Y(c.cy), c.r * P.k, o);
    for (const t of model.flat.texts || []) if (t.text) doc.text(t.text, P.X(t.x), P.Y(t.y), { size: Math.max(0.8, t.h * P.k), rot: t.rot || 0 });
  }
  if (!W) return P;
  const hid = id => sheetHidden(E, id), words = (id, t) => sheetWords(E, id, t);

  /* dotted box around each string */
  if (ia) doc.group(true, { cls: 'sh-outline' });
  for (const o of W.outline || []) if (here(o.ssc)) for (const sg of o.segs) doc.line(P.X(sg[0][0]), P.Y(sg[0][1]), P.X(sg[1][0]), P.Y(sg[1][1]), { w: 0.5, dash: [0.01, 1.3] });
  if (ia) doc.group(false);

  /* customer power plugs (Note 2) */
  if (st.plugs) {
    const leads = sheetPlugLeads(model.jbs, P.plugTop, u, W ? W.cables.map(c => Object.assign({}, c, { pts: (E.cables && E.cables[c.id]) || c.pts })) : []);
    if (ia) doc.group(true, { cls: 'sh-plugs' });
    for (const l of leads) {
      doc.poly(l.a.map(P.pt), { w: 0.35, color: SHEET_COLORS.plugA });
      doc.poly(l.b.map(P.pt), { w: 0.35, color: SHEET_COLORS.plugB });
    }
    const right = leads.slice().sort((a, b) => b.jb.x1 - a.jb.x1)[0];
    if (right) {
      const off = E.plugLabel || [-30, -2];
      const ta = P.pt(right.a[right.a.length - 1]), tb = P.pt(right.b[right.b.length - 1]);
      const yB = tb[1] + off[1], yA = yB - 8;
      const xr = ta[0] + off[0];
      const arrow = (x1, y1, x2, y2, color) => {
        doc.line(x1, y1, x2, y2, { w: 0.2, color: '#111' });
        const ang = Math.atan2(y2 - y1, x2 - x1), L = 1.6;
        doc.poly([[x2, y2], [x2 - L * Math.cos(ang - 0.35), y2 - L * Math.sin(ang - 0.35)], [x2 - L * Math.cos(ang + 0.35), y2 - L * Math.sin(ang + 0.35)]], { close: true, fill: '#111', stroke: false });
      };
      const g = { cls: 'sh-drag sh-edit', data: { drag: 'plug', edit: 'note2' } };
      if (!hid('note2')) {
        if (ia) doc.group(true, g);
        /* one "Note 2" label with an arrow to each lead (no plug names on the sheet) */
        doc.text(words('note2', 'Note 2'), xr, yB, { size: 3.4, align: 'right' });
        if (ia) doc.group(false);
        arrow(xr + 1, yB + 0.8, tb[0], tb[1] - 9, SHEET_COLORS.plugB);
        arrow(xr + 1, yB - 0.6, ta[0], ta[1] - 15, SHEET_COLORS.plugA);
      }
    }
    if (ia) doc.group(false);
  }

  /* cables: communication under power; a cable to or from another rack is dotted all along
     (AYK DWG2516: SSC in one rack, its modules in another, 11 Dec 2026) */
  const linked = new Set((W.links || []).filter(l => here(l.ssc)).flatMap(l => l.ids));
  for (const kind of ['comm', 'power']) {
    for (const c of W.cables) {
      if (c.kind !== kind || (c.ssc && !here(c.ssc))) continue;
      let pts = (E.cables && E.cables[c.id]) || c.pts;
      if (sheetCableKind(E, c) === 'rounded') pts = sheetRounded(pts, 70 * u);
      doc.poly(pts.map(P.pt), { w: kind === 'power' ? 0.32 : 0.26, color: SHEET_COLORS[kind], dash: c.link && !linked.has(c.id) ? [1.6, 1.1] : null, id: ia ? c.id : null, cls: ia ? 'sh-cable' : null, hit: ia });
    }
  }

  /* leads across racks (an SSC in one rack, its modules in another): dashed over the top of
     both racks, each lead at its own height (S-, S+, S, N); a lead whose other rack is not on
     this sheet ends with the rack's name */
  const ROLE_ORDER = { 'S-': 0, 'S+': 1, 'S': 2, 'N': 3 };
  const paired = new Set();
  for (const l of W.links || []) {
    if (!here(l.ssc)) continue;
    l.ids.forEach(i => paired.add(i));
    const top = Math.max(model.bounds.maxY, l.a[1], l.b[1]) + (60 + (ROLE_ORDER[l.role] || 0) * 30) * u;
    const pts = [l.a, [l.a[0], top], [l.b[0], top], l.b].map(P.pt);
    doc.poly(pts, { w: l.kind === 'power' ? 0.32 : 0.26, color: SHEET_COLORS[l.kind], dash: [1.6, 1.1] });
  }
  /* a lead whose other rack is not on this sheet: a yellow arrow up from its open end with
     "To Rack 1 SSC2 S" inside (AYK DWG2516 writes "To Sheet1 SSC2 S": click it to change the words) */
  /* the arrows of one SSC's leads stand side by side, outward from the rack in S−, S+, S, N
     order, each joined to its lead's end by a short dotted line */
  const xGroups = new Map();
  for (const c of W.cables) {
    if (!c.link || paired.has(c.id) || (c.ssc && !here(c.ssc))) continue;
    const pts = (E.cables && E.cables[c.id]) || c.pts;
    const k = c.ssc + '|' + c.to;
    if (!xGroups.has(k)) xGroups.set(k, []);
    xGroups.get(k).push({ c: c, end: P.pt(c.to === 'ceiling' ? pts[pts.length - 1] : pts[0]) });
  }
  const midX = P.X((model.bounds.minX + model.bounds.maxX) / 2);
  for (const g of xGroups.values()) {
    g.sort((a, b) => (ROLE_ORDER[a.c.link.role] || 0) - (ROLE_ORDER[b.c.link.role] || 0));
    const xs = g.map(e => e.end[0]), dir = (xs[0] >= midX ? 1 : -1);
    const x0 = dir > 0 ? Math.max(...xs) : Math.min(...xs), base = Math.max(...g.map(e => e.end[1])) + 3;
    g.forEach((e, i) => {
      const c = e.c, id = 'xrack:' + c.id;
      if (hid(id)) return;
      const ax = x0 + dir * i * 5.2, at = (E.labels && E.labels[id]) || null, p = at ? P.pt(at) : [ax, base];
      doc.poly([e.end, [p[0], e.end[1]], [p[0], p[1]]], { w: c.kind === 'power' ? 0.32 : 0.26, color: SHEET_COLORS[c.kind], dash: [1.6, 1.1] });
      const role = c.link.role.replace('-', '−');
      const text = words(id, `To ${c.link.rack || 'the other rack'} ${c.to === 'ceiling' ? 'S' + ((String(c.ssc).match(/\d+/) || [''])[0]) : c.ssc} ${role}`.replace(/\s+/g, ' '));
      if (ia) doc.group(true, { cls: 'sh-edit', data: { edit: id } });
      sheetUpArrow(doc, p[0], p[1], text);
      if (ia) doc.group(false);
    });
  }

  /* module labels S1-M1 … */
  for (const s of W.strings) if (here(s.name)) for (const l of s.labels) {
    if (hid(l.id)) continue;
    const p = (E.labels && E.labels[l.id]) || [l.x, l.y];
    doc.text(words(l.id, l.text), P.X(p[0]), P.Y(p[1]) - 0.9, sheetEd(ia, l.id, { size: 2.6, bold: true, color: SHEET_COLORS.label, align: 'center' }, { drag: 'label', id: l.id }));
  }

  /* the strings wired on other sheets: one purple outline per sheet they are on, and the note
     "Please see sheet N, SSC6 & SSC7, for wiring connections." over it (DWG2586) */
  if (pages.count > 1) {
    for (let other = 1; other <= pages.count; other++) {
      if (other === page) continue;
      const away = W.strings.filter(s => (pages.of[s.name] || 1) === other)
        .sort((x, y) => String(x.name).localeCompare(String(y.name), undefined, { numeric: true }));
      if (!away.length) continue;
      /* padded 60 mm sideways (bridges the 100 mm cable tray between module columns) and 12 mm up and down */
      const segs = sheetFence(away.flatMap(s => sheetStringRects(W, s, model.components)), 60 * u, 12 * u);
      if (!segs.length) continue;
      if (ia) doc.group(true, { cls: 'sh-away' });
      for (const sg of segs) doc.line(P.X(sg[0][0]), P.Y(sg[0][1]), P.X(sg[1][0]), P.Y(sg[1][1]), { w: 0.35, color: SHEET_COLORS.label });
      if (ia) doc.group(false);
      const top = Math.max(...segs.map(sg => Math.max(sg[0][1], sg[1][1]))), xs = segs.flatMap(sg => [sg[0][0], sg[1][0]]);
      const key = page + ':' + other, id = 'see:' + key;
      const note = (st.pages.notes || {})[key] ||
        `Please see sheet ${num(other).n}, ${away.map(s => s.name).join(' & ')}, for wiring connections.`;
      const at = (E.labels && E.labels[id]) || [(Math.min(...xs) + Math.max(...xs)) / 2, top];
      if (!hid(id)) doc.text(note, P.X(at[0]), P.Y(at[1]) + 2.2, sheetEd(ia, id, { size: 2.6, bold: true, align: 'center' }, { drag: 'label', id: id, see: key, x: at[0], y: at[1] }));
    }
  }

  /* SSC / MSM names on their parts (SSC1 …, MSM1), as on the drawing */
  for (const l of model.parts || []) {
    if (hid(l.id)) continue;
    const p = (E.labels && E.labels[l.id]) || [l.x, l.y];
    doc.text(words(l.id, l.text), P.X(p[0]), P.Y(p[1]) - 1.2, sheetEd(ia, l.id, { size: l.size || 3.4, bold: l.bold !== false, color: l.color || SHEET_COLORS.label, align: 'center' }, { drag: 'label', id: l.id }));
  }

  /* grounding point (Note 1): arrow up to the bolt hole on the rack's bottom-right upright */
  const gp = model.ground0 || sheetGroundPoint(model.flat, model.bounds, u);
  const tip = P.pt([gp.x, gp.y - gp.r]);
  const goff = E.ground || [0, 0];
  const base = [tip[0] + goff[0], tip[1] - 19 + goff[1]];
  if (!hid('ground')) {
    doc.line(base[0], base[1], tip[0], tip[1] - 2.4, { w: 0.6, color: '#111' });
    doc.poly([[tip[0], tip[1]], [tip[0] - 1.1, tip[1] - 2.8], [tip[0] + 1.1, tip[1] - 2.8]], { close: true, fill: '#111', stroke: false });
    if (ia) doc.group(true, { cls: 'sh-drag sh-edit', data: { drag: 'ground', edit: 'ground' } });
    /* first line large ("Grounding Point"), the rest small beside it ("(Note1)") */
    const gw = String(words('ground', 'Grounding Point\n(Note1)')).split('\n');
    doc.text(gw[0] || '', base[0], base[1] - 4.6, { size: 3.4, align: 'center' });
    if (gw.length > 1) doc.text(gw.slice(1).join(' '), base[0] + pdfTextWidth(gw[0] || '', 3.4) / 2 - 0.5, base[1] - 1.6, { size: 1.8 });
    if (ia) doc.group(false);
  }
  /* the other racks on this sheet each have their own grounding point */
  for (const g of model.grounds || []) {
    const t2 = P.pt([g.x, g.y - g.r]), b2 = [t2[0], t2[1] - 19];
    doc.line(b2[0], b2[1], t2[0], t2[1] - 2.4, { w: 0.6, color: '#111' });
    doc.poly([[t2[0], t2[1]], [t2[0] - 1.1, t2[1] - 2.8], [t2[0] + 1.1, t2[1] - 2.8]], { close: true, fill: '#111', stroke: false });
    doc.text('Grounding Point', b2[0], b2[1] - 4.6, { size: 3.4, align: 'center' });
    doc.text('(Note1)', b2[0] + pdfTextWidth('Grounding Point', 3.4) / 2 - 0.5, b2[1] - 1.6, { size: 1.8 });
  }
  return P;
}

/** The text, dashed boxes and lines the engineer added (sheet mm, Y up):
    { id, page, kind: 'text' | 'box' | 'line', x, y, x2, y2 (box corner / line end), text, size, bold, arrow } */
function sheetAdded(doc, list, ia) {
  for (const a of list) {
    const o = ia ? { cls: 'sh-edit sh-drag sh-added', data: { edit: a.id, drag: 'added', id: a.id } } : null;
    if (ia) doc.group(true, o);
    if (typeof cadIsShape === 'function' && cadIsShape(a)) cadDrawShape(doc, a);   /* Draw / Annotation tools (cadtools.js) */
    else if (a.kind === 'part') {
      /* a drawing from the part store (js/elecsheet.js), e.g. an inline connector */
      if (typeof elecDrawAdded === 'function') elecDrawAdded(doc, a);
      else doc.rect(a.x, a.y, a.w, a.h, { w: 0.25, color: '#94a3b8' });
    } else if (a.kind === 'text') {
      const size = a.size || 2.6;
      const r = (a.rot || 0) * Math.PI / 180;
      String(a.text || '').split('\n').forEach((t, i) => doc.text(t, a.x + Math.sin(r) * i * size * 1.3, a.y - Math.cos(r) * i * size * 1.3, { size: size, bold: !!a.bold, rot: a.rot || 0, color: a.color || '#000' }));
    } else if (a.kind === 'box') {
      const x = Math.min(a.x, a.x2), y = Math.min(a.y, a.y2), w = Math.abs(a.x2 - a.x), h = Math.abs(a.y2 - a.y);
      doc.rect(x, y, w, h, { w: 0.3, dash: a.solid ? null : [1.6, 1.1], color: a.color || '#111827' });
      if (ia) doc.rect(x, y, w, h, { w: 1.6, color: 'transparent', cls: 'sh-added-hit' });
    } else if (a.kind === 'arrow') {
      /* an arrow pointing at a part (head at x2,y2), a double arrow, or a callout: text at the tail */
      const head = (x1, y1, x2, y2) => {
        const ang = Math.atan2(y2 - y1, x2 - x1), L = 2.2;
        doc.poly([[x2, y2], [x2 - L * Math.cos(ang - 0.33), y2 - L * Math.sin(ang - 0.33)], [x2 - L * Math.cos(ang + 0.33), y2 - L * Math.sin(ang + 0.33)]], { close: true, fill: a.color || '#111', stroke: false });
      };
      const col = a.color || '#111';
      doc.line(a.x, a.y, a.x2, a.y2, { w: 0.3, color: col, dash: a.dashed ? [1.6, 1.1] : null });
      head(a.x, a.y, a.x2, a.y2);
      if (a.style === 'double') head(a.x2, a.y2, a.x, a.y);
      if (a.text) {
        const size = a.size || 2.6, lines = String(a.text).split('\n');
        /* the text sits off the tail, on the side away from the head */
        const left = a.x2 >= a.x, w = Math.max(...lines.map(t => pdfTextWidth(t, size, !!a.bold)));
        const tx = left ? a.x - 1 - w : a.x + 1, ty = a.y + (lines.length - 1) * size * 1.3 / 2 - size * 0.35;
        if (a.style === 'callout') doc.line(left ? tx - 0.5 : a.x, a.y, left ? a.x : tx + w + 0.5, a.y, { w: 0.3, color: col });
        lines.forEach((t, i) => doc.text(t, tx, ty - i * size * 1.3 + (a.style === 'callout' ? size * 0.55 + 0.4 : 0), { size: size, bold: !!a.bold, color: col }));
      }
      if (ia) doc.line(a.x, a.y, a.x2, a.y2, { w: 2, color: 'transparent', cls: 'sh-added-hit' });
    } else if (a.kind === 'line') {
      doc.line(a.x, a.y, a.x2, a.y2, { w: 0.3, dash: a.solid ? null : [1.6, 1.1], color: a.color || '#111827' });
      if (a.arrow) {
        const ang = Math.atan2(a.y2 - a.y, a.x2 - a.x), L = 1.8;
        doc.poly([[a.x2, a.y2], [a.x2 - L * Math.cos(ang - 0.35), a.y2 - L * Math.sin(ang - 0.35)], [a.x2 - L * Math.cos(ang + 0.35), a.y2 - L * Math.sin(ang + 0.35)]], { close: true, fill: a.color || '#111827', stroke: false });
      }
      if (ia) doc.line(a.x, a.y, a.x2, a.y2, { w: 2, color: 'transparent', cls: 'sh-added-hit' });
    }
    if (ia) doc.group(false);
  }
}

/**
 * Builds the PDF of the wiring sheet.
 * @return {Promise<Uint8Array>}
 */
async function sheetPdf(model) {
  /* one model, or a list: the rack's sheets and then each duplicated sheet, in order */
  const models = Array.isArray(model) ? model : [model];
  const F0 = models[0].settings.fields;
  const doc = pdfDoc({ w: A3_W, h: A3_H, title: (F0.docNumber || 'Wiring Diagram') + ' ' + (F0.designName || '') });
  let first = true;
  for (const m of models) {
    const n = sheetPagesOf(m.settings, m.wiring).count;
    for (let k = 1; k <= n; k++) {
      if (!first) doc.newPage();
      first = false;
      sheetDraw(doc, Object.assign({}, m, { rack: true, interactive: false, page: k }));
    }
  }
  return doc.bytes();
}

/** Drawing units per real millimetre, from the battery module width (400.45 mm). */
function sheetUnit(components) {
  const ws = (components || []).filter(c => c.kind === 'module').map(c => c.x1 - c.x0).sort((a, b) => a - b);
  const k = ws.length ? ws[ws.length >> 1] / 400.45 : 1;
  return k > 0 ? k : 1;
}
