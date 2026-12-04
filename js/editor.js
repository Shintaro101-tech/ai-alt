// Lesson editor: the ALT, the lesson plan the ALT follows, and the slides on the display.
// Slides come in as a PowerPoint file (its click animations and sounds are kept: js/office.js
// converts it in this browser), a PDF (Keynote or Google Slides saved as PDF) or pictures.
// All become pictures in the browser, and the slides' text is kept for the ALT.
// Changes are saved automatically.

import { ALTS, avatarHTML, altKey } from './avatars.js';
import { LEVELS, LEVEL_KEYS, levelKey } from './levels.js';
import { getLesson, saveLesson, blankSlide } from './store.js';
import { $, $$, esc, toast, richText, readImage, confirmDialog, openDialog, onDialogClose, uid } from './util.js';
import { convertPptx, cancelEngine, engineSaved, outlinePptx, ENGINE_MB } from './office.js';
import { tuneHTML, bindTune, stopPreview } from './tune.js';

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
  const tuneOpen = new WeakSet(); // slides whose "adjust" section is open (kept across redraws)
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
      ${tuneHTML(s, tuneOpen.has(s))}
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
        <button class="btn ${empty() ? 'btn-primary' : 'btn-ghost'}" id="ppt">📥 ${empty() ? 'スライドを入れる' : 'スライドを入れ直す・追加する'}（PowerPoint・PDF・画像）</button>
        <p class="mini muted"><b>PowerPoint（.pptx）はそのまま</b>選べます。アニメーションはクリックごとの画面に分けて、効果音と一緒に再現します（このパソコンの中だけで変換し、外には送りません）。Keynote・Google スライドは、PowerPoint か PDF で書き出してから選んでください。画像（PNG・JPG）を何枚かまとめて選ぶこともできます。この画面にドラッグしても入ります。</p>
        <p class="mini muted">スライドの文字は ALT も読み取ります。各スライドの「ALTへのメモ」に、その場面で ALT にしてほしいことを書いておくと、授業がスムーズになります。</p>
        <input type="file" id="pptFile" accept=".pdf,application/pdf,image/*,.pptx" multiple hidden>
        ${lesson.slides.some((x) => x.deck) ? `<p class="mini muted">変換された画面が気になるときは、各スライドの「🛠 クリック画面と音を調整」で直せます。文字の位置などは PowerPoint で直してから <button type="button" class="linkish" id="fix">🔄 直した PowerPoint から一部のスライドだけ入れ直す</button> と、ほかのスライドはそのままで入れ替えられます。</p>` : ''}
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
    $('#fix', el)?.addEventListener('click', () => reconvert());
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
      if (s.deck) {
        bindTune(card, s, {
          save, redraw: draw, pdfPage, reconvert: () => reconvert(i),
          setOpen: (open) => (open ? tuneOpen.add(s) : tuneOpen.delete(s)),
        });
      }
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
        ? '古い形式の PowerPoint（.ppt）と Keynote は、PowerPoint（.pptx）か PDF で書き出してから選んでください'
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

  // A .pptx: converted in this browser (js/office.js), keeping the click animations and
  // sounds. On a Mac where the teacher has installed the PowerPoint helper
  // (tools/変換係をインストール.command) and used it before, PowerPoint itself draws the slides.
  async function importPowerPoint(file) {
    let raw = null;
    if (helperWanted()) {
      const progress = progressDialog(file.name, 'このMacの PowerPoint が開いて、クリックごとの画面を作ります（自動で閉じます）。1〜2分かかることがあります。');
      try {
        raw = await convertWithHelper(file);
      } catch (err) {
        toast(`${err.message}（このブラウザの中で変換します）`, 'info');
      } finally {
        progress.done();
      }
    }
    if (!raw) {
      const ctl = new AbortController();
      const screen = convertScreen(file.name, () => ctl.abort());
      try {
        raw = await convertPptx(file, screen.update, ctl.signal);
      } catch (err) {
        if (err.name !== 'AbortError') {
          console.error(err);
          toast(`PowerPoint を読み込めませんでした：${err.message}`, 'error');
        }
        return;
      } finally {
        screen.done();
      }
      if (raw.skippedSounds?.length) toast(`再生できない形式の音声は省きました（${raw.skippedSounds.join('、')}）`, 'info');
    }
    const slides = raw.slides.map((x) => ({
      id: uid(),
      title: x.title || `Slide ${x.number}`,
      body: '',
      image: '',
      note: x.notes || '',
      deck: toDeck(x, raw.aspect),
    }));
    await addSlides(raw.name || file.name, slides);
  }

  // Slides the teacher fixed in PowerPoint: only those are converted again and put in place
  // of the old ones (titles and ALT notes stay). pre = the slide whose button was pressed.
  async function reconvert(pre = null) {
    const file = await pickFile('.pptx');
    if (!file) return;
    if (!/\.pptx$/i.test(file.name)) { toast('PowerPoint（.pptx）を選んでください', 'error'); return; }
    let outline;
    try {
      outline = await outlinePptx(file);
    } catch (err) {
      toast(`PowerPoint を読み込めませんでした：${err.message}`, 'error');
      return;
    }
    const pairs = await chooseFixed(file.name, outline, pre);
    if (!pairs?.length) return;
    const ctl = new AbortController();
    const screen = convertScreen(file.name, () => ctl.abort());
    let raw;
    try {
      raw = await convertPptx(file, screen.update, ctl.signal, new Set(pairs.map((p) => p.number)));
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error(err);
        toast(`PowerPoint を読み込めませんでした：${err.message}`, 'error');
      }
      return;
    } finally {
      screen.done();
    }
    if (raw.skippedSounds?.length) toast(`再生できない形式の音声は省きました（${raw.skippedSounds.join('、')}）`, 'info');
    let n = 0;
    for (const p of pairs) {
      const x = raw.slides.find((y) => y.number === p.number);
      const s = lesson.slides[p.target];
      if (!x || !s) continue;
      s.deck = toDeck(x, raw.aspect);
      s.image = '';
      if (!s.note && x.notes) s.note = x.notes;
      if (!s.title) s.title = x.title || `Slide ${x.number}`;
      n++;
    }
    save();
    draw();
    toast(`${n}枚のスライドを入れ直しました`, 'success');
  }

  // Which PowerPoint slides were fixed, and which lesson slide each one replaces.
  function chooseFixed(name, outline, pre) {
    const norm = (t) => (t || '').replace(/\s+/g, '');
    // Same text → that slide; otherwise the same place (hidden PowerPoint slides aren't counted).
    const guess = (o, r) => {
      const same = lesson.slides.findIndex((s) => s.deck && norm(s.deck.text) && norm(s.deck.text) === norm(o.text));
      return same >= 0 ? same : Math.min(r, lesson.slides.length - 1);
    };
    const targets = outline.map(guess);
    let checked = pre == null ? -1 : targets.indexOf(pre);
    if (pre != null && checked < 0 && outline[pre]) { checked = pre; targets[pre] = pre; }
    const label = (s, i) => `スライド ${i + 1}：${(s.title || firstLine(s.deck?.text || s.body || '') || '').slice(0, 30)}`;
    return new Promise((resolve) => {
      let result = null;
      const dlg = openDialog(`
        <form class="form fix-pick">
          <h2>🔄 直したスライドを入れ直す</h2>
          <p class="mini muted"><b>${esc(name)}</b> の中で、PowerPoint で直したスライドにチェックを入れてください。右は、入れ替える AI-ALT のスライドです（見出しと ALT へのメモはそのまま残ります）。</p>
          <div class="fix-list">
            ${outline.map((o, r) => `
              <div class="fix-row">
                <label><input type="checkbox" name="n" value="${r}" ${r === checked ? 'checked' : ''}>
                  <span><b>${o.number}枚目</b> ${esc((o.title || firstLine(o.text) || '').slice(0, 40))}</span></label>
                <span class="fix-arrow">→</span>
                <select data-r="${r}" aria-label="入れ替える AI-ALT のスライド">
                  ${lesson.slides.map((s, i) => `<option value="${i}" ${i === targets[r] ? 'selected' : ''}>${esc(label(s, i))}</option>`).join('')}
                </select>
              </div>`).join('')}
          </div>
          <div class="actions">
            <button type="button" class="btn btn-ghost" data-close>キャンセル</button>
            <button class="btn btn-primary">選んだスライドを入れ直す</button>
          </div>
        </form>`, {
        onSubmit: (fd, form) => {
          const rows = fd.getAll('n').map(Number);
          if (!rows.length) { toast('入れ直すスライドにチェックを入れてください'); return false; }
          result = rows.map((r) => ({ number: outline[r].number, target: +$(`select[data-r="${r}"]`, form).value }));
          return true;
        },
      });
      $('.fix-row input:checked', dlg)?.closest('.fix-row').scrollIntoView({ block: 'center' });
      onDialogClose(dlg, () => resolve(result));
    });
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
  return () => { clearTimeout(timer); drop.abort(); stopPreview(); el.classList.remove('drop-on'); };
}

const toDeck = (x, aspect) => ({
  steps: x.steps, clicks: x.clicks || [], transition: Boolean(x.transition), text: x.text || '',
  aspect: aspect || 16 / 9, sounds: x.sounds || [], transitionSound: x.transitionSound || null,
});

// Lets the teacher choose one file (from a button press).
function pickFile(accept) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = () => resolve(input.files[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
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

async function loadPdfjs() {
  let pdfjs;
  try {
    pdfjs = await import(PDFJS);
  } catch {
    throw new Error('PDF を読む部品をダウンロードできませんでした。インターネットにつながっているか確認してください。');
  }
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  return pdfjs;
}

// One PDF page → { src: JPEG data URL, aspect, text }.
async function renderPdfPage(page) {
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
  page.cleanup();
  return { src: c.toDataURL('image/jpeg', 0.85), aspect: one.width / one.height, text };
}

async function pdfToSlides(file, set) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const slides = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      set(n, doc.numPages);
      const { src, aspect, text } = await renderPdfPage(await doc.getPage(n));
      slides.push(deckSlide(src, aspect, text, firstLine(text) || `Slide ${n}`));
    }
  } finally {
    doc.destroy();
  }
  return slides;
}

// One page of a PDF as a picture (asks which page when there are several). null = cancelled.
async function pdfPage(file) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  try {
    let n = 1;
    if (doc.numPages > 1) {
      n = await new Promise((resolve) => {
        let pick = null;
        const dlg = openDialog(`
          <form class="form">
            <h2>📄 何ページ目を使いますか？</h2>
            <p class="mini muted">${esc(file.name)}（全 ${doc.numPages} ページ）</p>
            <label>ページ <input type="number" name="page" min="1" max="${doc.numPages}" value="1" required></label>
            <div class="actions">
              <button type="button" class="btn btn-ghost" data-close>キャンセル</button>
              <button class="btn btn-primary">このページにする</button>
            </div>
          </form>`, { onSubmit: (fd) => { pick = Math.max(1, Math.min(doc.numPages, Math.round(+fd.get('page') || 1))); } });
        onDialogClose(dlg, () => resolve(pick));
      });
      if (!n) return null;
    }
    return (await renderPdfPage(await doc.getPage(n))).src;
  } finally {
    doc.destroy();
  }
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

// ------------------------------------------------------------------ PowerPoint converted in this browser

// The waiting screen: what's happening now, a moving picture of the slides being made,
// and about how long is left. Times are estimates that improve as the work goes on.
const SPEED_GUESS = 4e6;   // bytes/second for the first download, until it's measured
const START_GUESS = 6;     // seconds to start LibreOffice (with the test run)
const PAGE_GUESS = 0.5;    // seconds per picture, freezes and restarts included
const GUESS_WEIGHT = 25;   // the first pictures come fast, before any freeze: trust the guess until about this many are done

export function aboutTime(sec) {
  if (sec < 8) return 'まもなく完了';
  if (sec < 60) return `あと約${Math.max(10, Math.round(sec / 5) * 5)}秒`;
  const half = Math.round(sec / 30) / 2;
  return `あと約${Math.floor(half)}分${half % 1 ? '半' : ''}`;
}

function convertScreen(name, onCancel) {
  const dlg = openDialog(`
    <form class="form converting pptx-convert">
      <h2>📥 PowerPoint を変換しています</h2>
      <p class="conv-file"><b>${esc(name)}</b></p>
      <div class="conv-anim" aria-hidden="true">
        <div class="conv-card c1"></div><div class="conv-card c2"></div>
        <div class="conv-card c3"><img alt=""><span class="conv-spark">✨</span></div>
      </div>
      <p class="conv-eta" aria-live="polite">準備しています…</p>
      <div class="progress determinate"><span></span></div>
      <ol class="conv-steps">
        <li data-step="download"><span class="ic"></span><span class="tx">変換の部品を準備</span> <small class="sub"></small></li>
        <li data-step="read"><span class="ic"></span><span class="tx">スライドとアニメーションを読み取り</span> <small class="sub"></small></li>
        <li data-step="convert"><span class="ic"></span><span class="tx">クリックごとの画面を作成</span> <small class="sub"></small></li>
      </ol>
      <p class="mini muted">変換はこのパソコンの中だけで行い、スライドは外に送られません。終わるまで、このタブを開いたままにしてください。</p>
      <div class="actions"><button type="button" class="btn btn-ghost" data-cancel>中止する</button></div>
    </form>`);
  const noEsc = (e) => e.preventDefault();
  dlg.addEventListener('cancel', noEsc);
  const step = (k) => $(`[data-step="${k}"]`, dlg);
  const mark = (k, state, sub) => {
    const li = step(k);
    if (!li) return;
    li.className = state;
    if (sub != null) $('.sub', li).textContent = sub;
  };
  const st = {
    t0: performance.now(), cached: null, loaded: 0, total: ENGINE_MB * 1e6, dlStart: performance.now(),
    startAt: 0, started: false, pages: 0, done: 0, perPage: PAGE_GUESS, restarts: 0,
  };
  engineSaved().then((saved) => {
    if (st.cached === null) st.cached = saved;
    if (!saved && st.loaded === 0) mark('download', 'now', `はじめての時だけ 約${ENGINE_MB}MB をダウンロードします（次からは数秒）`);
  });
  mark('download', 'now', '');

  // Seconds left, from what has been measured so far.
  const estimate = () => {
    const now = performance.now();
    let left = 0;
    if (!st.cached && st.loaded < st.total) {
      const secs = (now - st.dlStart) / 1000;
      const speed = st.loaded > 2e6 && secs > 1 ? st.loaded / secs : SPEED_GUESS;
      left += (st.total - st.loaded) / speed;
    }
    if (!st.started) left += st.startAt ? Math.max(1, START_GUESS - (now - st.startAt) / 1000) : START_GUESS;
    const pages = st.pages || 30; // until the deck is read
    left += Math.max(0, pages - st.done) * st.perPage;
    return left;
  };
  // Overall share done, for the bar: download, start, then the pictures.
  const share = () => {
    const dl = st.cached ? 0 : 0.35, start = 0.1, conv = 1 - dl - start;
    let x = 0;
    x += dl * (st.cached ? 1 : Math.min(1, st.loaded / st.total));
    x += start * (st.started ? 1 : st.startAt ? Math.min(0.9, (performance.now() - st.startAt) / 1000 / START_GUESS) : 0);
    x += conv * (st.pages ? st.done / st.pages : 0);
    return Math.min(0.99, x);
  };
  let shown = null;
  const tick = () => {
    const sec = estimate();
    // Count down smoothly; jump only when the new estimate is clearly different.
    if (shown === null || Math.abs(sec - shown) > Math.max(5, shown * 0.25)) shown = sec;
    else shown = Math.max(0, shown - 0.5);
    $('.conv-eta', dlg).textContent = aboutTime(shown);
    $('.progress span', dlg).style.width = `${Math.round(share() * 100)}%`;
  };
  const timer = setInterval(tick, 500);
  $('[data-cancel]', dlg).onclick = () => { onCancel(); cancelEngine(); };

  return {
    update(p) {
      if (p.phase === 'download') {
        if (p.fromCache) { st.cached = true; mark('download', 'now', 'ブラウザに保存済みの部品を使います'); }
        else {
          st.cached = false;
          st.loaded = p.loaded;
          st.total = p.total;
          mark('download', 'now', `ダウンロード中 ${Math.round(p.loaded / 1e6)} / ${Math.round(p.total / 1e6)} MB（はじめての時だけ）`);
        }
      } else if (p.phase === 'start') {
        st.startAt = performance.now();
        if (p.fromCache) st.cached = true;
        st.loaded = st.total;
        mark('download', 'now', '変換の部品を起動中…');
      } else if (p.phase === 'read') {
        mark('read', 'now', '');
      } else if (p.phase === 'plan') {
        st.pages = p.pages;
        mark('read', 'ok', `${p.slides}枚 → クリックごとの画面 ${p.pages}枚`);
        if (!st.started) mark('convert', '', '変換の部品の準備が終わると始まります');
      } else if (p.phase === 'restart') {
        // LibreOffice froze and is starting again; this happens now and then and costs a few seconds.
        st.restarts++;
      } else if (p.phase === 'convert') {
        if (!st.started) { st.started = true; mark('download', 'ok', st.cached ? '保存済み' : '準備完了（次からは数秒で始まります）'); }
        st.done = p.done;
        st.perPage = (p.perPage * p.done + PAGE_GUESS * GUESS_WEIGHT) / (p.done + GUESS_WEIGHT);
        mark('convert', 'now', `${p.done} / ${p.pages} 枚（スライド ${p.slide} / ${p.slides}）`);
        const img = $('.conv-card.c3 img', dlg);
        img.src = p.preview;
        const card = $('.conv-card.c3', dlg);
        card.classList.remove('pop');
        void card.offsetWidth;
        card.classList.add('pop');
      }
      tick();
    },
    done() {
      clearInterval(timer);
      dlg.removeEventListener('cancel', noEsc);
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
