// Calls to the relay server (Cloudflare Worker) with the teacher's own OpenAI API key.
//
// The key is kept only in this browser: in localStorage when the teacher ticks "remember on
// this computer", otherwise in sessionStorage (gone when the tab is closed). It is sent with
// each request in the X-OpenAI-Key header; the relay passes it on to OpenAI and keeps nothing.

import { WORKER_URL } from './config.js';
import { openDialog, onDialogClose, esc, confirmDialog } from './util.js';

const KEY = 'aialt:apikey';
// The owner's passcode from before API keys (no longer used).
try { localStorage.removeItem('aialt:passcode'); } catch {}
const store = (s) => { try { return s(); } catch { return ''; } };
export const getApiKey = () => store(() => localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || '');
export const keyRemembered = () => Boolean(store(() => localStorage.getItem(KEY)));
export function setApiKey(k, remember = true) {
  store(() => { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); });
  if (k) store(() => (remember ? localStorage : sessionStorage).setItem(KEY, k));
}
export const forgetApiKey = () => setApiKey('');
// "sk-proj-…a1b2": enough to recognise the key, not enough to use it.
export const maskedKey = (k = getApiKey()) => (k ? `${k.slice(0, k.startsWith('sk-proj-') ? 8 : 3)}…${k.slice(-4)}` : '');

const base = () => WORKER_URL.replace(/\/$/, '');

async function errorText(res) {
  const j = await res.json().catch(() => ({}));
  if (res.status === 403 && !j.error?.code) return 'このページのアドレスは中継サーバーに許可されていません。';
  return j.error?.message || `HTTP ${res.status}`;
}

// Returns 'ok' or an error message.
export async function checkApiKey(key) {
  try {
    const res = await fetch(`${base()}/check`, { method: 'POST', headers: { 'X-OpenAI-Key': key } });
    return res.ok ? 'ok' : await errorText(res);
  } catch (err) {
    return `中継サーバーに接続できませんでした（${err.message}）。ネットワークを確認してください。`;
  }
}

// The API key dialog: enter a key, or (when one is saved) see it, change it or delete it.
// Resolves true when a working key is stored.
export function openKeyDialog(message = '') {
  return new Promise((resolve) => {
    let ok = false;
    const cur = getApiKey();
    const dlg = openDialog(`
      <form class="form keyform">
        <h2>🔑 OpenAI API キー</h2>
        <p class="mini">AI-ALT は、<b>先生ご自身の OpenAI API キー</b>で動きます。ALT と話した分の料金は、OpenAI からあなたに請求されます。</p>
        <div class="price-box">
          <div class="price-main">💴 料金の目安：ALT とつないでいる間 <b>1分 約8〜10円</b></div>
          <ul>
            <li>50分の授業なら <b>約400〜500円</b><br><small>（50分間ずっと ALT とつなぎっぱなしにした場合）</small></li>
            <li>AI イラストは 1枚 <b>約7円</b>（図・グラフ・スケッチは無料）</li>
          </ul>
          <div class="price-when">
            <div class="price-yes">
              <div class="price-h">💰 料金がかかるのは</div>
              <ul>
                <li>「▶ ALT を呼ぶ」を押してから「⏹ 終了」を押すまで<br><small>（話していなくても、マイクOFFでも、つないでいる間はかかります）</small></li>
                <li>AI イラストを作ったとき</li>
              </ul>
            </div>
            <div class="price-no">
              <div class="price-h">🆓 料金がかからないのは</div>
              <ul>
                <li>授業づくり・スライドの編集</li>
                <li>PowerPoint・PDF の取り込み</li>
                <li>ALT を呼ばずにスライドを見せる・音を鳴らす</li>
                <li>「⏹ 終了」を押したあと</li>
              </ul>
            </div>
          </div>
          <p class="price-tip">💡 ALT を使わない場面では「⏹ 終了」を押しておくと節約になります（あとで「▶ 再開する」で続きから話せます）。</p>
          <p class="price-note">2026年12月時点の OpenAI の料金（音声 1分 0.05ドルなど）を、1ドル＝150円で計算した目安です。<b>料金や為替は変わることがあり</b>、ALT がたくさん考える場面では少し高くなります。最新の料金は <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener">OpenAI の料金ページ</a> で確認できます。</p>
        </div>
        <ul class="mini muted key-notes">
          <li>キーは<b>このブラウザの中にだけ</b>保存されます。AI-ALT のサーバーには保存されません（OpenAI に渡すときに中継するだけです）。</li>
          <li>キーは <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">OpenAI の API キーのページ</a> で作れます（先にクレジットの購入が必要です）。</li>
          <li>安心のため、AI-ALT 専用のキーを作り、OpenAI の管理画面（Settings → Limits）で<b>月の利用上限</b>を決めておくことをおすすめします。</li>
        </ul>
        ${cur ? `<div class="key-now"><span>今のキー：<code>${esc(maskedKey(cur))}</code>${keyRemembered() ? '' : '（このタブを閉じると消えます）'}</span>
          <button type="button" class="btn btn-ghost btn-sm ng-btn" id="keyDel">🗑 このブラウザから削除</button></div>` : ''}
        ${message ? `<p class="mini ng">${esc(message)}</p>` : ''}
        <input name="key" type="password" ${cur ? '' : 'required'} autocomplete="off" spellcheck="false" placeholder="${cur ? '新しいキーに変えるときだけ入力' : 'sk-…'}">
        <label class="check"><input type="checkbox" name="remember" ${cur && !keyRemembered() ? '' : 'checked'}> このパソコンに記憶する <small class="muted">（共用のパソコンではチェックを外してください。タブを閉じると消えます）</small></label>
        <p class="mini ng" id="keyErr"></p>
        <div class="actions">
          <button type="button" class="btn btn-ghost" data-close>${cur ? '閉じる' : 'キャンセル'}</button>
          <button class="btn btn-primary">保存</button>
        </div>
      </form>`, {
      onOpen: (d) => d.querySelector('input[name=key]').focus(),
      onSubmit: async (fd, form) => {
        const key = String(fd.get('key') || '').trim();
        const remember = fd.get('remember') === 'on';
        if (!key) {
          // Only the "remember" box was changed.
          if (cur) { setApiKey(cur, remember); ok = true; return true; }
          return false;
        }
        const btn = form.querySelector('.btn-primary');
        btn.disabled = true;
        btn.textContent = '確認中…';
        const r = await checkApiKey(key);
        btn.disabled = false;
        btn.textContent = '保存';
        if (r === 'ok') { setApiKey(key, remember); ok = true; return true; }
        form.querySelector('#keyErr').textContent = r;
        return false;
      },
    });
    let deleting = false;
    dlg.querySelector('#keyDel')?.addEventListener('click', async () => {
      deleting = true;
      dlg.close();
      if (await confirmDialog('このブラウザに保存した API キーを削除しますか？（OpenAI のキー自体は消えません）', '削除')) forgetApiKey();
      resolve(false);
    });
    onDialogClose(dlg, () => { if (!deleting) resolve(ok); });
  });
}

// Resolves true once a key is stored (asks for one if there is none).
export function ensureApiKey(message = '') {
  if (getApiKey() && !message) return Promise.resolve(true);
  return openKeyDialog(message);
}

// POST JSON to the relay with the key. Asks for the key again once if OpenAI rejected it.
export async function relayPost(path, body) {
  const send = () => fetch(`${base()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenAI-Key': getApiKey() },
    body: JSON.stringify(body),
  });
  let res;
  try {
    res = await send();
    if (res.status === 401) {
      const msg = await errorText(res.clone());
      if (!(await ensureApiKey(msg))) throw new Error('API キーが入力されませんでした。');
      res = await send();
    }
  } catch (err) {
    if (err instanceof TypeError) throw new Error('中継サーバーに接続できませんでした。ネットワークを確認してください。');
    throw err;
  }
  return res;
}
