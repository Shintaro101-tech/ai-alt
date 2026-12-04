// Reading a PowerPoint file (.pptx) in the browser: each slide is split into its click
// steps (the slide as it looks after each click of its animations). For every step this
// makes a small .pptx that LibreOffice (js/office.js) draws as a picture. It also keeps
// what the classroom needs to replay the animations: which shapes move and how, the
// sounds, the slide text and the speaker notes.
//
// This is the browser version of tools/pptx2aialt.py; keep the two in step.

const NS = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
};
const SHAPES = new Set(['sp', 'pic', 'grpSp', 'graphicFrame', 'cxnSp', 'contentPart']);
const SLIDE_CT = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const PAGES_PER_CHUNK = 4; // LibreOffice in the browser freezes more often on bigger batches

// PowerPoint preset ids (entrance) -> how AI-ALT animates them. Anything else fades.
const ENTRANCE = { 1: 'appear', 2: 'fly', 10: 'fade', 22: 'wipe', 42: 'float', 47: 'float', 53: 'zoom',
  23: 'zoom', 21: 'wipe', 16: 'wipe', 12: 'fade', 37: 'float', 26: 'zoom', 31: 'zoom' };
const DIRS = { 1: 'top', 2: 'right', 4: 'bottom', 8: 'left', 3: 'right', 6: 'right', 9: 'left', 12: 'left' };
const AUDIO_MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg' };

// ------------------------------------------------------------------ small XML helpers

const parse = (s) => {
  const doc = new DOMParser().parseFromString(s, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('PowerPoint のファイルを読めませんでした（壊れているかもしれません）');
  return doc;
};
const serialize = (doc) => XML_HEAD + new XMLSerializer().serializeToString(doc.documentElement);
const kids = (el, ns, name) => [...(el?.children || [])].filter((c) => c.namespaceURI === NS[ns] && c.localName === name);
const kid = (el, ns, name) => kids(el, ns, name)[0] || null;
const all = (el, ns, name) => (el ? [...el.getElementsByTagNameNS(NS[ns], name)] : []);
const first = (el, ns, name) => all(el, ns, name)[0] || null;
const path = (el, steps) => steps.reduce((e, [ns, name]) => kid(e, ns, name), el);
const rAttr = (el, name) => el?.getAttributeNS(NS.r, name) || null;
const num = (v, d = 0) => (v != null && /^-?\d+$/.test(v) ? parseInt(v, 10) : d);

const dirname = (p) => p.split('/').slice(0, -1).join('/');
const relsPath = (part) => `${dirname(part) ? dirname(part) + '/' : ''}_rels/${part.split('/').pop()}.rels`;
function resolve(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const out = dirname(base) ? dirname(base).split('/') : [];
  for (const seg of target.split('/')) {
    if (seg === '..') out.pop();
    else if (seg && seg !== '.') out.push(seg);
  }
  return out.join('/');
}
const relative = (fromPart, toPart) => {
  const a = dirname(fromPart).split('/').filter(Boolean), b = toPart.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
};

// ------------------------------------------------------------------ the package

export async function openPptx(bytes) {
  const JSZip = await loadJSZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('PowerPoint のファイル（.pptx）として開けませんでした');
  }
  const text = new Map();
  const bin = new Map();
  const has = (name) => Boolean(zip.file(name));
  const read = async (name) => {
    if (!text.has(name)) text.set(name, zip.file(name) ? await zip.file(name).async('string') : null);
    return text.get(name);
  };
  const readBin = async (name) => {
    if (!bin.has(name)) bin.set(name, zip.file(name) ? await zip.file(name).async('uint8array') : null);
    return bin.get(name);
  };
  const rels = async (part) => {
    const x = await read(relsPath(part));
    const out = [];
    if (x) for (const r of all(parse(x), 'rel', 'Relationship')) out.push({ id: r.getAttribute('Id'), type: r.getAttribute('Type') || '', target: r.getAttribute('Target') || '', external: r.getAttribute('TargetMode') === 'External', part: r.getAttribute('TargetMode') === 'External' ? null : resolve(part, r.getAttribute('Target') || '') });
    return out;
  };
  return { zip, has, read, readBin, rels, names: () => Object.keys(zip.files).filter((n) => !zip.files[n].dir) };
}

let jszip;
function loadJSZip() {
  jszip ||= new Promise((ok, fail) => {
    if (window.JSZip) return ok(window.JSZip);
    const s = document.createElement('script');
    s.src = new URL('../engine/jszip.min.js', import.meta.url).href;
    s.onload = () => ok(window.JSZip);
    s.onerror = () => { jszip = null; fail(new Error('部品を読み込めませんでした。インターネットにつながっているか確認してください。')); };
    document.head.append(s);
  });
  return jszip;
}

// ------------------------------------------------------------------ reading the animations

function effectStart(ctn, group) {
  let total = 0;
  for (let node = ctn; node && node !== group; node = node.parentElement) {
    if (node.namespaceURI === NS.p && node.localName === 'cTn') {
      for (const c of kids(kid(node, 'p', 'stCondLst'), 'p', 'cond')) total += num(c.getAttribute('delay'), 0);
    }
  }
  return total;
}

function effectDuration(ctn) {
  const durs = all(ctn, 'p', 'cTn').map((c) => c.getAttribute('dur')).filter((d) => d && d !== 'indefinite').map((d) => num(d, 0)).filter((d) => d > 1);
  return durs.length ? Math.max(...durs) : 500;
}

function readTiming(slide) {
  const seq = all(slide, 'p', 'cTn').find((c) => c.getAttribute('nodeType') === 'mainSeq');
  if (!seq) return [];
  return kids(kid(seq, 'p', 'childTnLst'), 'p', 'par').map((par) => {
    const gctn = kid(par, 'p', 'cTn');
    const conds = kids(kid(gctn, 'p', 'stCondLst'), 'p', 'cond');
    // A click waits ("indefinite"). An animation that starts by itself when the slide opens is
    // written by PowerPoint as "indefinite" plus "when the slide begins" (onBegin).
    const auto = conds.some((c) => c.getAttribute('evt') === 'onBegin') || !conds.some((c) => c.getAttribute('delay') === 'indefinite');
    const effects = [];
    for (const ctn of all(par, 'p', 'cTn')) {
      const cls = ctn.getAttribute('presetClass');
      if (!cls) continue;
      const tgt = first(ctn, 'p', 'spTgt');
      if (!tgt) continue;
      const rg = path(tgt, [['p', 'txEl'], ['p', 'pRg']]);
      effects.push({
        spid: tgt.getAttribute('spid'),
        paras: rg ? [num(rg.getAttribute('st')), num(rg.getAttribute('end'))] : null,
        cls,
        preset: num(ctn.getAttribute('presetID'), 0),
        sub: num(ctn.getAttribute('presetSubtype'), 0),
        start: effectStart(ctn, par),
        dur: effectDuration(ctn),
      });
    }
    const sounds = all(par, 'p', 'sndTgt').map((snd) => {
      let node = snd.parentElement;
      while (node && !(node.namespaceURI === NS.p && node.localName === 'cMediaNode')) node = node.parentElement;
      const ctn = node ? kid(node, 'p', 'cTn') : null;
      return { rid: rAttr(snd, 'embed'), name: snd.getAttribute('name') || '', start: ctn ? effectStart(ctn, par) : 0 };
    });
    const media = [];
    for (const cmd of all(par, 'p', 'cmd')) {
      const what = (cmd.getAttribute('cmd') || '').split('(')[0];
      const tgt = first(cmd, 'p', 'spTgt');
      if (!tgt || !['playFrom', 'togglePause', 'stop'].includes(what)) continue;
      const ctn = path(cmd, [['p', 'cBhvr'], ['p', 'cTn']]);
      const m = /playFrom\(([\d.]+)\)/.exec(cmd.getAttribute('cmd') || '');
      media.push({ spid: tgt.getAttribute('spid'), cmd: what, from: m ? parseFloat(m[1]) : 0, start: ctn ? effectStart(ctn, par) : 0 });
    }
    return { auto, effects, sounds, media };
  });
}

// Auto groups at the very start belong to the slide's first state; later auto groups run
// right after the click before them.
function clickSteps(groups) {
  const start = [], clicks = [];
  for (const g of groups) {
    if (g.auto) (clicks.length ? clicks[clicks.length - 1] : start).push(...g.effects);
    else clicks.push([...g.effects]);
  }
  return { start, clicks };
}

// For each state 0..clicks: which shapes / paragraphs are hidden.
function visibility(start, clicks) {
  const firstCls = new Map();
  for (const e of [...start, ...clicks.flat()]) {
    const key = JSON.stringify([e.spid, e.paras]);
    if ((e.cls === 'entr' || e.cls === 'exit') && !firstCls.has(key)) firstCls.set(key, e.cls);
  }
  const shapes = new Set(), paras = new Map();
  for (const [key, cls] of firstCls) {
    if (cls !== 'entr') continue;
    const [spid, rg] = JSON.parse(key);
    if (!rg) shapes.add(spid);
    else for (let i = rg[0]; i <= rg[1]; i++) (paras.get(spid) || paras.set(spid, new Set()).get(spid)).add(i);
  }
  const apply = (effs) => {
    for (const e of effs) {
      if (e.cls !== 'entr' && e.cls !== 'exit') continue;
      const show = e.cls === 'entr';
      if (!e.paras) { if (show) shapes.delete(e.spid); else shapes.add(e.spid); continue; }
      const s = paras.get(e.spid) || paras.set(e.spid, new Set()).get(e.spid);
      for (let i = e.paras[0]; i <= e.paras[1]; i++) { if (show) s.delete(i); else s.add(i); }
    }
  };
  const snap = () => ({ shapes: new Set(shapes), paras: new Map([...paras].map(([k, v]) => [k, new Set(v)])) });
  apply(start);
  const states = [snap()];
  for (const c of clicks) { apply(c); states.push(snap()); }
  return states;
}

// ------------------------------------------------------------------ one state of a slide

function clearFill(rpr) {
  for (const t of ['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill']) kids(rpr, 'a', t).forEach((f) => f.remove());
  const no = rpr.ownerDocument.createElementNS(NS.a, 'a:noFill');
  const ln = kid(rpr, 'a', 'ln');
  if (ln) ln.after(no); else rpr.prepend(no);
}

// Keeps the paragraph's space (so the others don't move) but draws nothing.
function hideParagraph(para) {
  const doc = para.ownerDocument;
  let ppr = kid(para, 'a', 'pPr');
  if (!ppr) { ppr = doc.createElementNS(NS.a, 'a:pPr'); para.prepend(ppr); }
  for (const t of ['buClrTx', 'buClr']) kids(ppr, 'a', t).forEach((b) => b.remove());
  const clr = doc.createElementNS(NS.a, 'a:buClr');
  const rgb = doc.createElementNS(NS.a, 'a:srgbClr');
  rgb.setAttribute('val', 'FFFFFF');
  const alpha = doc.createElementNS(NS.a, 'a:alpha');
  alpha.setAttribute('val', '0');
  rgb.append(alpha);
  clr.append(rgb);
  const before = [...ppr.children].filter((c) => c.namespaceURI === NS.a && ['lnSpc', 'spcBef', 'spcAft'].includes(c.localName));
  if (before.length) before[before.length - 1].after(clr); else ppr.prepend(clr);
  for (const r of [...kids(para, 'a', 'r'), ...kids(para, 'a', 'fld')]) {
    let rpr = kid(r, 'a', 'rPr');
    if (!rpr) { rpr = doc.createElementNS(NS.a, 'a:rPr'); r.prepend(rpr); }
    clearFill(rpr);
  }
  const end = kid(para, 'a', 'endParaRPr');
  if (end) clearFill(end);
}

function stateXml(slideXml, hiddenShapes, hiddenParas) {
  const doc = parse(slideXml);
  const root = doc.documentElement;
  for (const el of [...root.getElementsByTagNameNS(NS.p, '*')]) {
    if (!SHAPES.has(el.localName) || !el.isConnected) continue;
    const nv = first(el, 'p', 'cNvPr');
    if (nv && hiddenShapes.has(nv.getAttribute('id'))) el.remove();
  }
  for (const sp of all(root, 'p', 'sp')) {
    const nv = first(sp, 'p', 'cNvPr');
    const idx = nv ? hiddenParas.get(nv.getAttribute('id')) : null;
    if (!idx?.size) continue;
    kids(kid(sp, 'p', 'txBody'), 'a', 'p').forEach((para, i) => { if (idx.has(i)) hideParagraph(para); });
  }
  // A video shows as its poster picture (LibreOffice here can't draw videos).
  for (const pic of all(root, 'p', 'pic')) {
    const nvPr = path(pic, [['p', 'nvPicPr'], ['p', 'nvPr']]);
    if (!kid(nvPr, 'a', 'videoFile')) continue;
    kids(nvPr, 'a', 'videoFile').forEach((v) => v.remove());
    kids(nvPr, 'p', 'extLst').forEach((v) => v.remove());
  }
  kids(root, 'p', 'timing').forEach((t) => t.remove());
  kids(root, 'p', 'transition').forEach((t) => t.remove());
  for (const ac of kids(root, 'mc', 'AlternateContent')) if (first(ac, 'p', 'transition')) ac.remove();
  return serialize(doc);
}

// ------------------------------------------------------------------ geometry and text

function placeholderKey(el) {
  const ph = first(path(el, [[ 'p', el.localName === 'pic' ? 'nvPicPr' : el.localName === 'graphicFrame' ? 'nvGraphicFramePr' : 'nvSpPr']]), 'p', 'ph');
  if (!ph) return null;
  return { type: ph.getAttribute('type') || 'body', idx: ph.getAttribute('idx') || '0' };
}

function ownXfrm(el) {
  const x = el.localName === 'graphicFrame' ? kid(el, 'p', 'xfrm')
    : el.localName === 'grpSp' ? path(el, [['p', 'grpSpPr'], ['a', 'xfrm']])
      : path(el, [['p', 'spPr'], ['a', 'xfrm']]);
  const off = kid(x, 'a', 'off'), ext = kid(x, 'a', 'ext');
  if (!off || !ext) return null;
  return { x: num(off.getAttribute('x')), y: num(off.getAttribute('y')), w: num(ext.getAttribute('cx')), h: num(ext.getAttribute('cy')), xfrm: x };
}

function findPlaceholder(doc, key, byIdx) {
  if (!doc) return null;
  const sps = all(doc.documentElement, 'p', 'sp');
  const norm = (t) => ({ ctrTitle: 'title', subTitle: 'body', obj: 'body' }[t] || t);
  for (const sp of sps) {
    const k = placeholderKey(sp);
    if (!k) continue;
    if (byIdx ? k.idx === key.idx && key.idx !== '0' : norm(k.type) === norm(key.type)) return sp;
  }
  if (byIdx) for (const sp of sps) { const k = placeholderKey(sp); if (k && norm(k.type) === norm(key.type)) return sp; }
  return null;
}

// spid -> [x, y, w, h] as fractions of the slide (groups resolved; placeholders inherit).
function shapeBoxes(slideDoc, layoutDoc, masterDoc, W, H) {
  const boxes = {};
  const walk = (parent, tf) => {
    for (const el of parent.children) {
      if (el.namespaceURI !== NS.p || !SHAPES.has(el.localName)) continue;
      let xf = ownXfrm(el);
      if (!xf) {
        const key = placeholderKey(el);
        if (key) {
          const lay = findPlaceholder(layoutDoc, key, true);
          xf = (lay && ownXfrm(lay)) || (() => { const m = findPlaceholder(masterDoc, key, false); return m && ownXfrm(m); })();
        }
      }
      if (!xf) continue;
      const [X, Y] = tf.map(xf.x, xf.y);
      const nv = first(el, 'p', 'cNvPr');
      if (nv) boxes[nv.getAttribute('id')] = [X / W, Y / H, (xf.w * tf.sx) / W, (xf.h * tf.sy) / H];
      if (el.localName === 'grpSp') {
        const chOff = kid(xf.xfrm, 'a', 'chOff'), chExt = kid(xf.xfrm, 'a', 'chExt');
        if (!chOff || !chExt) continue;
        const cx0 = num(chOff.getAttribute('x')), cy0 = num(chOff.getAttribute('y'));
        const ksx = (xf.w * tf.sx) / (num(chExt.getAttribute('cx')) || 1), ksy = (xf.h * tf.sy) / (num(chExt.getAttribute('cy')) || 1);
        walk(el, { map: (px, py) => [X + (px - cx0) * ksx, Y + (py - cy0) * ksy], sx: ksx, sy: ksy });
      }
    }
  };
  const tree = path(slideDoc.documentElement, [['p', 'cSld'], ['p', 'spTree']]);
  if (tree) walk(tree, { map: (x, y) => [x, y], sx: 1, sy: 1 });
  return boxes;
}

const paraText = (p) => [...p.getElementsByTagNameNS(NS.a, '*')]
  .map((e) => (e.localName === 't' ? e.textContent : e.localName === 'br' ? '\n' : '')).join('');
const bodyText = (txBody) => kids(txBody, 'a', 'p').map(paraText).join('\n').trim();

function slideText(doc) {
  const out = [];
  const walk = (parent) => {
    for (const el of parent.children) {
      if (el.namespaceURI !== NS.p) continue;
      if (el.localName === 'grpSp') walk(el);
      else if (el.localName === 'sp') { const t = bodyText(kid(el, 'p', 'txBody')); if (t) out.push(t); }
      else if (el.localName === 'graphicFrame') {
        for (const tr of all(el, 'a', 'tr')) out.push(kids(tr, 'a', 'tc').map((tc) => bodyText(kid(tc, 'a', 'txBody'))).join(' | '));
      }
    }
  };
  const tree = path(doc.documentElement, [['p', 'cSld'], ['p', 'spTree']]);
  if (tree) walk(tree);
  return out.join('\n');
}

function slideTitle(doc) {
  for (const sp of all(doc.documentElement, 'p', 'sp')) {
    const k = placeholderKey(sp);
    if (k && (k.type === 'title' || k.type === 'ctrTitle')) {
      const t = bodyText(kid(sp, 'p', 'txBody'));
      if (t) return t.split('\n')[0];
    }
  }
  return '';
}

function notesText(doc) {
  if (!doc) return '';
  for (const sp of all(doc.documentElement, 'p', 'sp')) {
    const k = placeholderKey(sp);
    if (k && k.type === 'body') return bodyText(kid(sp, 'p', 'txBody'));
  }
  return '';
}

// ------------------------------------------------------------------ sounds

async function audioUrl(pkg, part, cache) {
  if (!part) return null;
  if (cache.has(part)) return cache.get(part);
  const ext = part.split('.').pop().toLowerCase();
  const bytes = AUDIO_MIME[ext] ? await pkg.readBin(part) : null;
  const url = bytes ? await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(new Blob([bytes], { type: AUDIO_MIME[ext] })); }) : null;
  cache.set(part, url);
  return url;
}

async function slideSounds(pkg, part, doc, groups, relMap, cache, skipped) {
  const root = doc.documentElement;
  const shapes = {};
  for (const nv of [...all(root, 'p', 'nvPicPr'), ...all(root, 'p', 'nvSpPr')]) {
    const cnv = kid(nv, 'p', 'cNvPr'), nvPr = kid(nv, 'p', 'nvPr');
    const audio = kid(nvPr, 'a', 'audioFile');
    if (!cnv || !audio) continue;
    let target = null;
    for (const e of nvPr.getElementsByTagName('*')) if (e.localName === 'media' && relMap[rAttr(e, 'embed')]) target = relMap[rAttr(e, 'embed')];
    shapes[cnv.getAttribute('id')] = target || relMap[rAttr(audio, 'link')] || null;
  }
  const settings = {};
  for (const node of all(root, 'p', 'cMediaNode')) {
    const tgt = path(node, [['p', 'tgtEl'], ['p', 'spTgt']]);
    if (!tgt) continue;
    const ctn = kid(node, 'p', 'cTn');
    settings[tgt.getAttribute('spid')] = {
      vol: Math.round(num(node.getAttribute('vol'), 100000) / 1000) / 100,
      loop: ctn?.getAttribute('repeatCount') === 'indefinite',
      slides: Math.max(1, num(node.getAttribute('numSld'), 1)),
    };
  }
  const note = async (p) => { const src = await audioUrl(pkg, p, cache); if (!src && p) skipped.add(p.split('/').pop()); return src; };
  const out = [];
  let click = 0, seenClick = false;
  for (const g of groups) {
    if (!g.auto) { click++; seenClick = true; }
    const at = seenClick || !g.auto ? click : 0;
    for (const s of g.sounds) {
      const src = relMap[s.rid] ? await note(relMap[s.rid]) : null;
      if (src) out.push({ at, start: s.start, kind: 'sfx', src, name: s.name });
    }
    for (const m of g.media) {
      const p = shapes[m.spid];
      const src = p ? await note(p) : null;
      if (!src) continue;
      const st = settings[m.spid] || { vol: 1, loop: false, slides: 1 };
      out.push({ at, start: m.start, kind: 'track', cmd: m.cmd, from: m.from, id: `${part}#${m.spid}`, src, vol: st.vol, loop: st.loop, slides: st.slides, name: p.split('/').pop() });
    }
  }
  let transition = null;
  const tr = first(root, 'p', 'transition');
  if (tr) {
    const snd = first(first(tr, 'p', 'stSnd'), 'p', 'snd');
    if (snd && relMap[rAttr(snd, 'embed')]) {
      const src = await note(relMap[rAttr(snd, 'embed')]);
      if (src) transition = { src, loop: ['1', 'true'].includes(snd.parentElement.getAttribute('loop')), name: snd.getAttribute('name') || '' };
    } else if (first(tr, 'p', 'endSnd')) transition = { stop: true };
  }
  return { sounds: out, transition };
}

function effectForBrowser(e, boxes) {
  const box = boxes[e.spid];
  if (!box) return null;
  let kind = 'fade', dir = '';
  if (e.cls === 'entr') {
    kind = ENTRANCE[e.preset] || 'fade';
    if (kind === 'fly' || kind === 'wipe') dir = DIRS[e.sub] || (kind === 'fly' ? 'bottom' : 'left');
    if (e.paras && ['fly', 'zoom', 'float'].includes(kind)) kind = 'fade';
  } else if (e.cls !== 'exit') return null;
  return { box: box.map((v) => Math.round(v * 1e5) / 1e5), kind, dir, exit: e.cls === 'exit', start: e.start, dur: Math.min(Math.max(e.dur, 1), 3000) };
}

// ------------------------------------------------------------------ the whole deck

// Reads every slide: what each click shows, how it animates, sounds, text and notes.
// Returns { aspect, slides: [{ number, title, text, notes, transition, clicks, sounds,
// transitionSound, part, states, skipped }], skippedSounds } — `states` are the slide XMLs to draw,
// `skipped` the names of that slide's sounds that can't be played in a browser.
export async function readDeck(pkg) {
  const presPart = 'ppt/presentation.xml';
  const pres = parse(await pkg.read(presPart));
  const sz = first(pres.documentElement, 'p', 'sldSz');
  const W = num(sz?.getAttribute('cx'), 12192000), H = num(sz?.getAttribute('cy'), 6858000);
  const presRels = Object.fromEntries((await pkg.rels(presPart)).map((r) => [r.id, r]));
  const order = all(pres.documentElement, 'p', 'sldId').map((s) => presRels[rAttr(s, 'id')]?.part).filter(Boolean);
  const docCache = new Map();
  const docOf = async (p) => {
    if (!p) return null;
    if (!docCache.has(p)) { const x = await pkg.read(p); docCache.set(p, x ? parse(x) : null); }
    return docCache.get(p);
  };
  const audio = new Map(), skipped = new Set();
  const slides = [];
  for (const [i, part] of order.entries()) {
    const xml = await pkg.read(part);
    if (!xml) continue;
    const doc = parse(xml);
    if (doc.documentElement.getAttribute('show') === '0') continue; // hidden slides aren't shown
    const rels = await pkg.rels(part);
    const relMap = Object.fromEntries(rels.filter((r) => !r.external).map((r) => [r.id, r.part]));
    const layoutPart = rels.find((r) => r.type.endsWith('/slideLayout'))?.part;
    const layout = await docOf(layoutPart);
    const masterPart = layoutPart ? (await pkg.rels(layoutPart)).find((r) => r.type.endsWith('/slideMaster'))?.part : null;
    const master = await docOf(masterPart);
    const notesPart = rels.find((r) => r.type.endsWith('/notesSlide'))?.part;
    const groups = readTiming(doc);
    const { start, clicks } = clickSteps(groups);
    const states = visibility(start, clicks).map((v) => stateXml(xml, v.shapes, v.paras));
    const boxes = shapeBoxes(doc, layout, master, W, H);
    const mine = new Set();
    const { sounds, transition } = await slideSounds(pkg, part, doc, groups, relMap, audio, mine);
    for (const n of mine) skipped.add(n);
    slides.push({
      number: i + 1,
      title: slideTitle(doc),
      text: slideText(doc),
      notes: notesText(await docOf(notesPart)),
      transition: Boolean(first(doc.documentElement, 'p', 'transition')),
      clicks: clicks.map((c) => c.map((e) => effectForBrowser(e, boxes)).filter(Boolean)),
      sounds,
      transitionSound: transition,
      part,
      states,
      skipped: [...mine],
    });
  }
  return { aspect: Math.round((W / H) * 1e5) / 1e5, slides, skippedSounds: [...skipped] };
}

// Splits the deck's states into small batches: [{ slide (index), from, states }].
export function chunks(deck) {
  const out = [];
  deck.slides.forEach((s, si) => {
    for (let k = 0; k < s.states.length; k += PAGES_PER_CHUNK) out.push({ slide: si, from: k, part: s.part, states: s.states.slice(k, k + PAGES_PER_CHUNK) });
  });
  return out;
}

// A .pptx holding only the given states of one slide, and only the parts they need.
export async function buildChunk(pkg, part, states) {
  const JSZip = await loadJSZip();
  const presPart = 'ppt/presentation.xml', presRelsPart = relsPath(presPart);
  const extra = new Map(); // part -> string | Uint8Array (new or changed parts)

  const pres = parse(await pkg.read(presPart));
  const presRels = parse(await pkg.read(presRelsPart));
  for (const r of all(presRels, 'rel', 'Relationship')) if ((r.getAttribute('Type') || '').endsWith('/slide')) r.remove();
  const lst = first(pres.documentElement, 'p', 'sldIdLst');
  if (lst) [...lst.children].forEach((c) => c.remove());
  for (const ext of all(pres.documentElement, 'p', 'extLst')) ext.remove();
  kids(pres.documentElement, 'p', 'custShowLst').forEach((c) => c.remove());

  const ct = parse(await pkg.read('[Content_Types].xml'));
  const ctRoot = ct.documentElement;
  const addOverride = (name, type) => {
    const o = ct.createElementNS(NS.ct, 'Override');
    o.setAttribute('PartName', '/' + name);
    o.setAttribute('ContentType', type);
    ctRoot.append(o);
  };
  const typeOf = (name) => [...ctRoot.children].find((o) => o.getAttribute('PartName') === '/' + name)?.getAttribute('ContentType');

  const srcRelsXml = await pkg.read(relsPath(part));
  const copies = new Map();
  for (const [n0, xml] of states.entries()) {
    const n = n0 + 1;
    const newPart = `ppt/slides/slide${n}.xml`;
    extra.set(newPart, xml);
    if (srcRelsXml) {
      const rels = parse(srcRelsXml);
      for (const r of all(rels, 'rel', 'Relationship')) {
        const t = r.getAttribute('Type') || '';
        if (t.endsWith('/notesSlide') || t.endsWith('/comments')) { r.remove(); continue; }
        if (r.getAttribute('TargetMode') === 'External') continue;
        if (!/\/(chart|diagramData|diagramLayout|diagramColors|diagramQuickStyle|diagramDrawing)$/.test(t)) continue;
        // Charts and SmartArt can't be shared by several slides: give each its own copy.
        const tp = resolve(part, r.getAttribute('Target'));
        const c = (copies.get(tp) || 0) + 1;
        copies.set(tp, c);
        if (c === 1) continue;
        const dot = tp.lastIndexOf('.');
        const np = `${tp.slice(0, dot)}_c${c}${tp.slice(dot)}`;
        extra.set(np, await pkg.readBin(tp));
        const rp = relsPath(tp);
        if (pkg.has(rp)) extra.set(relsPath(np), await pkg.read(rp));
        const type = typeOf(tp);
        if (type) addOverride(np, type);
        r.setAttribute('Target', relative(newPart, np));
      }
      extra.set(relsPath(newPart), serialize(rels));
    }
    addOverride(newPart, SLIDE_CT);
    const rid = `rIdAialt${n}`;
    const rel = presRels.createElementNS(NS.rel, 'Relationship');
    rel.setAttribute('Id', rid);
    rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide');
    rel.setAttribute('Target', `slides/slide${n}.xml`);
    presRels.documentElement.append(rel);
    if (lst) {
      const sid = pres.createElementNS(NS.p, 'p:sldId');
      sid.setAttribute('id', String(255 + n));
      sid.setAttributeNS(NS.r, 'r:id', rid);
      lst.append(sid);
    }
  }
  extra.set(presPart, serialize(pres));
  extra.set(presRelsPart, serialize(presRels));
  extra.set('[Content_Types].xml', serialize(ct));

  // Keep only what the new slides (and the masters, layouts and theme) reach.
  const keep = new Set(['[Content_Types].xml']);
  const todo = ['', ...[...extra.keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))];
  const seen = new Set();
  const textOf = async (name) => (extra.has(name) ? extra.get(name) : pkg.read(name));
  while (todo.length) {
    const p = todo.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    if (p) keep.add(p);
    const rp = p ? relsPath(p) : '_rels/.rels';
    if (!extra.has(rp) && !pkg.has(rp)) continue;
    keep.add(rp);
    for (const r of all(parse(await textOf(rp)), 'rel', 'Relationship')) {
      if (r.getAttribute('TargetMode') === 'External') continue;
      const t = (r.getAttribute('Type') || '');
      if (t.endsWith('/slide') && p !== presPart) continue; // links from slide to slide
      const tp = resolve(p || 'x', r.getAttribute('Target') || '');
      if (extra.has(tp) || pkg.has(tp)) todo.push(tp);
    }
  }
  const out = new JSZip();
  out.file('[Content_Types].xml', extra.get('[Content_Types].xml'));
  for (const name of keep) {
    if (name === '[Content_Types].xml') continue;
    if (extra.has(name)) out.file(name, extra.get(name));
    else if (/\.(xml|rels)$/i.test(name)) out.file(name, await pkg.read(name));
    else out.file(name, await pkg.readBin(name));
  }
  return out.generateAsync({ type: 'uint8array', compression: 'STORE' });
}
