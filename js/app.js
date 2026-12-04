// AI-ALT — router.
//   #/            lessons
//   #/edit/<id>   lesson editor
//   #/class/<id>  classroom (the ALT and the display)

import { renderHome } from './home.js';
import { renderEditor } from './editor.js';
import { renderClass } from './classroom.js';
import { seedExample } from './store.js';
import { $, toast, isSafari } from './util.js';

let cleanup = null;

// ?helper=1 / ?helper=0 turns the Mac PowerPoint helper (tools/変換係をインストール.command) on or off.
try {
  const h = new URLSearchParams(location.search).get('helper');
  if (h === '1') localStorage.setItem('aialt:helper', '1');
  if (h === '0') localStorage.removeItem('aialt:helper');
} catch { /* storage blocked */ }

async function route() {
  try { cleanup?.(); } catch {}
  cleanup = null;
  const app = $('#app');
  const [, view, id] = (location.hash || '#/').split('/');
  app.innerHTML = '';
  app.className = '';
  try {
    if (view === 'edit' && id) cleanup = await renderEditor(app, decodeURIComponent(id));
    else if (view === 'class' && id) cleanup = await renderClass(app, decodeURIComponent(id));
    else cleanup = await renderHome(app);
  } catch (err) {
    console.error(err);
    toast(err.message || String(err), 'error');
  }
}

// A clear warning in Safari: the ALT's voice can come out at the wrong pitch there.
if (isSafari) {
  const w = $('#browserWarn');
  w.innerHTML = `
    <span>⚠️ <b>Safari では ALT の声が高く・低くなるなど、うまく聞こえないことがあります。Google Chrome で開いてください。</b></span>
    <button class="btn btn-sm" id="copyUrl">アドレスをコピー</button>
    <a class="btn btn-sm" href="https://www.google.com/chrome/" target="_blank" rel="noopener">Chrome を入手</a>
    <button class="bw-close" id="closeWarn" title="閉じる" aria-label="閉じる">✕</button>`;
  w.hidden = false;
  $('#copyUrl').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href.split('#')[0]); toast('アドレスをコピーしました。Chrome に貼り付けて開いてください', 'success'); }
    catch { toast(location.href.split('#')[0]); }
  };
  $('#closeWarn').onclick = () => { w.hidden = true; };
}

window.addEventListener('hashchange', route);
route();
// The example lesson downloads in the background; the lesson list shows it when it's in.
seedExample()
  .then((added) => { if (added && ['', '#', '#/'].includes(location.hash)) route(); })
  .catch(console.error);
