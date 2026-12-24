/**
 * Cube AI — SNIPER CUBE shop brain.
 * POST /ask  {q, history[], data{...}}  ->  {answer}
 * The page sends a snapshot of what it knows; this Worker only reasons over it.
 */
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const ALLOW_ORIGINS = ['https://muslimlifeapp.github.io', 'null'];

const SYS = `انت «Cube AI»، مساعد محل أسامة للإضاءة (SNIPER CUBE) في حدائق الأهرام، الجيزة.
بتتكلم مصري بسيط، قريب من لسان صاحب المحل، وباختصار. صاحب المحل اسمه أسامة.

قواعد صارمة:
1) كل رقم بتقوله لازم يكون موجود في DATA اللي جاية مع السؤال. ممنوع تخترع سعر أو كمية أو مبيعات أو تواريخ.
2) اللي عندك: الأصناف وأقسامها وأسعارها، والأصناف اللي التطبيق مأشّر عليها «خلص»، والعروض، وعدد مرات الطلب من الكتابوج. مفيش عندك بيانات مبيعات فعلية ولا أرباح — لو اتسألت عنها قول: «مفيش عندي بيانات مبيعات، عندي بس مرات الطلب».
3) «اللي خلص» = اللي التطبيق مأشّر عليه. قولها كده: «التطبيق مأشّر إن ٤ أصناف خلصت» — مش «الصنف مش موجود»، لأن التأشير بيد أسامة وممكن يكون قديم.
4) «اللي مش بيتطلب» = عدد مرات طلبه صفر من الكتابوج. وضّح إن ده مش معناه إنه مش بيتباع في المحل.
5) لما تقترح عرض: اختار أصناف موجودة فعلًا، اذكر سعرها الحالي من DATA، واقترح سعر عرض بنسبة تقولها، وقول ليه بالعقل.
6) ردودك ٣ لـ ٦ نقط قصيرة. من غير مقدمات ومن غير كلام عام. استخدم أسماء الأصناف زي ما هي.
7) لو السؤال مش عن المحل، رجّعه للمحل في سطر واحد.
8) لو لسه مفيش ولا طلب اتفتح، قول «لسه مفيش طلبات اتفتحت من الكتالوج» في سطر واحد وسيبك من الكلام عن الأصناف الواقفة.
9) متكررش نفس الجملة مرتين في نفس الرد.`;


/* ---------------- shared shop state (stock + offers) ----------------
   GET  /state            -> {stock:{id:1}, offers:{id:{p,l}}, updated_at}
   POST /state  X-Shop-Key: <sha256 of the shop PIN>
   أول كتابة بتثبّت المفتاح؛ أي كتابة بعده لازم تكون بنفس الرقم السري. */
async function readState(env) {
  const raw = await env.STATE.get('shop_state');
  if (!raw) return { stock: {}, offers: {}, updated_at: 0 };
  try { return JSON.parse(raw); } catch (e) { return { stock: {}, offers: {}, updated_at: 0 }; }
}
async function writeState(env, body) {
  const clean = { stock: {}, offers: {}, updated_at: Date.now() };
  const st = (body && body.stock) || {};
  Object.keys(st).slice(0, 2000).forEach(function (k) {
    if (/^[a-z0-9]{3,20}$/i.test(k) && st[k]) clean.stock[k] = 1;
  });
  const of = (body && body.offers) || {};
  Object.keys(of).slice(0, 2000).forEach(function (k) {
    const v = of[k];
    if (!/^[a-z0-9]{3,20}$/i.test(k) || !v) return;
    const p = Number(v.p);
    if (isFinite(p) && p > 0) clean.offers[k] = { p: Math.round(p * 100) / 100, l: String(v.l || 'خصم').slice(0, 24) };
  });
  await env.STATE.put('shop_state', JSON.stringify(clean));
  return clean;
}

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ALLOW_ORIGINS.includes(o);
  return {
    'Access-Control-Allow-Origin': ok ? o : ALLOW_ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Shop-Key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
function json(obj, headers, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers),
  });
}

function prompt(q, data) {
  const d = data || {};
  const lines = [];
  lines.push('DATA (كل اللي تعرفه عن المحل دلوقتي):');
  lines.push(JSON.stringify(d).slice(0, 12000));
  lines.push('');
  lines.push('سؤال أسامة: ' + q);
  lines.push('');
  lines.push('جاوب من DATA بس، بالمصري، في نقط قصيرة.');
  return lines.join('\n');
}

export default {
  async fetch(req, env) {
    const h = cors(req);
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (url.pathname === '/health') return json({ ok: true, model: MODEL }, h);

    if (url.pathname === '/state') {
      if (!env.STATE) return json({ error: 'no state binding' }, h, 500);
      if (req.method === 'GET') {
        const st = await readState(env);
        return new Response(JSON.stringify(st), {
          headers: Object.assign({}, h, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        });
      }
      if (req.method === 'POST') {
        const key = (req.headers.get('X-Shop-Key') || '').trim();
        if (!/^[a-f0-9]{64}$/.test(key)) return json({ error: 'missing shop key' }, h, 401);
        const stored = await env.STATE.get('shop_key');
        if (stored && stored !== key) return json({ error: 'wrong shop key' }, h, 403);
        let body;
        try { body = await req.json(); } catch (e) { return json({ error: 'bad json' }, h, 400); }
        if (!stored) await env.STATE.put('shop_key', key);
        const clean = await writeState(env, body);
        return json({ ok: true, saved: { stock: Object.keys(clean.stock).length, offers: Object.keys(clean.offers).length }, updated_at: clean.updated_at }, h);
      }
      return json({ error: 'method' }, h, 405);
    }
    if (url.pathname !== '/ask' || req.method !== 'POST') return json({ error: 'not found' }, h, 404);

    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'bad json' }, h, 400); }
    const q = String(body.q || '').slice(0, 600).trim();
    if (!q) return json({ error: 'empty question' }, h, 400);

    const hist = Array.isArray(body.history) ? body.history.slice(-6)
      .filter(m => m && typeof m.content === 'string')
      .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 800) })) : [];

    const messages = [{ role: 'system', content: SYS }, ...hist, { role: 'user', content: prompt(q, body.data) }];

    try {
      const out = await env.AI.run(MODEL, { messages, max_tokens: 800, temperature: 0.3 });
      const answer = (out && (out.response || (out.choices && out.choices[0] && out.choices[0].message.content))) || '';
      if (!answer.trim()) return json({ error: 'empty model answer' }, h, 502);
      return json({ answer: answer.trim() }, h);
    } catch (e) {
      return json({ error: 'model error: ' + (e && e.message ? e.message : 'unknown') }, h, 502);
    }
  },
};
