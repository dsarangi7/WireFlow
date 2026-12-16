/* Electrical diagram sheets and PDF (js/elecsheet.js). Run: node tests/elecsheet.test.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const src = f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
const L = new Function(src('pdf.js') + src('elec.js').replace(/if \(typeof module[^\n]*\n?/, '') + src('elecsheet.js').replace(/if \(typeof module[^\n]*\n?/, '') +
  '\nreturn { pdfDoc, elecNewSetup, elecSheets, elecLinks, elecDraw, elecPdf, elecPathPolys, ELEC_OPTIONS, elecSheetKey, elecPartChoices, elecNewPart, elecAdded, elecTextSizeOf, ELEC_FONT_SIZES };')();
const lib = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'elec', 'parts.json'), 'utf8'));
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

(async () => {
  ok(JSON.stringify(L.elecPathPolys('M0 0L1 0L1 1ZM5 5L6 6')) === JSON.stringify([[0, 0, 1, 0, 1, 1, 0, 0], [5, 5, 6, 6]]), 'path data to polylines');

  /* a 6-SSC bank: two ACDPs, SSC1-3 in rack 1 with the MSM, SSC4-6 in rack 2 */
  const s = L.elecNewSetup();
  s.banks.push({ id: 'b', name: 'Bank 1', msm: { name: 'MSM-1', rack: 'Rack 1', model: 6 }, acdps: [{ name: 'ACDP1', rack: 'Rack 1' }, { name: 'ACDP2', rack: 'Rack 2' }] });
  for (let i = 1; i <= 6; i++) s.sscs.push({ id: 's' + i, name: 'SSC' + i, rack: i <= 3 ? 'Rack 1' : 'Rack 2', bank: 'b', fans: 2, modules: i === 1 ? 12 : i === 3 ? 2 : null });
  for (const o of L.ELEC_OPTIONS) s.options[o.id] = true;
  s.valves = 2; s.jbModel = 4; s.confirmed = true;

  /* what each sheet draws, recorded through a fake target */
  const calls = [];
  const rec = { pages: 1, newPage() { this.pages++; return this; }, poly(p, o) { calls.push(['poly', this.pages, o, p]); return this; }, line(x1, y1, x2, y2, o) { calls.push(['poly', this.pages, o, [x1, y1, x2, y2]]); return this; }, rect() { return this; },
    circle() { return this; }, text(t, x, y, o) { calls.push([o && o.zone ? 'zone' : 'text', this.pages, t]); return this; } };
  const sheets = L.elecDraw(rec, s, lib, { title: 'S10195 Battery System Electrical Connection Diagram', docNumber: 'DWG2527', rev: '0', drawnBy: 'AYK', date: '2026.11.23' });
  ok(rec.pages === sheets.length && sheets.length === 11, 'one page per sheet (11)');
  ok(sheets.every(sh => calls.filter(c => c[0] === 'zone' && c[1] === sh.n).map(c => c[2]).join('') === '8877665544332211AABBCCDDEEFF'), 'every sheet has the zone border: 8 … 1 top and bottom, A … F both sides');
  const texts = p => calls.filter(c => c[0] === 'text' && c[1] === p).map(c => c[2]);
  const all = p => texts(p).join(' ').replace(/\s+/g, ' ');
  for (const sh of sheets) ok(texts(sh.n).includes(`Sheet ${sh.n} of 11`), `sheet ${sh.n} numbered in its title block`);
  /* sheet 1: AYK's notes, editable */
  ok(/only need to connect to the primary ports/.test(all(1)) && /Figure 1/.test(all(1)), 'sheet 1: the MSM notes and figure 1');
  ok(/Inline Connector Wiring Instructions/.test(all(2)), 'sheet 2: the wiring instructions');
  ok(texts(2).includes('SSC_Cooling_Fan_Power: 0.3/0.5kV 3*0.823mm², OD 5-9mm') && !/Dashed: the customer/.test(all(2)) && /Solid: AYK harness/.test(all(2)) && !texts(1).some(t => /^Dashed:/.test(t)), 'the cable legend is on sheet 2 with the inline connectors: solid AYK side, no Dashed row (AYK 1 Dec 2026)');
  ok(calls.filter(c => c[0] === 'poly' && c[1] === 2 && c[2] && c[2].dash && c[2].dash[0] === 1.6 && c[2].w !== 0.35 && c[3].length === 4).length === 9, 'sheet 2: the customer side of each of the nine inline connectors dashed');
  ok(calls.filter(c => c[0] === 'poly' && c[1] === 2 && c[2] && c[2].dash && c[2].w === 0.35 && c[3].length === 4).length === 10, 'sheet 2, note 3: a coloured dashed sample before each of the ten cables');
  const harness = calls.filter(c => c[0] === 'poly' && c[1] === 3 && c[2] && /^lead:To Client-side/.test(c[2].id || '')), custSide = calls.filter(c => c[0] === 'poly' && c[1] === 3 && c[2] && /^customer:To Client-side/.test(c[2].id || ''));
  ok(harness.length === 2 && harness.every(c => !c[2].dash) && custSide.length === 2 && custSide.every(c => c[2].dash[0] === 1.6), 'MSM sheet: AYK harness to the dry contact / remote E-stop connectors solid, the customer side dashed');
  ok(texts(1).includes('Figure 1') && texts(1).includes('Resistor Network') && texts(1).includes('1K') && texts(1).includes('10K'), 'sheet 1: Figure 1 as the technote (E-stop, resistor network, 1K, 10K)');
  /* sheet 2: the nine inline connectors of AYK's P1562, in its order, each drawn from the part */
  const plugNames = ['ACDP', 'ACDP', 'SSC', 'SSC', 'SSC', 'Master', 'Dry', 'Remote'];
  const t2 = texts(2);
  ok(JSON.stringify(t2.filter(t => /^(ACDP|SSC|Master|Dry|Remote)$/.test(t))) === JSON.stringify(plugNames) && t2.filter(t => t === 'Estop').length === 2, 'sheet 2: inline connectors in P1562 order (ACDP B, P, SSC B, P, Com.P, Master Valve, Dry Contact, Remote Estop, Estop)');
  ok(t2.filter(t => t === 'B' || t === 'P').join('') === 'BPBP' && t2.includes('Com.P') && t2.includes('Valve'), 'sheet 2: B before P, as P1562');
  const inl = lib.parts.find(p => p.id === 'inline').views[0], perPlug = L.elecPathPolys(inl.d).length;
  ok(perPlug > 50 && calls.filter(c => c[0] === 'poly' && c[1] === 2 && c[2] && c[2].w === 0.1).length === 9 * perPlug, 'sheet 2: each of the nine connectors drawn from the P1562 part (' + perPlug + ' lines each)');
  /* master valves: straight to the LP16-7 connectors while the MSM is in a rack with its SSCs;
     through inline connectors and the signal inter-connection panel when it is not (AYK 1 Dec 2026) */
  ok(texts(3).includes('LP16-7 Female') && !texts(3).includes('Valve1') && !/position to be determined/.test(all(3)), 'MSM sheet: MSM in a rack with its SSCs: valves straight to the LP16-7 connectors');
  {
    const s2 = JSON.parse(JSON.stringify(s)); s2.banks[0].msm.rack = 'Control cabinet';
    const c2 = [];
    const r2 = { pages: 1, newPage() { this.pages++; return this; }, poly() { return this; }, line() { return this; }, rect() { return this; }, circle() { return this; }, text(t) { c2.push([this.pages, t]); return this; } };
    L.elecDraw(r2, s2, lib, {});
    const t3 = c2.filter(c => c[0] === 3).map(c => c[1]).join(' ').replace(/\s+/g, ' ');
    ok(/Inline connector position to be determined by customer/.test(t3) && /Control cabinet Signal Inter Connection Panel/.test(t3) && /Valve1/.test(t3) && /LP16-7 Female/.test(t3), 'MSM sheet: MSM not in a rack of its SSCs: valves through inline connectors and the panel, then LP16-7');
  }
  /* the engineer's ticks: valves via inline in one rack; an SSC's leads through inline connectors */
  {
    const s3 = JSON.parse(JSON.stringify(s)); s3.banks[0].valveInline = true; s3.sscs[0].rack = 'Rack 9';
    const c3 = [], d3 = [];
    const r3 = { pages: 1, newPage() { this.pages++; return this; }, poly(p, o) { if (o && o.dash && this.pages === 4) d3.push(o.id); return this; }, line(a, b, c, d, o) { return this.poly([a, b, c, d], o); }, rect() { return this; }, circle() { return this; }, text(t) { c3.push([this.pages, t]); return this; } };
    L.elecDraw(r3, s3, lib, {});
    const t3 = c3.filter(c => c[0] === 3).map(c => c[1]).join(' ').replace(/\s+/g, ' ');
    ok(/Inline connector position to be determined by customer/.test(t3) && /Valve1/.test(t3), 'valves ticked: inline connector chain although the MSM shares a rack with its SSCs');
    const sh = L.elecLinks(s3).filter(l => l.to.name === 'SSC1' || l.from.name === 'SSC1');
    ok(sh.length && sh.every(l => l.link === 'inline') && L.elecLinks(s).filter(l => l.to.name === 'SSC2').every(l => l.link === 'harness'), 'SSC1 in another rack: all its leads inline; SSC2 stays AYK harness');
  }
  /* junction boxes (user, 16 Dec 2026): one shared by the sheet's SSCs, or one per SSC */
  {
    const fr = L.elecSheets(s).find(x => x.kind === 'fronts' && x.items.length === 2);
    const jbOf = st => { const g = [], bus = []; L.elecDraw({ pages: 1, newPage() { this.pages++; return this; }, poly(p, o) { if (o && /^bus:/.test(o.id || '')) bus.push(p); return this; }, line() { return this; }, rect() { return this; }, circle() { return this; }, text() { return this; }, group(open, o) { if (open) g.push(o.data.id); return this; } }, st, lib, {}, { only: fr.n, interactive: true }); return { jbs: g.filter(id => /^part:jb/.test(id)), ends: new Set(bus.map(p => Math.round(p[p.length - 2]))) }; };
    const one = jbOf(s), each = jbOf(Object.assign(JSON.parse(JSON.stringify(s)), { jbPerSsc: true }));
    ok(one.jbs.length === 1 && each.jbs.length === 2 && each.jbs.every(id => fr.items.some(n => id === 'part:jb ' + n)), `fronts sheet: one shared junction box, or one per SSC (${one.jbs} / ${each.jbs})`);
    ok([...each.ends].some(x => x < 160) && [...each.ends].some(x => x > 240), 'one per SSC: each SSC\'s B+/B- run to its own junction box');
    /* a B+ lead re-routed by hand to the shared box still reaches its own box after the change */
    const busOf = st => { const out = {}; L.elecDraw({ pages: 1, newPage() { return this; }, poly(p, o) { if (o && /^bus:/.test(o.id || '')) out[o.id] = p; return this; }, line() { return this; }, rect() { return this; }, circle() { return this; }, text() { return this; } }, st, lib, {}, { only: fr.n }); return out; };
    const per = Object.assign(JSON.parse(JSON.stringify(s)), { jbPerSsc: true });
    const id = 'bus:' + fr.items[1] + ' B+', want = busOf(per)[id];
    const hand = busOf(s)[id].slice(); hand[3] += 3; hand[5] += 3;   /* the engineer moved its lane up */
    per.edits = { [L.elecSheetKey(fr)]: { path: { [id]: hand } } };
    const got = busOf(per)[id];
    ok(got[got.length - 2] === want[want.length - 2] && got[got.length - 1] === want[want.length - 1] && got[0] === want[0] && got[3] === hand[3], 'a hand-routed SSC B+ lead keeps its lane but ends on its own junction box\'s Bus+');
    ok(/junction boxes and/.test(L.elecSheets(Object.assign({}, s, { jbPerSsc: true })).find(x => x.n === fr.n).title), 'the sheet title says junction boxes');
  }
  /* the SSC and MSM inline connector ticks (user, 16 Dec 2026): off = AYK harness, no connector
     drawn at a lead's end; on = a connector at every end, also within one rack */
  {
    const plugsOf = st => { const g = []; L.elecDraw({ pages: 1, newPage() { this.pages++; return this; }, poly() { return this; }, line() { return this; }, rect() { return this; }, circle() { return this; }, text() { return this; }, group(open, o) { if (open) g.push(o.data.id); return this; } }, st, lib, {}, { interactive: true }); return g.filter(id => /^end:/.test(id)).length; };
    const off = JSON.parse(JSON.stringify(s)), on = JSON.parse(JSON.stringify(s));
    off.sscs.forEach(c => { c.inline = false; }); off.banks.forEach(b => { b.msmInline = false; });
    on.sscs.forEach(c => { c.inline = true; }); on.banks.forEach(b => { b.msmInline = true; });
    const nOff = plugsOf(off), nRacks = plugsOf(s), nOn = plugsOf(on);
    ok(nOff === 0 && nRacks > 0 && nOn > nRacks, `ticks off: no inline connectors at the lead ends (${nOff}); by the racks ${nRacks}; ticks on ${nOn}`);
    ok(L.elecLinks(off).filter(l => l.rule === 'msm-power').every(l => l.link === 'harness') && L.elecLinks(on).filter(l => l.rule === 'msm-power').every(l => l.link === 'inline'), 'the MSM tick sets the MSM power from its ACDP');
  }
  /* the module front as AYK labels it (1 Dec 2026): S above N on the left, + above - on the right */
  {
    const mp = Object.fromEntries(lib.parts.find(p => p.id === 'module').views[0].ports.map(p => [p.name, p]));
    ok(mp.S.y > mp.N.y && mp['+'].y > mp['-'].y && mp.S.x < mp['+'].x && mp.S.sure && mp.N.sure, 'module front: S above N (left), + above - (right)');
  }
  /* customer connections on the junction box front: both sides on the 4-connector box, one (right) on the 2 */
  {
    const count = model => {
      const s2 = JSON.parse(JSON.stringify(s)); s2.jbModel = model;
      const c2 = [];
      const r2 = { pages: 1, newPage() { this.pages++; return this; }, poly() { return this; }, line() { return this; }, rect() { return this; }, circle() { return this; }, text(t, x) { c2.push([this.pages, t, x]); return this; } };
      const sh2 = L.elecDraw(r2, s2, lib, {});
      const fr = sh2.find(x => x.kind === 'fronts').n;
      return c2.filter(c => c[0] === fr && c[1] === 'To Customer').map(c => c[2]);
    };
    const four = count(4), two = count(2);
    ok(four.length === 2 && two.length === 1 && two[0] > 180, 'junction box front: To Customer on both sides of the 4-connector box, only at the right of the 2-connector box');
  }
  /* sheet 3: MSM with ACDP1 */
  ok(texts(3).includes('To SSC1 CommP · Sheet 4') && texts(3).includes('To SSC4 Estop · Sheet 7'), 'MSM sheet: leads name the SSC and its sheet');
  ok(!texts(3).some(t => /To SSC\d CommB/.test(t)), 'MSM sheet: no backup comm leads');
  ok(texts(3).includes('ACDP1 Back') && texts(3).includes('To SSC3 PowerP · Sheet 5'), 'MSM sheet: ACDP1 below it, feeding SSC1-3');
  ok(!texts(3).some(t => /MSM-1 Power|To ACDP1 MSM/.test(t)), 'MSM power drawn straight to ACDP1, not as labels');
  ok(texts(3).includes('Not in use') && /Valve 1/.test(all(3)) && /Client-side/.test(all(3)) && /230VAC Control Power/.test(all(3)), 'MSM sheet: Ex.FanFB not in use, valves, customer signals, AC in');
  /* no two leads on the MSM sheet cross, except PowerP/PowerB on their way to ACDP1 (as DWG2527) */
  const leads = calls.filter(c => c[0] === 'poly' && c[1] === 3 && c[2] && (c[2].w === 0.35 || c[2].w === 0.45)).map(c => c[3]);
  const segs = leads.map(p => { const r = []; for (let i = 0; i + 3 < p.length; i += 2) r.push([p[i], p[i + 1], p[i + 2], p[i + 3]]); return r; });
  const cross = (a, b) => { const v = a[0] === a[2], w = b[0] === b[2]; if (v === w) return false; const [V, H] = v ? [a, b] : [b, a];
    const x = V[0], y = H[1], e = 0.01; return x > Math.min(H[0], H[2]) + e && x < Math.max(H[0], H[2]) - e && y > Math.min(V[1], V[3]) + e && y < Math.max(V[1], V[3]) - e; };
  let crossings = 0;
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) for (const a of segs[i]) for (const b of segs[j]) if (cross(a, b)) crossings++;
  ok(crossings === 1, 'MSM sheet: leads never cross (one power crossing, as DWG2527); found ' + crossings);
  /* SSC backs, two per sheet */
  ok(texts(4).includes('From MSM-1 SSC1P · Sheet 3') && texts(4).includes('From ACDP1 SSC1P · Sheet 3'), 'SSC back sheet: comm from the MSM, power from ACDP1');
  ok(texts(4).includes('SSC1 Back') && texts(4).includes('SSC2 Back') && !texts(4).includes('SSC3 Back'), 'two SSC backs per sheet');
  ok(texts(4).filter(t => /^Cooling Fan \d$/.test(t)).length === 4, 'cooling fans: two for each SSC');
  ok(texts(7).includes('From ACDP2 SSC1P · Sheet 6'), 'SSC4 power from ACDP2');
  ok(!texts(4).some(t => /Ext-HVIL ·|To .* Ext-HVIL/.test(t)), 'no Ext-HVIL lead');
  ok(texts(6).includes('To SSC4 PowerP · Sheet 7'), 'ACDP2 sheet: SSC power');
  ok(texts(9).includes('Junction Box Front') && texts(10).some(t => /SSC4 Front/.test(t)), 'fronts sheets: junction box and SSC fronts');
  ok(calls.filter(c => c[0] === 'text' && c[1] === 9 && /^Bus[+-]$/.test(c[2])).length === 4, '4-connector junction box: all four Bus names drawn');
  /* the module string beside each SSC front (DWG2527 sheet 7) */
  ok(texts(9).includes('Module 12') && texts(9).includes('Modules 3 to 11') && texts(9).includes('Module n') && texts(9).filter(t => t === 'Module 1').length === 2, 'fronts: Module 1, 2 and the last one for each SSC (n when not given)');
  ok(texts(10).filter(t => t === 'Module 2').length === 2 && texts(10).filter(t => /^Module n$/.test(t)).length === 1 && texts(10).filter(t => /^Modules 3/.test(t)).length === 1, 'an SSC with two modules (SSC3) draws both and no gap');
  const crossingsOn = page => {
    const sg = calls.filter(c => c[0] === 'poly' && c[1] === page && c[2] && (c[2].w === 0.35 || c[2].w === 0.45)).map(c => c[3])
      .map(p => { const r = []; for (let i = 0; i + 3 < p.length; i += 2) r.push([p[i], p[i + 1], p[i + 2], p[i + 3]]); return r; });
    let k = 0; for (let i = 0; i < sg.length; i++) for (let j = i + 1; j < sg.length; j++) for (const a of sg[i]) for (const b of sg[j]) if (cross(a, b)) k++;
    return k;
  };
  ok(crossingsOn(9) === 0, 'fronts sheet: SSC leads, module string and Bus leads never cross; found ' + crossingsOn(9));
  ok(crossingsOn(10) === 1, 'fronts sheet with an SSC of two modules: one unavoidable crossing (S- into Module 1 over the link to Module 2); found ' + crossingsOn(10));
  const greens = calls.filter(c => c[0] === 'poly' && c[1] === 9 && c[2] && c[2].color === '#16a34a').length;
  ok(greens === 2 * (2 + 2), 'fronts: S and N to the string plus two module-to-module comm links per SSC (' + greens + ')');
  /* AYK feedback 27 Nov 2026: every lead on the AYK side is solid, also between racks */
  ok(!calls.some(c => c[0] === 'poly' && c[2] && /^lead:/.test(c[2].id || '') && c[2].dash), 'AYK harness leads are solid, also between racks');
  const plugNm = p => texts(p).filter(t => t === 'POWER' || t === 'Com.P' || t === 'Estop').length;
  ok(plugNm(3) > 0 && plugNm(6) > 0, 'each inline connector carries its name (MSM sheet ' + plugNm(3) + ', ACDP sheet ' + plugNm(6) + ')');
  /* the customer's own cables are dotted: AC power in, dry contact and remote E-stop past their connector */
  const dotted = p => calls.filter(c => (c[0] === 'poly' || c[0] === 'line') && c[1] === p && c[2] && c[2].dash && c[2].dash[0] === 1.6).length;
  ok(dotted(3) >= 6 && dotted(6) >= 4, 'customer cables dashed (MSM sheet ' + dotted(3) + ', ACDP sheet ' + dotted(6) + ')');
  /* an edited note prints; an emptied one is left off */
  s.notes = { comm: 'OUR OWN COMM NOTE', cloud: '' };
  calls.length = 0; rec.pages = 1;
  L.elecDraw(rec, s, lib, { title: 'x' });
  ok(texts(1).includes('OUR OWN COMM NOTE') && !/Secure Remote access/.test(all(1)), 'edited notes print; emptied notes are left off');
  delete s.notes;

  /* each MSM model is drawn from its own AYK drawing and routes without new crossings */
  for (const [model, n] of [[3, 3], [6, 6], [9, 9], [6, 5]]) {
    const m = L.elecNewSetup();
    m.banks.push({ id: 'b', name: 'Bank 1', msm: { name: 'MSM-1', rack: 'Rack 1', model: model }, acdps: [1, 2, 3].map(k => ({ name: 'ACDP' + k, rack: 'Rack 1' })) });
    for (let i = 1; i <= n; i++) m.sscs.push({ id: 's' + i, name: 'SSC' + i, rack: 'Rack 1', bank: 'b', fans: 2, modules: 4 });
    for (const o of L.ELEC_OPTIONS) m.options[o.id] = true;
    m.valves = 2; m.jbModel = 4; m.confirmed = true;
    calls.length = 0; rec.pages = 1;
    const sh = L.elecDraw(rec, m, lib, { title: 'x' });
    ok(crossingsOn(3) === 1, `MSM for ${model} SSCs (${n} used): only the power crossing; found ${crossingsOn(3)}`);
    ok(texts(3).filter(t => /^To SSC\d Estop/.test(t)).length === n, `MSM for ${model} SSCs: an E-stop lead per SSC`);
    /* one SSC alone on its sheet sits in the middle */
    const lone = sh.find(x => x.kind === 'ssc-back' && x.items.length === 1);
    if (lone) {
      const tag = calls.find(c => c[0] === 'text' && c[1] === lone.n && / Back$/.test(c[2]));
      ok(tag, 'a lone SSC back is drawn');
    }
  }
  const msmPart = id => lib.parts.find(p => p.id === id).views[0];
  ok(['msm3', 'msm6', 'msm'].every((id, i) => msmPart(id).ports.filter(p => /^SSC\dP$/.test(p.name)).length === [3, 6, 9][i]), 'MSM drawings for 3, 6 and 9 SSCs carry that many SSC ports');
  /* every inline connector is one size: P1562's drawing scaled to the same box */
  calls.length = 0; rec.pages = 1;
  L.elecDraw(rec, s, lib, { title: 'x' });
  const inlLines = calls.filter(c => c[0] === 'poly' && c[2] && c[2].w === 0.08).map(c => c[3]);
  const heights = new Set();
  for (let i = 0; i + perPlug <= inlLines.length; i += perPlug) {
    const ys = inlLines.slice(i, i + perPlug).flatMap(p => p.filter((_, k) => k % 2));
    heights.add((Math.max(...ys) - Math.min(...ys)).toFixed(2));
  }
  ok(inlLines.length > perPlug * 10 && heights.size === 1, 'inline connectors on the sheets all one size (' + [...heights] + ' mm)');
  /* the AYK logo in the title block of every sheet */
  let logos = 0;
  const withImg = Object.assign({}, rec, { pages: 1, newPage() { this.pages++; return this; }, image() { logos++; return this; } });
  const nSheets = L.elecDraw(withImg, s, lib, { title: 'x', logo: { bytes: new Uint8Array(4), w: 313, h: 400 } }).length;
  ok(logos === nSheets, 'the AYK logo on every sheet');

  /* the engineer's edits (sheet editor) reach the drawing, and so the PDF */
  const shs = L.elecSheets(s), msmSheet = shs.find(x => x.kind === 'msm');
  const key = L.elecSheetKey(msmSheet);
  const leadId = 'lead:To SSC1 CommP · Sheet 4';
  const drawSheet = (edits, interactive) => {
    s.edits = edits; calls.length = 0; rec.pages = 1;
    L.elecDraw(rec, s, lib, { title: 'x' }, { only: msmSheet.n, interactive: interactive });
    return calls;
  };
  drawSheet({});
  const base = calls.find(c => c[0] === 'poly' && c[2] && c[2].id === leadId)[3].slice();
  drawSheet({ [key]: {
    hide: { 'end:To SSC2 CommP · Sheet 4': true, 'label:To SSC2 CommP · Sheet 4': true, 'lead:To SSC2 CommP · Sheet 4': true },
    text: { 'tag:MSM-1 Back': 'MSM-1 Back (Rack 1)' },
    path: { [leadId]: [base[0], base[1], base[2], base[3] - 5, base[4], base[5] - 5, base[6], base[7]] },
    move: { 'end:To SSC3 CommP · Sheet 5': [0, -4] },
    add: [{ id: 'add:1', kind: 'note', text: 'Check gland sizes on site', x: 300, y: 100, w: 50 }] } });
  ok(rec.pages === 1, 'one sheet drawn on its own (editor preview)');
  ok(!texts(1).includes('To SSC2 CommP · Sheet 4') && !calls.some(c => c[2] && c[2].id === 'lead:To SSC2 CommP · Sheet 4'), 'a deleted lead and its label are left off');
  ok(texts(1).includes('MSM-1 Back (Rack 1)') && !texts(1).includes('MSM-1 Back'), 'changed words print');
  ok(calls.find(c => c[0] === 'poly' && c[2] && c[2].id === leadId)[3][3] === base[3] - 5, 'a re-routed lead is drawn as routed');
  const sscLead3 = calls.find(c => c[0] === 'poly' && c[2] && c[2].id === 'lead:To SSC3 CommP · Sheet 5')[3];
  drawSheet({});
  const sscLead3Base = calls.find(c => c[0] === 'poly' && c[2] && c[2].id === 'lead:To SSC3 CommP · Sheet 5')[3];
  ok(sscLead3[sscLead3.length - 1] === sscLead3Base[sscLead3Base.length - 1] - 4, 'a moved label takes the end of its lead with it');
  drawSheet({ [key]: { add: [{ id: 'add:1', kind: 'note', text: 'Check gland sizes on site', x: 300, y: 100, w: 50 }] } });
  ok(texts(1).includes('Check gland sizes on site'), 'an added note is drawn');
  /* boxes and lines the engineer drew: dashed by default, dotted or solid on request, in the PDF too */
  const rects = [];
  const withRects = Object.assign({}, rec, { pages: 1, newPage() { this.pages++; return this; }, rect(x, y, w, h, o) { rects.push([x, y, w, h, o]); return this; } });
  calls.length = 0;
  s.edits = { [key]: { add: [{ id: 'add:b', kind: 'box', x: 276, y: 145, w: 34, h: 19 }, { id: 'add:l', kind: 'line', pts: [310, 150, 330, 120], style: 'dotted', color: '#e11d1d' }] } };
  L.elecDraw(withRects, s, lib, { title: 'x' }, { only: msmSheet.n });
  const drawnBox = rects.find(r => r[0] === 276 && r[1] === 145 && r[2] === 34 && r[3] === 19);
  ok(drawnBox && drawnBox[4].dash && drawnBox[4].dash[0] === 1.6 && rects.filter(r => r[0] === 276 && r[1] === 145).length === 1, 'a drawn box prints dashed, without the editor\'s grab edge');
  const drawnLine = calls.find(c => c[0] === 'poly' && c[3].join() === '310,150,330,120');
  ok(drawnLine && drawnLine[2].dash[0] === 0 && drawnLine[2].color === '#e11d1d', 'a drawn line prints dotted and red as chosen');
  /* the editor's view marks each item */
  const groups = [];
  const withGroups = Object.assign({}, rec, { pages: 1, newPage() { this.pages++; return this; }, group(open, o) { if (open) groups.push(o.data); return this; } });
  s.edits = {}; L.elecDraw(withGroups, s, lib, { title: 'x' }, { only: msmSheet.n, interactive: true });
  ok(groups.some(g => g.id === 'tag:MSM-1 Back') && groups.some(g => g.id === 'note:panel' || /^box:/.test(g.id)) && groups.some(g => /^end:To /.test(g.id)) && groups.some(g => /^label:To SSC1 CommP/.test(g.id)), 'the editor sees tags, notes, connectors and their labels as separate items');
  ok(groups.some(g => g.id === 'part:msm' && g.kind === 'part') && groups.some(g => g.id === 'part:acdp') && groups.some(g => /^frame:comm/.test(g.id)) && groups.some(g => /^frame:estop/.test(g.id)) && !groups.some(g => /^frame:acdp power/.test(g.id)), 'the MSM and ACDP are items, and each group of inline connectors has a frame (AYK review, 11 Dec 2026); ACDP1 powers SSC1-3 in its own rack: AYK harness, no connectors, no frame');
  /* a part moved or resized: its leads start from its ports where it now is */
  drawSheet({ [key]: { move: { 'part:msm': [12, -6] } } });
  const movedLead = calls.find(c => c[0] === 'poly' && c[2] && c[2].id === leadId)[3];
  ok(Math.abs(movedLead[0] - base[0] - 12) < 1e-6 && Math.abs(movedLead[1] - base[1] + 6) < 1e-6, 'a moved MSM takes the start of its leads with it');
  drawSheet({ [key]: { size: { 'part:msm': 1.2 } } });
  const bigLead = calls.find(c => c[0] === 'poly' && c[2] && c[2].id === leadId)[3];
  ok(Math.abs(bigLead[0] - base[0]) > 1, 'a resized MSM moves its ports, and its leads follow');
  /* the routes of an SSC front's module string can be re-routed: each has an id */
  const frontSheet = shs.find(x => x.kind === 'fronts');
  calls.length = 0; rec.pages = 1; s.edits = {};
  L.elecDraw(rec, s, lib, { title: 'x' }, { only: frontSheet.n });
  ok(['S', 'N', 'S+', 'S-'].every(t => calls.some(c => c[0] === 'poly' && c[2] && c[2].id === `chain:${frontSheet.items[0]} ${t}`)), 'the SSC to module cables have ids, so the engineer can re-route them');
  /* a liquid-cooled project draws AYK's liquid-cooled module (A2049602) in the string, wired the same */
  const airPolys = calls.filter(c => c[0] === 'poly').length;
  calls.length = 0; rec.pages = 1;
  L.elecDraw(rec, s, lib, { title: 'x', cooling: 'liquid' }, { only: frontSheet.n });
  ok(calls.filter(c => c[0] === 'poly').length !== airPolys && ['S', 'N', 'S+', 'S-'].every(t => calls.some(c => c[0] === 'poly' && c[2] && c[2].id === `chain:${frontSheet.items[0]} ${t}`)), 'liquid cooling: the liquid-cooled module drawing, same cables');
  /* the notes wrap without a hanging indent, the 19-pin connector carries no name, the project number is in the title block */
  calls.length = 0; rec.pages = 1;
  L.elecDraw(rec, s, lib, { title: 'x', projectNo: 'P1234' }, { only: 1 });
  ok(texts(1).includes('Project No: P1234') && !texts(1).some(t => /pin connector/i.test(t)), 'project number in the title block; no "19-pin connector" name');
  /* any text's own font size (pt), and the sheets' text size in points (AYK 11 Dec 2026) */
  const sized = [], recS = Object.assign({}, rec, { pages: 1, text(t, x, y, o) { sized.push([t, o && o.size]); return this; } });
  const k1 = L.elecSheetKey(shs[0]);
  s.edits = { [k1]: { font: { 'tag:Figure 1': 20 } } };
  L.elecDraw(recS, s, lib, { title: 'x' }, { only: 1 });
  const notesTag = sized.find(c => c[0] === 'Figure 1');
  ok(notesTag && Math.abs(notesTag[1] - 20 * 25.4 / 72) < 1e-6, 'a text given 20 pt prints 20 pt high');
  ok(L.elecTextSizeOf({ textScale: 1.25 }) === 8 && L.elecTextSizeOf({ textSize: 30 }) === 30 && L.elecTextSizeOf({}) === 8 && L.ELEC_FONT_SIZES[0] === 2 && L.ELEC_FONT_SIZES.slice(-1)[0] === 40, 'text sizes 2 to 40 pt; an older Large reads as 8 pt');
  s.edits = {};
  ok(!texts(1).some(t => /^ {2}\S/.test(t)), 'wrapped note lines start where their paragraph starts');
  delete s.edits;

  /* the real PDF */
  const pdf = await L.elecPdf(s, lib, { title: 'S10195', docNumber: 'DWG2527' });
  const raw = Buffer.from(pdf).toString('latin1');
  ok(raw.startsWith('%PDF-1.4') && /\/Count 11 /.test(raw), 'PDF with 11 pages');
  ok((raw.match(/\/Type \/Page /g) || []).length === 11, 'eleven page objects');
  const xref = raw.lastIndexOf('xref');
  const offsets = raw.slice(xref).split('\n').slice(3).filter(l => / 00000 n /.test(l)).map(l => +l.slice(0, 10));
  ok(offsets.every((o, i) => raw.startsWith((i + 1) + ' 0 obj', o)), 'xref offsets point at their objects');
  /* a part drawing added from the store (an inline connector, an MSM) */
  const choices = L.elecPartChoices(lib);
  ok(choices.some(c => c.part === 'inline') && choices.some(c => c.part === 'msm' && c.view === 'back') && choices.length >= 10, 'every part drawing of the store can be added');
  const pin = L.elecNewPart(lib, 'inline', 'side', 50, 60), pm = L.elecNewPart(lib, 'msm', 'back', 100, 60);
  ok(pin.w === 7.5 && pin.h === 20 && pm.w === 80 && pm.h > 10 && pm.h < 80, 'an added inline connector is the size of the others; other parts 80 mm wide, in proportion');
  const ac = [];
  const rec2 = { poly(p) { ac.push(['poly', p]); return this; }, line() { return this; }, rect() { return this; }, circle() { ac.push(['circle']); return this; }, text(t) { ac.push(['text', t]); return this; } };
  L.elecAdded(rec2, { add: [Object.assign({ id: 'add:p' }, pm)] }, lib);
  ok(ac.filter(c => c[0] === 'poly').length > 20 && ac.some(c => c[0] === 'text' && c[1] === 'Estop1') && ac.every(c => c[0] !== 'poly' || c[1].every((v, i) => i % 2 ? v >= 59 && v <= 61 + pm.h : v >= 99 && v <= 181)), 'an added MSM is drawn with its port names inside its box');
  fs.mkdirSync(path.join(ROOT, 'prototype-output'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'prototype-output', 'electrical-test.pdf'), pdf);
  console.log('Electrical sheet tests passed: ' + n + ' (' + (pdf.length / 1e6).toFixed(2) + ' MB)');
})().catch(e => { console.error(e); process.exit(1); });
