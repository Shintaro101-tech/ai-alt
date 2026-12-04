// AI-ALT relay — Cloudflare Worker.
//
// Every teacher uses their own OpenAI API key. The key is kept only in the teacher's browser
// and sent with each request in the "X-OpenAI-Key" header. This relay passes it straight on to
// OpenAI and never stores or logs it. It only exists so that:
//   - the key can be used for nothing but AI-ALT (the models and endpoints are fixed here), and
//   - the browser can reach the OpenAI endpoints AI-ALT needs.
//
//   POST /check          -> is this key accepted by OpenAI? (GET /v1/models)
//   POST /live/sessions  -> OpenAI POST /v1/live/sessions (GPT-Live WebRTC SDP exchange)
//   POST /illustrations  -> OpenAI POST /v1/images/generations ({ prompt } → { src: data URL })
//
// Only the WebRTC handshake passes through here; the voice audio itself flows directly
// between the browser and OpenAI.
//
// Vars (wrangler.toml): ALLOWED_ORIGINS, BACKEND_MODEL, IMAGE_MODEL, IMAGE_QUALITY
// No secrets: there is no API key of our own.

const OPENAI = 'https://api.openai.com/v1';
const MAX_BODY = 200_000;
const KEY_SHAPE = /^sk-[A-Za-z0-9_-]{20,300}$/;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const originOk = allowed.includes(origin);
    const cors = originOk
      ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-OpenAI-Key',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      }
      : { Vary: 'Origin' };

    if (req.method === 'OPTIONS') return new Response(null, { status: originOk ? 204 : 403, headers: cors });
    if (!originOk) return error(403, 'This origin is not allowed.', cors);
    if (req.method !== 'POST') return error(404, 'Not found.', cors);

    // Requests per minute per IP address.
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: req.headers.get('CF-Connecting-IP') || 'unknown' });
      if (!success) return error(429, '短い時間に操作が多すぎました。1分ほど待ってからもう一度お試しください。', cors);
    }

    const key = (req.headers.get('X-OpenAI-Key') || '').trim();
    if (!KEY_SHAPE.test(key)) return error(401, 'API キーの形が正しくありません（sk- で始まるキーを入れてください）。', cors, 'KEY');
    const auth = { Authorization: `Bearer ${key}` };
    const { pathname } = new URL(req.url);

    if (pathname === '/check') {
      const upstream = await fetch(`${OPENAI}/models`, { headers: auth });
      if (upstream.ok) return json({ ok: true }, 200, cors);
      return fromOpenAI(upstream, cors);
    }

    const text = await req.text();
    if (text.length > MAX_BODY) return error(413, 'Request too large.', cors);
    let body;
    try { body = JSON.parse(text); } catch { return error(400, 'Invalid JSON.', cors); }

    if (pathname === '/live/sessions') {
      // Pin the models so the key can't be used for anything else.
      if (!body.session || body.transport?.type !== 'webrtc') return error(400, 'Invalid session request.', cors);
      body.session.model = 'gpt-live-1.1';
      if (body.session.delegation?.type === 'responses') {
        body.session.delegation.responses = { ...body.session.delegation.responses, model: env.BACKEND_MODEL };
      }
      const upstream = await fetch(`${OPENAI}/live/sessions`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!upstream.ok) return fromOpenAI(upstream, cors);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: { ...cors, 'Content-Type': upstream.headers.get('Content-Type') || 'application/json' },
      });
    }

    // AI illustrations for the ALT's board: a landscape JPEG, returned as a data URL.
    if (pathname === '/illustrations') {
      const prompt = String(body.prompt || '').trim().slice(0, 1000);
      if (prompt.length < 3) return error(400, 'Describe the picture.', cors);
      const upstream = await fetch(`${OPENAI}/images/generations`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: env.IMAGE_MODEL || 'gpt-image-2.6-flare',
          prompt: `A clear, friendly illustration for an English class, shown on a classroom screen. Bright flat colours, simple shapes, easy to understand from the back of the room. No words, letters or numbers anywhere in the picture.\n\nPicture: ${prompt}`,
          size: '1536x1024',
          quality: env.IMAGE_QUALITY || 'medium',
          output_format: 'jpeg',
          output_compression: 82,
          n: 1,
        }),
      });
      if (!upstream.ok) return fromOpenAI(upstream, cors);
      const j = await upstream.json().catch(() => ({}));
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) return error(502, 'No picture came back.', cors);
      return json({ src: `data:image/jpeg;base64,${b64}` }, 200, cors);
    }

    return error(404, 'Not found.', cors);
  },
};

// OpenAI's error, in words a teacher can act on. A rejected key is 401 with code KEY,
// so the app asks for the key again.
async function fromOpenAI(upstream, cors) {
  const j = await upstream.json().catch(() => ({}));
  const e = j.error || {};
  if (upstream.status === 401) return error(401, 'OpenAI がこの API キーを受け付けませんでした。キーが正しいか、削除されていないか確認してください。', cors, 'KEY');
  if (e.code === 'insufficient_quota' || e.type === 'insufficient_quota') {
    return error(402, 'OpenAI のクレジット（残高）が足りないか、利用上限に達しています。OpenAI の管理画面（Billing）を確認してください。', cors, 'QUOTA');
  }
  if (upstream.status === 429) return error(429, 'OpenAI への利用が一時的に混み合っています。少し待ってからもう一度お試しください。', cors);
  if (upstream.status === 403 || e.code === 'model_not_found') {
    return error(403, `この API キーでは必要なモデルを使えません（${e.message || upstream.status}）。OpenAI の管理画面で、プロジェクトのモデルの利用制限を確認してください。`, cors, 'MODEL');
  }
  return error(upstream.status >= 500 ? 502 : upstream.status, e.message || `OpenAI returned ${upstream.status}.`, cors);
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}
function error(status, message, headers, code) {
  return json({ error: { message, ...(code ? { code } : {}) } }, status, headers);
}
