/* AutoCAD-style sheet tools (js/cadtools.js). Run: node tests/cadtools.test.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const C = new Function(src('pdf.js') + src('cadtools.js').replace(/if \(typeof module[^\n]*\n?/, '') +
  '\nreturn { pdfDoc, cadDrawShape, cadXform, cadT, cadDimGeom, cadDimText, cadtArcPts, cadGroupOf, cadIsShape, CAD_ALIAS, CAD_MENU };')();
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const near = (a, b, e) => Math.abs(a - b) < (e || 1e-6);

/* every shape draws into a PDF */
const shapes = [
  { kind: 'pline', pts: [0, 0, 10, 0, 10, 10], closed: true, style: 'dashed', color: '#e11d1d' },
  { kind: 'circle', cx: 50, cy: 50, r: 5 },
  { kind: 'arc', cx: 80, cy: 50, r: 5, a0: 0, a1: 180 },
  { kind: 'dim', x1: 10, y1: 100, x2: 60, y2: 100, px: 35, py: 92, dir: 'h', size: 2.2 },
  { kind: 'leader', pts: [100, 100, 110, 110, 120, 110], text: 'Customer cable\nsecond line', size: 2.5 },
  { kind: 'table', x: 150, y: 150, cols: 3, rows: 2, cw: 20, rh: 6, size: 2.2, head: true, cells: [['A', 'B', 'C'], ['1', '2', '3']] },
];
const doc = C.pdfDoc({ w: 420, h: 297, title: 't' });
for (const s of shapes) C.cadDrawShape(doc, s);
const words = [];
const rec = { poly() { return rec; }, line() { return rec; }, rect() { return rec; }, circle() { return rec; }, text(t) { words.push(t); return rec; } };
for (const s of shapes) C.cadDrawShape(rec, s);
ok(words.includes('Customer cable') && words.includes('second line') && words.includes('50') && words.includes('B'), 'shapes write their words: leader text, the measured dimension, table cells');
ok(shapes.every(C.cadIsShape) && !C.cadIsShape({ kind: 'text' }), 'tool shapes are told from the editors\' own items');

/* dimensions */
ok(C.cadDimText({ x1: 0, y1: 0, x2: 30, y2: 40, px: 0, py: 0, dir: 'a' }) === '50', 'aligned dimension measures the true length');
ok(C.cadDimText({ x1: 0, y1: 0, x2: 30, y2: 40, px: 50, py: 0, dir: 'v', k: 15 }) === '600', 'vertical dimension on the wiring sheet shows real mm (40 x 15)');
ok(C.cadDimText({ x1: 0, y1: 0, x2: 30, y2: 0, px: 0, py: 5, dir: 'h', text: 'approx. 2 m' }) === 'approx. 2 m', 'the engineer\'s words replace the measurement');

/* moving, rotating, mirroring, scaling */
const box = { id: 'b', kind: 'box', x: 0, y: 0, w: 20, h: 10, style: 'dashed' };
const b90 = C.cadXform(box, C.cadT.rotate(0, 0, 90));
ok(b90.kind === 'box' && near(b90.x, -10) && near(b90.w, 10) && near(b90.h, 20), 'a box turned 90 degrees stays a box');
const b30 = C.cadXform(box, C.cadT.rotate(0, 0, 30));
ok(b30.kind === 'pline' && b30.closed && b30.pts.length === 8 && b30.id === 'b', 'a box turned 30 degrees becomes a closed polyline, same id');
const wbox = C.cadXform({ id: 'w', kind: 'box', x: 0, y: 0, x2: 20, y2: 10 }, C.cadT.move(5, 5));
ok(wbox.x === 5 && wbox.x2 === 25 && wbox.y2 === 15, 'the wiring sheet\'s two-corner box moves');
const arc = C.cadXform({ kind: 'arc', cx: 10, cy: 0, r: 5, a0: 0, a1: 90 }, C.cadT.mirror(0, -10, 0, 10));
ok(near(arc.cx, -10) && arc.a0 === 90 && arc.a1 === 180, 'an arc mirrored across a vertical line turns the other way');
const t = C.cadXform({ kind: 'table', x: 0, y: 10, cols: 2, rows: 2, cw: 10, rh: 5, size: 2 }, C.cadT.scale(10, 5, 2));
ok(t.cw === 20 && t.rh === 10 && t.size === 4 && near(t.x, -10) && near(t.y, 15), 'a table scales about its centre');
const txt = C.cadXform({ kind: 'text', x: 10, y: 0, text: 'A', size: 2 }, C.cadT.rotate(0, 0, 90));
ok(near(txt.x, 0) && near(txt.y, 10) && txt.rot === 90, 'text turns with the rotation');
const cl = C.cadXform({ kind: 'clone', of: 'tag:X', dx: 1, dy: 2 }, C.cadT.move(3, 4));
ok(cl.dx === 4 && cl.dy === 6, 'a copy of a drawn item moves by its offset');
const dim = C.cadXform({ kind: 'dim', x1: 0, y1: 0, x2: 10, y2: 0, px: 5, py: 3, dir: 'h' }, C.cadT.rotate(0, 0, 90));
ok(dim.dir === 'v' && near(dim.x2, 0) && near(dim.y2, 10), 'a horizontal dimension turned 90 degrees becomes vertical');

/* groups and the command names */
ok(JSON.stringify(C.cadGroupOf([['a', 'b'], ['c', 'd']], 'd')) === '["c","d"]' && JSON.stringify(C.cadGroupOf([], 'x')) === '["x"]', 'a click picks the whole group');
ok(['L', 'PL', 'C', 'A', 'REC', 'M', 'CO', 'RO', 'MI', 'SC', 'AR', 'E', 'T', 'DIM', 'LE', 'TB'].every(k => C.CAD_ALIAS[k]), 'AutoCAD command aliases');
ok(JSON.stringify(C.CAD_MENU.map(m => m[0])) === '["Draw","Modify","Annotation"]', 'ribbon: Draw, Modify, Annotation');
ok(C.cadtArcPts(0, 0, 1, 350, 10).length >= 8, 'an arc across 0 degrees');

/* The page loads every script into one global scope: a name defined twice silently replaces
   the first (cadtools' own cadArcPts once replaced the DXF reader's, so arcs read as NaN). */
const scripts = [...fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').matchAll(/<script src="js\/([^"]+)"/g)].map(m => m[1]);
const seen = new Map(), twice = [];
for (const f of scripts) for (const m of src(f).matchAll(/^(?:async )?function ([\w$]+)|^(?:const|let|var|class) ([\w$]+)/gm)) {
  const name = m[1] || m[2];
  if (seen.has(name)) twice.push(name + ' (' + seen.get(name) + ', ' + f + ')'); else seen.set(name, f);
}
ok(scripts.length >= 8 && !twice.length, 'no top-level name is defined in two page scripts: ' + twice.join('; '));

doc.bytes().then(b => {
  ok(Buffer.from(b).toString('latin1').startsWith('%PDF'), 'every shape draws into a PDF');
  console.log('CAD tools tests passed: ' + n);
}).catch(e => { console.error(e); process.exit(1); });
