// PowerPoint → slide pictures, entirely in this browser: LibreOffice compiled to
// WebAssembly (engine/, about 80 MB, kept in the browser's storage after the first time)
// draws each click step that js/pptx.js prepares. Nothing is sent anywhere.
//
// Needs a cross-origin isolated page (coi-serviceworker.js in index.html takes care of it).

import { openPptx, readDeck, chunks, buildChunk } from './pptx.js';

const ENGINE = new URL('../engine/', import.meta.url).href;
const CACHE = 'aialt-engine-1'; // bump when the engine files change
const FILES = [
  { name: 'soffice.wasm.gz', size: 48.5e6 },
  { name: 'soffice.data.gz', size: 28.4e6 },
  { name: 'NotoSansJP-Regular.ttf.gz', size: 3.3e6 },
  { name: 'NotoSansJP-Bold.ttf.gz', size: 3.4e6 },
];
export const ENGINE_MB = Math.round(FILES.reduce((s, f) => s + f.size, 0) / 1e6);
const WIDTH = 1600;

export const canConvertHere = () => typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated === true && 'DecompressionStream' in self;

// Whether the engine is already saved in this browser (then starting takes seconds).
export async function engineSaved() {
  try {
    const c = await caches.open(CACHE);
    return (await Promise.all(FILES.map((f) => c.match(ENGINE + f.name)))).every(Boolean);
  } catch { return false; }
}

async function fetchSaved(name, onBytes, signal) {
  const url = ENGINE + name;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* private mode etc. */ }
  const hit = cache && await cache.match(url);
  if (hit) { const b = await hit.arrayBuffer(); onBytes(b.byteLength, true); return b; }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`変換の部品をダウンロードできませんでした（${res.status}）`);
  const reader = res.body.getReader();
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.byteLength, false);
  }
  const blob = new Blob(parts);
  if (cache) cache.put(url, new Response(blob)).catch(() => {});
  return blob.arrayBuffer();
}

const gunzip = (buf) => new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const race = (p, ms) => Promise.race([p.then((x) => x ?? true, () => null), wait(ms).then(() => null)]);
const cancelled = () => new DOMException('cancelled', 'AbortError');
// p, but rejected as soon as signal is aborted (p itself keeps going).
const unlessAborted = (p, signal) => (!signal ? p : new Promise((ok, fail) => {
  if (signal.aborted) { fail(cancelled()); return; }
  signal.addEventListener('abort', () => fail(cancelled()), { once: true });
  p.then(ok, fail);
}));

let enginePromise = null;
let engineStop = null; // aborts the engine's download and start ("中止する")

// Downloads (or takes from storage) and starts LibreOffice. progress({ phase, loaded, total, fromCache }).
async function startEngine(progress, signal) {
  const total = FILES.reduce((s, f) => s + f.size, 0);
  let loaded = 0, allCached = true;
  const bufs = await Promise.all(FILES.map((f) => fetchSaved(f.name, (n, cached) => {
    loaded += n;
    allCached &&= cached;
    progress({ phase: 'download', loaded: Math.min(loaded, total), total, fromCache: cached });
  }, signal)));
  if (signal.aborted) throw cancelled();
  progress({ phase: 'start', fromCache: allCached });
  const [wasm, data, reg, bold] = await Promise.all(bufs.map(gunzip));
  const { WorkerBrowserConverter } = await import(ENGINE + 'browser.js');
  const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
  const dataUrl = URL.createObjectURL(new Blob([data]));
  const fonts = [{ filename: 'NotoSansJP-Regular.ttf', data: new Uint8Array(reg) }, { filename: 'NotoSansJP-Bold.ttf', data: new Uint8Array(bold) }];
  const warm = new Uint8Array(await (await fetch(ENGINE + 'warmup.pptx')).arrayBuffer());
  const make = async () => {
    for (let i = 0; i < 6; i++) {
      if (signal.aborted) throw cancelled();
      const c = new WorkerBrowserConverter({
        sofficeJs: ENGINE + 'soffice.js', sofficeWorkerJs: ENGINE + 'soffice.worker.js', sofficeWasm: wasmUrl, sofficeData: dataUrl,
        browserWorkerJs: ENGINE + 'browser.worker.global.js',
        fonts: fonts.map((f) => ({ filename: f.filename, data: f.data.slice() })),
      });
      await c.initialize();
      // LibreOffice keeps starting threads for a moment after it says it's ready; converting
      // straight away can freeze it. A tiny test deck proves it's really ready.
      // (Measured: 1.5 s works best; shorter or longer both freeze more often later.)
      await wait(1500);
      const ok = await race(c.renderPagePreviews(warm.slice(), { inputFormat: 'pptx' }, { width: 320 }), 4000);
      // Cancelled meanwhile: don't leave this one running in the background.
      if (signal.aborted) { kill(c); throw cancelled(); }
      if (ok) return c;
      kill(c);
    }
    throw new Error('変換の部品がうまく動きませんでした。ページを読み直して、もう一度試してください。');
  };
  return { make, conv: await make() };
}

// LibreOffice gives the pixels as BGRA; the canvas wants RGBA.
function toJpeg(canvas, p) {
  const px = new Uint8ClampedArray(p.data.buffer, p.data.byteOffset, p.width * p.height * 4);
  for (let i = 0; i < px.length; i += 4) { const b = px[i]; px[i] = px[i + 2]; px[i + 2] = b; px[i + 3] = 255; }
  canvas.width = p.width;
  canvas.height = p.height;
  canvas.getContext('2d').putImageData(new ImageData(px, p.width, p.height), 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function kill(c) {
  try { c?.worker?.terminate(); } catch { /* gone */ }
  if (c) c.worker = null;
}

// Converts a .pptx file. progress(info) is called often; see the editor's progress screen.
// Returns { name, aspect, slides: [{ number, title, text, notes, transition, clicks, sounds,
// transitionSound, steps: [jpeg data URL] }], skippedSounds }.
// only: a Set of slide numbers to convert (the others are left out), e.g. slides fixed in PowerPoint.
export async function convertPptx(file, progress, signal, only = null) {
  const stop = () => { if (signal?.aborted) throw cancelled(); };
  if (!canConvertHere()) throw new Error('このブラウザでは PowerPoint を変換できません。Google Chrome で開くか、PDF で書き出して入れてください。');

  if (!enginePromise) {
    engineStop = new AbortController();
    enginePromise = startEngine((p) => progress({ ...p }), engineStop.signal);
  }
  const starting = enginePromise;
  starting.catch(() => { if (enginePromise === starting) enginePromise = null; });

  progress({ phase: 'read' });
  const pkg = await openPptx(await file.arrayBuffer());
  const deck = await readDeck(pkg);
  if (!deck.slides.length) throw new Error('スライドが見つかりませんでした');
  const wanted = (s) => !only || only.has(s.number);
  if (!deck.slides.some(wanted)) throw new Error('選んだスライドが見つかりませんでした');
  const list = chunks(deck).filter((c) => wanted(deck.slides[c.slide]));
  const pages = list.reduce((s, c) => s + c.states.length, 0);
  progress({ phase: 'plan', slides: deck.slides.filter(wanted).length, pages });
  stop();

  const engine = await unlessAborted(enginePromise, signal);
  stop();
  const steps = deck.slides.map((s) => new Array(s.states.length));
  const stats = { build: 0, render: 0, encode: 0, restarts: 0, pages };
  self.aialtConvertStats = stats; // for checking speed in the console
  let done = 0, slowest = 0;
  const t0 = performance.now();
  // Keep LibreOffice busy: the next batch's file is made while it draws, and it draws the
  // next batch while this page turns the last one into JPEGs.
  const built = [];
  const build = (k) => built[k] ||= (async () => {
    const t = performance.now();
    const b = await buildChunk(pkg, list[k].part, list[k].states);
    stats.build += performance.now() - t;
    return b;
  })();
  const draw = async (k) => {
    const c = list[k];
    const input = await build(k);
    built[k] = null;
    if (k + 1 < list.length) build(k + 1).catch(() => {});
    const t = performance.now();
    for (let attempt = 1; attempt <= 6; attempt++) {
      if (signal?.aborted) return null;
      // A batch normally takes well under a second; when LibreOffice freezes it never ends, so
      // waiting long only wastes time. Allow several times the slowest batch seen so far, and
      // more on each retry in case this computer is just slow.
      const limit = Math.max(1500 + c.states.length * 300 + input.length / 1e4, slowest * c.states.length * 5) * 2 ** Math.min(attempt - 1, 3);
      const t1 = performance.now();
      const r = await race(unlessAborted(engine.conv.renderPagePreviews(input.slice(), { inputFormat: 'pptx' }, { width: WIDTH }), signal), limit);
      // Fewer pictures than asked for: try again; in the end take what came (the gaps are filled below).
      if (Array.isArray(r) && r.length && (r.length >= c.states.length || attempt >= 3)) {
        slowest = Math.max(slowest, (performance.now() - t1) / c.states.length);
        stats.render += performance.now() - t;
        return r;
      }
      if (signal?.aborted) return null;
      stats.restarts++;
      progress({ phase: 'restart' });
      kill(engine.conv);
      engine.conv = await engine.make();
      if (signal?.aborted) { kill(engine.conv); return null; }
    }
    throw new Error(`${deck.slides[c.slide].number}枚目のスライドを変換できませんでした`);
  };
  const canvas = document.createElement('canvas');
  let next = draw(0);
  for (const [k, c] of list.entries()) {
    const shots = await next;
    stop();
    next = k + 1 < list.length ? draw(k + 1) : null;
    next?.catch(() => {}); // handled when awaited
    const t = performance.now();
    for (const [i, p] of shots.slice(0, c.states.length).entries()) {
      steps[c.slide][c.from + i] = toJpeg(canvas, p);
      done++;
      progress({ phase: 'convert', done, pages, perPage: (performance.now() - t0) / 1000 / done, preview: steps[c.slide][c.from + i], slide: deck.slides[c.slide].number, slides: deck.slides.length });
    }
    stats.encode += performance.now() - t;
  }
  // Free the memory LibreOffice uses (the downloaded parts stay saved in the browser).
  kill(engine.conv);
  enginePromise = null;
  engineStop = null;

  const slides = deck.slides.map((s, i) => {
    if (!wanted(s)) return null;
    const { part, states, skipped, ...rest } = s;
    // A picture LibreOffice didn't give: show the one before (or after) it, so the
    // animations and sounds still belong to the right clicks.
    const got = [...steps[i]];
    for (let k = 0; k < got.length; k++) got[k] ||= got[k - 1] || got.find(Boolean);
    return { ...rest, steps: got, clicks: s.clicks.slice(0, Math.max(0, got.length - 1)) };
  }).filter(Boolean);
  const skippedSounds = [...new Set(deck.slides.filter(wanted).flatMap((s) => s.skipped || []))];
  return { name: file.name.replace(/\.pptx$/i, ''), aspect: deck.aspect, slides, skippedSounds };
}

// The slides of a .pptx without drawing them (fast): [{ number, title, text }].
export async function outlinePptx(file) {
  const deck = await readDeck(await openPptx(await file.arrayBuffer()));
  return deck.slides.map((s) => ({ number: s.number, title: s.title, text: s.text || '' }));
}

export function cancelEngine() {
  engineStop?.abort();
  engineStop = null;
  enginePromise?.then((e) => kill(e.conv)).catch(() => {});
  enginePromise = null;
}
