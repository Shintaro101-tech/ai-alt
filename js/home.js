// Lesson list.

import { ALTS, avatarHTML, altKey } from './avatars.js';
import { levelKey } from './levels.js';
import { listLessons, saveLesson, deleteLesson, blankLesson, normalizeLesson, addExample, getLesson, clearAllData } from './store.js';
import { openKeyDialog, getApiKey } from './api.js';
import { $, $$, esc, toast, confirmDialog } from './util.js';

export async function renderHome(el) {
  el.className = 'page';
  const draw = async () => {
    const lessons = await listLessons();
    el.innerHTML = `
      <header class="top">
        <div class="brand"><span class="logo">AI</span><div><b>AI-ALT</b><small>Your AI Assistant Language Teachers</small></div></div>
        <div class="top-actions">
          <span class="chrome-pill" title="Safari では ALT の声がうまく聞こえないことがあります">💡 推奨ブラウザ：<b>Google Chrome</b></span>
          <button class="btn ${getApiKey() ? 'btn-ghost' : 'btn-primary'}" id="key">🔑 API キー${getApiKey() ? '（設定済み）' : 'を設定'}</button>
        </div>
      </header>

      ${getApiKey() ? '' : `
      <section class="card welcome">
        <h2>はじめに</h2>
        <ol class="steps-list">
          <li><b>API キーを設定</b>：AI-ALT は先生ご自身の OpenAI API キーで動きます（料金は OpenAI から直接請求されます）。キーはこのブラウザの中にだけ保存されます。</li>
          <li><b>レッスンを作る</b>：「＋ 新しいレッスン」で、授業のスライド（PowerPoint・PDF・画像）を入れ、ALT に授業の流れを伝えます。</li>
          <li><b>授業を始める</b>：<b>Google Chrome</b> で開き（Safari では ALT の声が変になることがあります）、マイクとスピーカーを確認してから ALT を呼びます。</li>
        </ol>
        <button class="btn btn-primary" id="key2">🔑 API キーを設定する</button>
      </section>`}

      <section class="alts">
        ${Object.entries(ALTS).map(([k, a]) => `
          <div class="alt-card">
            ${avatarHTML(k, { framing: 'face' })}
            <div><b>${a.name}</b> <span class="muted">${a.flag} ${a.from}</span><p class="mini">${esc(a.profile)}</p></div>
          </div>`).join('')}
      </section>

      <section>
        <div class="section-head">
          <h2>レッスン</h2>
          <div class="row">
            <button class="btn btn-ghost" id="sample2" title="例のレッスン（Unit 8）を追加">📘 例</button>
            <button class="btn btn-ghost" id="import">📥 読み込む</button>
            <button class="btn btn-primary" id="new">＋ 新しいレッスン</button>
          </div>
        </div>
        ${lessons.length ? `<div class="lessons">${lessons.map((l) => `
          <article class="lesson">
            <div class="lesson-av">${avatarHTML(altKey(l.alt), { framing: 'face' })}</div>
            <div class="lesson-info">
              <h3>${esc(l.title || '無題のレッスン')}</h3>
              <p class="mini muted">ALT: ${ALTS[altKey(l.alt)].name} ・ スライド ${l.slides.length}枚 ・ 英語 ${levelKey(l.cefr)}${l.level ? ` ・ ${esc(l.level)}` : ''}</p>
            </div>
            <div class="lesson-actions">
              <a class="btn btn-primary" href="#/class/${encodeURIComponent(l.id)}">▶ 授業を始める</a>
              <a class="btn btn-ghost" href="#/edit/${encodeURIComponent(l.id)}">✏️ 編集</a>
              <button class="btn btn-ghost" data-copy="${esc(l.id)}" title="複製">⧉</button>
              <button class="btn btn-ghost" data-export="${esc(l.id)}" title="ファイルに書き出す">📤</button>
              <button class="btn btn-ghost" data-del="${esc(l.id)}" title="削除">🗑</button>
            </div>
          </article>`).join('')}</div>`
        : `<div class="empty"><p>レッスンがありません。</p><button class="btn btn-ghost" id="sample">📘 例のレッスン（Unit 8）を追加</button></div>`}
      </section>
      <p class="mini muted foot">レッスンと API キーは、このブラウザの中にだけ保存されます。別のPCで使うときや保管には「📤 書き出す」でレッスンをファイルにしてください。<br>
        <button class="linklike" id="wipe">🗑 このブラウザの AI-ALT のデータをすべて削除</button></p>
      <input type="file" id="file" accept="application/json,.json" hidden>`;

    const keyDialog = async () => { if (await openKeyDialog()) toast('API キーを保存しました', 'success'); draw(); };
    $('#key', el).onclick = keyDialog;
    $('#key2', el)?.addEventListener('click', keyDialog);
    $('#wipe', el).onclick = async () => {
      if (!(await confirmDialog('このブラウザに保存した AI-ALT のデータ（API キー・すべてのレッスン・マイクや音量の設定）を削除しますか？ 元に戻せません。残したいレッスンは先に「📤 書き出す」でファイルにしてください。', 'すべて削除'))) return;
      try {
        await clearAllData();
        try { localStorage.setItem('aialt:seeded', '1'); } catch {}
        toast('このブラウザの AI-ALT のデータを削除しました', 'success');
      } catch (err) { toast(`削除できませんでした：${err.message}`, 'error'); }
      draw();
    };
    $('#new', el).onclick = async () => {
      const l = await saveLesson(blankLesson());
      location.hash = `#/edit/${encodeURIComponent(l.id)}`;
    };
    const addEx = async (e) => {
      e.target.disabled = true;
      e.target.textContent = '読み込み中…';
      try { await addExample(); } catch (err) { toast(err.message, 'error'); }
      draw();
    };
    $('#sample', el)?.addEventListener('click', addEx);
    $('#sample2', el).onclick = addEx;
    $('#import', el).onclick = () => $('#file', el).click();
    $('#file', el).onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const raw = JSON.parse(await f.text());
        if (!raw || !Array.isArray(raw.slides)) throw new Error('AI-ALT のレッスンファイルではありません。');
        await saveLesson(normalizeLesson(raw));
        toast('レッスンを読み込みました', 'success');
        draw();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    $$('[data-copy]', el).forEach((b) => (b.onclick = async () => {
      const l = await getLesson(b.dataset.copy);
      await saveLesson(normalizeLesson({ ...l, title: `${l.title}（コピー）` }));
      draw();
    }));
    $$('[data-export]', el).forEach((b) => (b.onclick = async () => {
      const l = await getLesson(b.dataset.export);
      const { id, updatedAt, ...rest } = l;
      const blob = new Blob([JSON.stringify({ app: 'AI-ALT', version: 1, ...rest }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${(l.title || 'lesson').replace(/[\\/:*?"<>|]/g, '_')}.aialt.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }));
    $$('[data-del]', el).forEach((b) => (b.onclick = async () => {
      const l = await getLesson(b.dataset.del);
      if (!(await confirmDialog(`「${l.title}」を削除しますか？（元に戻せません）`, '削除'))) return;
      await deleteLesson(l.id);
      draw();
    }));
  };
  await draw();
}
