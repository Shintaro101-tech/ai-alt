// Lesson editor: the ALT, the lesson plan the ALT follows, and the slides on the display.
// Slides come in as a PDF (PowerPoint, Keynote or Google Slides saved as PDF) or as pictures;
// both are turned into pictures in the browser, and the PDF's text is kept for the ALT.
// Changes are saved automatically.

import { ALTS, avatarHTML, altKey } from './avatars.js';
import { LEVELS, LEVEL_KEYS, levelKey } from './levels.js';
import { getLesson, saveLesson, blankSlide } from './store.js';
import { $, $$, esc, toast, richText, readImage, confirmDialog, openDialog, onDialogClose, uid } from './util.js';

export async function renderEditor(el, id) {
  const lesson = await getLesson(id);
  if (!lesson) { location.hash = '#/'; return; }
  el.className = 'page';

  let timer = 0;
  const save = () => {
    clearTimeout(timer);
    $('#saved', el).textContent = '保存中…';
    timer = setTimeout(async () => {
      try {
        await saveLesson(lesson);
        $('#saved', el).textContent = '✓ 保存しました';
      } catch (err) {
        $('#saved', el).textContent = '保存できませんでした';
        toast(`保存できませんでした: ${err.message}`, 'error');
      }
    }, 700);
  };

  const pics = () => (Array.isArray(lesson.pictures) ? lesson.pictures : []);
  // A new lesson starts with one empty slide; it is not shown until slides are put in.
  const empty = () => lesson.slides.every((s) => !s.deck && !s.title && !s.body && !s.image);

  const tools = (i) => `
    <div class="row">
      <button class="btn btn-ghost btn-sm" data-move="-1" ${i === 0 ? 'disabled' : ''} title="上へ">↑</button>
      <button class="btn btn-ghost btn-sm" data-move="1" ${i === lesson.slides.length - 1 ? 'disabled' : ''} title="下へ">↓</button>
      <button class="btn btn-ghost btn-sm" data-remove title="削除">🗑</button>
    </div>`;

  const deckHTML = (s, i) => `
    <article class="slide-edit deck" data-i="${i}">
      <div class="slide-edit-head">
        <b>スライド ${i + 1} ${s.deck.steps.length > 1 ? `<span class="tag">クリック ${s.deck.steps.length - 1} 回</span>` : ''}${soundTag(s)}</b>
        ${tools(i)}
      </div>
      <div class="slide-edit-grid">
        <div class="fields">
          <label>見出し（一覧・ALT用）<input data-f="title" value="${esc(s.title)}"></label>
          <label>ALTへのメモ <small class="muted">この場面で ALT にしてほしいこと・答えなど。学生には見えません</small>
            <textarea data-f="note" rows="3">${esc(s.note)}</textarea></label>
          ${s.deck.text ? `<details class="mini muted"><summary>ALTが読み取ったスライドの文字</summary><pre>${esc(s.deck.text)}</pre></details>` : ''}
        </div>
        <div class="mini-screen deck-thumb"><img src="${s.deck.steps[s.deck.steps.length - 1]}" alt=""></div>
      </div>
    </article>`;

  const slideHTML = (s, i) => s.deck ? deckHTML(s, i) : `
    <article class="slide-edit" data-i="${i}">
      <div class="slide-edit-head">
        <b>スライド ${i + 1}</b>
        ${tools(i)}
      </div>
      <div class="slide-edit-grid">
        <div class="fields">
          <label>見出し<input data-f="title" value="${esc(s.title)}" placeholder="例：Second Conditional"></label>
          <label>本文 <small class="muted">1行ずつ表示。「- 」で箇条書き、**語句** で強調（黄色マーカー）</small>
            <textarea data-f="body" rows="6" placeholder="If I **had** a bigger kitchen, I **would invite** my friends.">${esc(s.body)}</textarea></label>
          <div class="img-field">
            <span>画像・図</span>
            ${s.image ? `<img src="${esc(s.image)}" alt="">` : ''}
            <label class="btn btn-ghost btn-sm">🖼 ${s.image ? '画像を変更' : '画像を追加'}<input type="file" accept="image/*" data-img hidden></label>
            ${s.image ? '<button class="btn btn-ghost btn-sm" data-noimg>画像を外す</button>' : ''}
          </div>
          <label>ALTへのメモ <small class="muted">学生には見えません（この場面でALTにしてほしいこと・答えなど）</small>
            <textarea data-f="note" rows="2">${esc(s.note)}</textarea></label>
        </div>
        <div class="mini-screen">${slideView(s)}</div>
      </div>
    </article>`;

  const draw = () => {
    el.innerHTML = `
      <header class="top">
        <a class="btn btn-ghost" href="#/">← レッスン一覧</a>
        <div class="row"><span class="mini muted" id="saved"></span>
          <a class="btn btn-primary" href="#/class/${encodeURIComponent(lesson.id)}">▶ 授業を始める</a></div>
      </header>
      <section class="card">
        <label>レッスン名<input id="title" value="${esc(lesson.title)}"></label>
        <div class="field-label">担当ALT</div>
        <div class="alt-pick-row">
          ${Object.entries(ALTS).map(([k, a]) => `
            <button type="button" class="alt-opt ${altKey(lesson.alt) === k ? 'on' : ''}" data-alt="${k}">
              ${avatarHTML(k, { framing: 'face' })}<span>${a.name} ${a.flag}</span></button>`).join('')}
        </div>
        <div class="field-label">学生の英語レベル（CEFR） <small class="muted">ALTが話すスピード・単語・文の長さを合わせます。授業画面でも変えられます</small></div>
        <div class="level-row" id="cefr">${levelButtons(lesson.cefr)}</div>
        <label>学生について（任意） <small class="muted">学年・人数・興味など</small>
          <input id="level" value="${esc(lesson.level)}" placeholder="例：大学1〜2年生、英語が苦手な学生が多い"></label>
        <label>ALTへの指示（授業の流れ・役割・台本） <small class="muted">ALTはこの内容に沿って動きます。英語で書くとより正確です</small>
          <textarea id="plan" rows="12" placeholder="例：When the teacher asks 'Where do you live?', answer with this script: ...">${esc(lesson.plan)}</textarea></label>
      </section>
      <div class="section-head">
        <h2>授業のスライド</h2>
      </div>
      <div class="import-box">
        <button class="btn ${empty() ? 'btn-primary' : 'btn-ghost'}" id="ppt">📥 ${empty() ? 'スライドを入れる' : 'スライドを入れ直す・追加する'}（PDF・画像）</button>
        <p class="mini muted">PowerPoint・Keynote・Google スライドは、<b>PDF で書き出して</b>から選んでください（PowerPoint：ファイル → エクスポート → PDF）。画像（PNG・JPG）を何枚かまとめて選ぶこともできます。この画面にドラッグしても入ります。</p>
        <p class="mini muted">スライドの文字は ALT も読み取ります。各スライドの「ALTへのメモ」に、その場面で ALT にしてほしいことを書いておくと、授業がスムーズになります。</p>
        <input type="file" id="pptFile" accept=".pdf,application/pdf,image/*,.pptx" multiple hidden>
      </div>
      <div id="slides">${empty() ? '' : lesson.slides.map(slideHTML).join('')}</div>
      <div class="section-head">
        <h2>ALT が見せる画像 <small class="muted">（任意）</small></h2>
      </div>
      <p class="mini muted">写真やイラストに名前を付けて登録すると、ALT が話の流れに合わせてボードに出します（授業画面の「🖼 画像を出す」から先生が出すこともできます）。名前は ALT が呼ぶときに使うので、英語で短く付けるのがおすすめです。</p>
      <div class="pics" id="pics">
        ${pics().map((p, i) => `
          <div class="pic-edit" data-p="${i}">
            <img src="${esc(p.src)}" alt="">
            <input data-pf="name" value="${esc(p.name)}" placeholder="名前（例：Onna Village）" aria-label="画像の名前">
            <input data-pf="note" value="${esc(p.note)}" placeholder="ALTへの説明（任意）" aria-label="ALTへの説明">
            <button type="button" class="btn btn-ghost btn-sm" data-pdel>🗑 削除</button>
          </div>`).join('')}
        <label class="pic-add">🖼 画像を追加<small class="mini">（複数選べます）</small><input type="file" accept="image/*" multiple id="picFile" hidden></label>
      </div>`;

    $('#title', el).oninput = (e) => { lesson.title = e.target.value; save(); };
    $('#level', el).oninput = (e) => { lesson.level = e.target.value; save(); };
    $('#cefr', el).onclick = (e) => {
      const b = e.target.closest('[data-cefr]');
      if (!b) return;
      lesson.cefr = b.dataset.cefr;
      $('#cefr', el).innerHTML = levelButtons(lesson.cefr);
      save();
    };
    $('#plan', el).oninput = (e) => { lesson.plan = e.target.value; save(); };
    $$('[data-alt]', el).forEach((b) => (b.onclick = () => {
      lesson.alt = b.dataset.alt;
      $$('[data-alt]', el).forEach((x) => x.classList.toggle('on', x === b));
      save();
    }));
    $('#picFile', el).onchange = async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      lesson.pictures = pics();
      for (const f of files) {
        try {
          const name = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
          lesson.pictures.push({ id: uid(), name, note: '', src: await readImage(f, 1400) });
        } catch (err) { toast(`${f.name}: ${err.message}`, 'error'); }
      }
      save();
      draw();
    };
    $$('.pic-edit', el).forEach((card) => {
      const p = pics()[+card.dataset.p];
      $$('[data-pf]', card).forEach((f) => (f.oninput = () => { p[f.dataset.pf] = f.value; save(); }));
      $('[data-pdel]', card).onclick = async () => {
        if (!(await confirmDialog(`画像「${p.name}」を削除しますか？`, '削除'))) return;
        lesson.pictures = pics().filter((x) => x !== p);
        save();
        draw();
      };
    });
    $('#ppt', el).onclick = () => $('#pptFile', el).click();
    $('#pptFile', el).onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; importSlides(files); };

    $$('.slide-edit', el).forEach((card) => {
      const i = +card.dataset.i;
      const s = lesson.slides[i];
      const preview = () => { if (!s.deck) $('.mini-screen', card).innerHTML = slideView(s); };
      $$('[data-f]', card).forEach((f) => (f.oninput = () => { s[f.dataset.f] = f.value; save(); preview(); }));
      $$('[data-move]', card).forEach((b) => (b.onclick = () => {
        const j = i + +b.dataset.move;
        [lesson.slides[i], lesson.slides[j]] = [lesson.slides[j], lesson.slides[i]];
        save();
        draw();
      }));
      $('[data-remove]', card).onclick = async () => {
        if (lesson.slides.length === 1) { toast('スライドは1枚以上必要です'); return; }
        if (!(await confirmDialog(`スライド ${i + 1} を削除しますか？`, '削除'))) return;
        lesson.slides.splice(i, 1);
        save();
        draw();
      };
      $('[data-img]', card)?.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          s.image = await readImage(f);
          save();
          draw();
        } catch (err) { toast(err.message, 'error'); }
      });
      $('[data-noimg]', card)?.addEventListener('click', () => { s.image = ''; save(); draw(); });
    });
  };

  // A PDF or pictures → slides (one picture per page).
  async function importSlides(files) {
    const pdf = files.find((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    const images = files.filter((f) => f.type.startsWith('image/'))
      .sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
    const pptx = files.find((f) => /\.pptx$/i.test(f.name));
    if (pptx && !pdf) { importPowerPoint(pptx); return; }
    if (!pdf && !images.length) {
      toast(/\.(ppt|key)$/i.test(files[0]?.name || '')
        ? 'PowerPoint・Keynote のファイルは、PDF で書き出してから選んでください'
        : 'PDF か画像（PNG・JPG）を選んでください', 'error');
      return;
    }
    const total = pdf ? 0 : images.length;
    const progress = progressDialog(pdf ? pdf.name : `画像 ${total}枚`);
    let slides;
    try {
      slides = pdf ? await pdfToSlides(pdf, progress.set) : await imagesToSlides(images, progress.set);
    } catch (err) {
      console.error(err);
      toast(`スライドを読み込めませんでした：${err.message}`, 'error');
      return;
    } finally {
      progress.done();
    }
    if (slides.length) await addSlides(pdf ? pdf.name : `画像 ${slides.length}枚`, slides);
  }

  // A .pptx: only on a Mac with the PowerPoint helper (tools/変換係をインストール.command), which
  // keeps the click animations and sounds. Everyone else is asked for a PDF. The helper is only
  // looked for after the teacher says it is installed, because reaching this computer's own
  // address makes Chrome ask for permission.
  async function importPowerPoint(file) {
    if (!helperWanted()) {
      const yes = await new Promise((resolve) => {
        let ok = false;
        const dlg = openDialog(`
          <form class="form">
            <h2>📥 PowerPoint のファイルです</h2>
            <p>PowerPoint は、<b>PDF で書き出してから</b>選んでください（ファイル → エクスポート → PDF）。</p>
            <p class="mini muted">このMacに「変換係」（tools/変換係をインストール.command）を入れてある場合は、アニメーションと効果音つきでそのまま読み込めます。</p>
            <div class="actions">
              <button type="button" class="btn btn-ghost" data-yes>変換係を使う</button>
              <button class="btn btn-primary">OK</button>
            </div>
          </form>`);
        dlg.querySelector('[data-yes]').onclick = () => { ok = true; dlg.close(); };
        onDialogClose(dlg, () => resolve(ok));
      });
      if (!yes) return;
    }
    const progress = progressDialog(file.name, 'PowerPoint が開いて、クリックごとの画面を作ります（自動で閉じます）。1〜2分かかることがあります。');
    let raw;
    try {
      raw = await convertWithHelper(file);
    } catch (err) {
      toast(err.message, 'error');
      return;
    } finally {
      progress.done();
    }
    helperWanted(true);
    const slides = raw.slides.map((x) => ({
      id: uid(),
      title: x.title || `Slide ${x.number}`,
      body: '',
      image: '',
      note: x.notes || '',
      deck: { steps: x.steps, clicks: x.clicks || [], transition: Boolean(x.transition), text: x.text || '', aspect: raw.aspect || 16 / 9, sounds: x.sounds || [], transitionSound: x.transitionSound || null },
    }));
    await addSlides(raw.name || file.name, slides);
  }

  async function addSlides(name, slides) {
    let mode = 'replace';
    if (!empty()) {
      mode = await new Promise((resolve) => {
        let pick = null;
        const dlg = openDialog(`
          <form class="form">
            <h2>📥 ${esc(name)}（${slides.length}枚）</h2>
            <p>今あるスライドをどうしますか？</p>
            <div class="actions">
              <button type="button" class="btn btn-ghost" data-close>キャンセル</button>
              <button type="button" class="btn btn-ghost" data-pick="append">後ろに追加</button>
              <button type="button" class="btn btn-primary" data-pick="replace">置き換える</button>
            </div>
          </form>`);
        $$('[data-pick]', dlg).forEach((b) => (b.onclick = () => { pick = b.dataset.pick; dlg.close(); }));
        onDialogClose(dlg, () => resolve(pick));
      });
      if (!mode) return;
    }
    lesson.slides = mode === 'append' ? [...lesson.slides, ...slides] : slides;
    save();
    draw();
    toast(`${slides.length}枚のスライドを読み込みました`, 'success');
  }

  // Drop a PDF or pictures anywhere on the editor.
  const drop = new AbortController();
  const on = { signal: drop.signal };
  const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  el.addEventListener('dragover', (e) => {
    if (!isFileDrag(e) || e.target.closest('.slide-edit')) return;
    e.preventDefault();
    el.classList.add('drop-on');
  }, on);
  el.addEventListener('dragleave', (e) => { if (e.target === el || !el.contains(e.relatedTarget)) el.classList.remove('drop-on'); }, on);
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop-on');
    if (!isFileDrag(e) || e.target.closest('.slide-edit')) return;
    e.preventDefault();
    importSlides([...e.dataTransfer.files]);
  }, on);

  draw();
  return () => { clearTimeout(timer); drop.abort(); el.classList.remove('drop-on'); };
}

// ------------------------------------------------------------------ PDF and pictures → slides

// PDF.js (Mozilla), loaded only when a PDF is chosen.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const WIDTH = 1600; // pixels across: sharp on a classroom projector, small enough to store

const deckSlide = (src, aspect, text, title) => ({
  id: uid(), title, body: '', image: '', note: '',
  deck: { steps: [src], clicks: [], transition: false, text, aspect, sounds: [], transitionSound: null },
});
const firstLine = (text) => (text.split('\n').map((l) => l.trim()).find(Boolean) || '').slice(0, 60);

async function pdfToSlides(file, set) {
  let pdfjs;
  try {
    pdfjs = await import(PDFJS);
  } catch {
    throw new Error('PDF を読む部品をダウンロードできませんでした。インターネットにつながっているか確認してください。');
  }
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const slides = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      set(n, doc.numPages);
      const page = await doc.getPage(n);
      const one = page.getViewport({ scale: 1 });
      const scale = Math.min(WIDTH / one.width, WIDTH / one.height * 1.4);
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      const text = (await page.getTextContent()).items
        .map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('')
        .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      slides.push(deckSlide(c.toDataURL('image/jpeg', 0.85), one.width / one.height, text, firstLine(text) || `Slide ${n}`));
      page.cleanup();
    }
  } finally {
    doc.destroy();
  }
  return slides;
}

async function imagesToSlides(files, set) {
  const slides = [];
  for (const [i, f] of files.entries()) {
    set(i + 1, files.length);
    const src = await readImage(f, WIDTH);
    const img = new Image();
    img.src = src;
    await img.decode();
    const name = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    slides.push(deckSlide(src, img.naturalWidth / img.naturalHeight, '', name || `Slide ${i + 1}`));
  }
  return slides;
}

function progressDialog(name, note = '') {
  const dlg = openDialog(`
    <form class="form converting">
      <h2>📥 スライドを読み込んでいます…</h2>
      <p><b>${esc(name)}</b></p>
      <div class="progress"><span></span></div>
      ${note ? `<p class="mini muted">${esc(note)}</p>` : ''}
      <p class="mini muted" id="pageNo"></p>
    </form>`);
  const noCancel = (e) => e.preventDefault();
  dlg.addEventListener('cancel', noCancel);
  return {
    set(n, total) {
      const t = $('#pageNo', dlg);
      if (t) t.textContent = `${n} / ${total} 枚目`;
    },
    done() {
      dlg.removeEventListener('cancel', noCancel);
      dlg.close();
    },
  };
}

// ------------------------------------------------------------------ PowerPoint via the helper on this Mac

const HELPER = 'http://127.0.0.1:8766';
const KEY_HELPER = 'aialt:helper';
function helperWanted(set) {
  try {
    if (set) localStorage.setItem(KEY_HELPER, '1');
    return localStorage.getItem(KEY_HELPER) === '1';
  } catch { return false; }
}

async function convertWithHelper(file) {
  try {
    const ping = await fetch(`${HELPER}/ping`, { signal: AbortSignal.timeout(4000) });
    if ((await ping.json()).ok !== true) throw new Error();
  } catch {
    throw new Error('変換係が見つかりませんでした。このMacで tools/変換係をインストール.command を実行してから、Chrome でもう一度選んでください（PDF で書き出して入れることもできます）。');
  }
  const res = await fetch(`${HELPER}/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
    body: file,
  }).catch(() => null);
  const j = await res?.json().catch(() => ({})) || {};
  if (!res?.ok || !j.ok) throw new Error(j.error || '変換できませんでした。もう一度試すか、PDF で書き出して入れてください。');
  return j.deck;
}

// One made-here slide as it appears on the display (also used by the classroom).
export function slideView(s) {
  if (s.deck) return `<div class="slide image-only"><figure><img src="${s.deck.steps[s.deck.steps.length - 1]}" alt=""></figure></div>`;
  const hasText = Boolean((s.title || '').trim() || (s.body || '').trim());
  const cls = s.image ? (hasText ? 'has-image' : 'image-only') : '';
  return `
    <div class="slide ${cls}">
      ${hasText ? `<div class="slide-text">
        ${s.title ? `<h2>${esc(s.title)}</h2>` : ''}
        <div class="slide-body">${richText(s.body)}</div>
      </div>` : ''}
      ${s.image ? `<figure><img src="${esc(s.image)}" alt=""></figure>` : ''}
      ${!hasText && !s.image ? '<div class="slide-blank"></div>' : ''}
    </div>`;
}

export function levelButtons(cur) {
  const on = levelKey(cur);
  return LEVEL_KEYS.map((k) => `<button type="button" class="lv ${k === on ? 'on' : ''}" data-cefr="${k}" title="${LEVELS[k].ja}"><b>${k}</b><small>${LEVELS[k].ja}</small></button>`).join('');
}

function soundTag(s) {
  const n = (s.deck.sounds || []).filter((x) => x.kind === 'sfx').length + (s.deck.transitionSound?.src ? 1 : 0);
  const music = (s.deck.sounds || []).filter((x) => x.kind === 'track' && x.cmd === 'playFrom');
  const parts = [];
  if (n) parts.push(`効果音 ${n}`);
  if (music.length) parts.push(`音楽 ${music.length}${music.some((m) => m.slides > 1) ? '（次のスライドへ続く）' : ''}`);
  return parts.length ? `<span class="tag snd">♪ ${parts.join('・')}</span>` : '';
}
