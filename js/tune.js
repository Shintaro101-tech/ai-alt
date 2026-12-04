// Fine-tuning one slide in the lesson editor ("🛠 クリック画面と音を調整"):
// - its click screens: remove one (its animation and sounds join the next click), move one
//   earlier or later, or replace one with a picture or a PDF page;
// - its sounds: when each plays, a delay, volume, looping, remove, preview, or add a new one.
//
// A slide's deck: steps = one picture per click (steps[0] is what shows first), clicks[k-1] =
// the animation that leads to steps[k], sounds[].at = the click a sound belongs to (0 = when
// the slide appears).

import { $, $$, esc, toast, readImage } from './util.js';
import { useSpeaker, forgetSpeaker } from './devices.js';

const WIDTH = 1600;
const MAX_SOUND_MB = 15;

const stepName = (k) => (k === 0 ? '最初の画面' : `クリック ${k}`);
const atName = (k) => (k === 0 ? 'スライドが出たとき' : `クリック ${k} のとき`);

function soundLabel(x) {
  if (x.kind !== 'track') return '🔔 効果音';
  if (x.cmd === 'stop') return '⏹ 音楽を止める';
  if (x.cmd === 'togglePause') return '⏯ 音楽の一時停止・再開';
  return '🎵 音楽';
}

export function tuneHTML(s, open) {
  const d = s.deck;
  const n = d.steps.length;
  const sounds = d.sounds || [];
  const atOptions = (cur) => d.steps.map((_, k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${atName(k)}</option>`).join('');
  const soundRow = (x, j) => {
    const playable = Boolean(x.src) && x.cmd !== 'stop' && x.cmd !== 'togglePause';
    return `
      <div class="tune-snd" data-j="${j}">
        <div class="tune-snd-name"><b>${soundLabel(x)}</b> <span class="mini muted">${esc(x.name || '')}</span></div>
        <div class="tune-snd-ctl">
          <label>鳴らす：<select data-sat>${atOptions(Math.min(x.at, n - 1))}</select></label>
          <label>遅らせる：<input type="number" data-sstart min="0" max="60" step="0.1" value="${Math.round((x.start || 0) / 100) / 10}"> 秒</label>
          ${playable ? `<label>音量：<input type="range" data-svol min="0" max="100" step="5" value="${Math.round((x.vol ?? 1) * 100)}"></label>` : ''}
          ${playable && x.kind === 'track' ? `<label><input type="checkbox" data-sloop ${x.loop ? 'checked' : ''}> くり返す</label>
            <label>流し続ける：<input type="number" data-sslides min="1" max="50" step="1" value="${Math.max(1, x.slides || 1)}"> 枚</label>` : ''}
          ${playable ? '<button type="button" class="btn btn-ghost btn-sm" data-splay title="試しに聞く">▶</button>' : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-sremove title="この音を外す">🗑</button>
        </div>
      </div>`;
  };
  const t = d.transitionSound;
  return `
    <details class="tune" ${open ? 'open' : ''}>
      <summary>🛠 クリック画面と音を調整</summary>
      <div class="tune-body">
        <div class="tune-h">クリック画面 <small class="muted">授業ではクリックするたびに左から順に出ます。🔄 で画像か PDF の1ページと入れ替え、🗑 で消せます（消した画面のアニメーションと音は次のクリックにまとまります）。</small></div>
        <div class="tune-steps">
          ${d.steps.map((src, k) => `
            <figure class="tune-step" data-k="${k}">
              <img src="${src}" alt="">
              <figcaption>${stepName(k)}</figcaption>
              <div class="tune-step-btns">
                <button type="button" class="btn btn-ghost btn-sm" data-smove="-1" ${k === 0 ? 'disabled' : ''} title="前へ">←</button>
                <label class="btn btn-ghost btn-sm" title="画像か PDF の1ページと入れ替える">🔄<input type="file" accept="image/*,.pdf,application/pdf" data-sswap hidden></label>
                <button type="button" class="btn btn-ghost btn-sm" data-sdel ${n === 1 ? 'disabled' : ''} title="この画面を消す">🗑</button>
                <button type="button" class="btn btn-ghost btn-sm" data-smove="1" ${k === n - 1 ? 'disabled' : ''} title="後ろへ">→</button>
              </div>
            </figure>`).join('')}
        </div>
        <div class="tune-h">音 <small class="muted">いつ鳴らすか・音量などを変えられます。音声ファイル（MP3・M4A・WAV）を足すこともできます。</small></div>
        ${t?.src ? `
          <div class="tune-snd" data-trans>
            <div class="tune-snd-name"><b>🔀 画面切り替えの音</b> <span class="mini muted">${esc(t.name || '')}（このスライドに進んだとき）</span></div>
            <div class="tune-snd-ctl">
              <button type="button" class="btn btn-ghost btn-sm" data-splay title="試しに聞く">▶</button>
              <button type="button" class="btn btn-ghost btn-sm" data-sremove title="この音を外す">🗑</button>
            </div>
          </div>` : ''}
        ${t?.stop ? `
          <div class="tune-snd" data-trans>
            <div class="tune-snd-name"><b>⏹ このスライドに進むと、鳴っている音を止める</b></div>
            <div class="tune-snd-ctl"><button type="button" class="btn btn-ghost btn-sm" data-sremove title="やめる">🗑</button></div>
          </div>` : ''}
        ${sounds.map(soundRow).join('') || (t ? '' : '<p class="mini muted">このスライドには音がありません。</p>')}
        <div class="tune-foot">
          <label class="btn btn-ghost btn-sm">＋ 音を追加<input type="file" accept="audio/*,.mp3,.m4a,.wav" data-sadd hidden></label>
          <button type="button" class="btn btn-ghost btn-sm" data-reconv title="PowerPoint でこのスライドを直してから">🔄 直した PowerPoint からこのスライドを入れ直す</button>
        </div>
      </div>
    </details>`;
}

// ---------------------------------------------------------------- changes to a deck

// Removes click screen k. Its animation and sounds join the next click (or the previous
// one when it was the last screen), so nothing the teacher set up is lost.
export function removeStep(d, k) {
  const n = d.steps.length;
  const into = (m) => (d.clicks || [])[m - 1] || [];
  const steps = d.steps.filter((_, m) => m !== k);
  const clicks = [];
  for (let m = 1; m < steps.length; m++) {
    const o = m < k ? m : m + 1;
    clicks.push(o === k + 1 && k > 0 ? [...into(k), ...into(k + 1)] : into(o));
  }
  const to = (a) => (a < k ? a : a === k ? (k < n - 1 ? k : k - 1) : a - 1);
  d.steps = steps;
  d.clicks = clicks;
  d.sounds = (d.sounds || []).map((x) => ({ ...x, at: Math.max(0, to(x.at)) }));
}

// Swaps click screens k and j (neighbours). Their sounds go with them; the animations around
// them become a plain change of picture, since they were made for the old order.
export function swapSteps(d, k, j) {
  [d.steps[k], d.steps[j]] = [d.steps[j], d.steps[k]];
  const clicks = d.clicks || (d.clicks = []);
  const lo = Math.min(k, j), hi = Math.max(k, j);
  for (const m of [lo, hi, hi + 1]) if (m >= 1 && m - 1 < clicks.length) clicks[m - 1] = [];
  d.sounds = (d.sounds || []).map((x) => ({ ...x, at: x.at === k ? j : x.at === j ? k : x.at }));
}

// ---------------------------------------------------------------- the card's buttons

let previewing = null;
function preview(src, vol = 1) {
  const again = previewing?.src === src;
  if (previewing) { previewing.audio.pause(); forgetSpeaker(previewing.audio); previewing = null; }
  if (again) return;
  const audio = useSpeaker(new Audio(src), vol);
  previewing = { src, audio };
  audio.onended = () => { forgetSpeaker(audio); if (previewing?.audio === audio) previewing = null; };
  audio.play().catch(() => toast('この音声は再生できませんでした', 'error'));
}
export function stopPreview() {
  if (previewing) { previewing.audio.pause(); forgetSpeaker(previewing.audio); previewing = null; }
}

const readDataUrl = (file) => new Promise((ok, fail) => {
  const fr = new FileReader();
  fr.onload = () => ok(fr.result);
  fr.onerror = () => fail(new Error('ファイルを読み込めませんでした'));
  fr.readAsDataURL(file);
});

// ctx: { save, redraw, setOpen(open), pdfPage(file) → picture, reconvert() }
export function bindTune(card, s, ctx) {
  const tune = $('.tune', card);
  if (!tune) return;
  const d = s.deck;
  tune.addEventListener('toggle', () => { ctx.setOpen(tune.open); if (!tune.open) stopPreview(); });
  const changed = () => { stopPreview(); ctx.save(); ctx.redraw(); };

  $$('.tune-step', tune).forEach((fig) => {
    const k = +fig.dataset.k;
    $$('[data-smove]', fig).forEach((b) => (b.onclick = () => { swapSteps(d, k, k + +b.dataset.smove); changed(); }));
    $('[data-sdel]', fig).onclick = () => { if (d.steps.length > 1) { removeStep(d, k); changed(); } };
    $('[data-sswap]', fig).onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const pdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
        const src = pdf ? await ctx.pdfPage(f) : await readImage(f, WIDTH);
        if (!src) return;
        d.steps[k] = src;
        changed();
        toast(`${stepName(k)}を入れ替えました`, 'success');
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  $$('.tune-snd[data-j]', tune).forEach((row) => {
    const x = d.sounds[+row.dataset.j];
    $('[data-sat]', row).onchange = (e) => { x.at = +e.target.value; ctx.save(); };
    $('[data-sstart]', row).onchange = (e) => { x.start = Math.round(Math.max(0, Math.min(60, +e.target.value || 0)) * 1000); ctx.save(); };
    const vol = $('[data-svol]', row);
    if (vol) vol.oninput = () => { x.vol = +vol.value / 100; ctx.save(); };
    const loop = $('[data-sloop]', row);
    if (loop) loop.onchange = () => { x.loop = loop.checked; ctx.save(); };
    const slides = $('[data-sslides]', row);
    if (slides) slides.onchange = () => { x.slides = Math.max(1, Math.round(+slides.value || 1)); ctx.save(); };
    const play = $('[data-splay]', row);
    if (play) play.onclick = () => preview(x.src, x.vol ?? 1);
    $('[data-sremove]', row).onclick = () => { d.sounds = d.sounds.filter((y) => y !== x); changed(); };
  });
  const tr = $('.tune-snd[data-trans]', tune);
  if (tr) {
    const play = $('[data-splay]', tr);
    if (play) play.onclick = () => preview(d.transitionSound.src);
    $('[data-sremove]', tr).onclick = () => { d.transitionSound = null; changed(); };
  }

  $('[data-sadd]', tune).onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > MAX_SOUND_MB * 1e6) { toast(`音声ファイルが大きすぎます（${MAX_SOUND_MB}MB まで）。短くするか MP3 にしてください`, 'error'); return; }
    if (f.type && !new Audio().canPlayType(f.type)) { toast('この形式の音声はブラウザで再生できません。MP3・M4A・WAV にしてください', 'error'); return; }
    try {
      const src = await readDataUrl(f);
      d.sounds = [...(d.sounds || []), { at: 0, start: 0, kind: 'sfx', src, name: f.name, vol: 1 }];
      changed();
      toast('音を足しました。「鳴らす」でいつ鳴らすかを選んでください', 'success');
    } catch (err) { toast(err.message, 'error'); }
  };
  $('[data-reconv]', tune).onclick = () => ctx.reconvert();
}
