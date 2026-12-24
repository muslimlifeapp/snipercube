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

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ALLOW_ORIGINS.includes(o);
  return {
    'Access-Control-Allow-Origin': ok ? o : ALLOW_ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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
