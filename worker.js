// خادم رفع الحلقات — أرشيف المسلسلات
// الصق هذا الملف كاملًا في Cloudflare Worker، واربطه بمخزن R2 باسم الربط: BUCKET
const SB_URL = 'https://hbpbignlhqxmayvwcszq.supabase.co';
const SB_KEY = 'sb_publishable_vAgN3gM3NTsMuzeieJewJw_RmK8NEG-';
const ADMIN_EMAIL = 'dhoom5ry@gmail.com';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type,Range',
  'Access-Control-Expose-Headers': 'Content-Range,Content-Length,Accept-Ranges,ETag',
  'Access-Control-Max-Age': '86400',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function isAdmin(req) {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const r = await fetch(SB_URL + '/auth/v1/user', { headers: { Authorization: auth, apikey: SB_KEY } });
  if (!r.ok) return false;
  const u = await r.json();
  return String(u.email || '').toLowerCase() === ADMIN_EMAIL;
}

async function serve(req, env, key) {
  const obj = await env.BUCKET.get(key, { range: req.headers, onlyIf: req.headers });
  if (!obj) return new Response('غير موجود', { status: 404, headers: CORS });
  const h = new Headers(CORS);
  obj.writeHttpMetadata(h);
  h.set('ETag', obj.httpEtag);
  h.set('Accept-Ranges', 'bytes');
  h.set('Cache-Control', 'public, max-age=31536000, immutable');
  if (!('body' in obj)) return new Response(null, { status: 304, headers: h });
  let status = 200;
  if (obj.range && req.headers.has('Range')) {
    let off, len;
    if ('suffix' in obj.range) { len = obj.range.suffix; off = obj.size - len; }
    else { off = obj.range.offset ?? 0; len = obj.range.length ?? obj.size - off; }
    h.set('Content-Range', `bytes ${off}-${off + len - 1}/${obj.size}`);
    h.set('Content-Length', String(len));
    status = 206;
  } else h.set('Content-Length', String(obj.size));
  return new Response(req.method === 'HEAD' ? null : obj.body, { status, headers: h });
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url), p = u.pathname, q = u.searchParams;
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (!env.BUCKET) return json({ error: 'لم يتم ربط مخزن R2 باسم BUCKET' }, 500);
    if ((req.method === 'GET' || req.method === 'HEAD') && p.startsWith('/f/')) return serve(req, env, decodeURIComponent(p.slice(3)));
    if (p === '/' || p === '/ping') return json({ ok: true, name: 'series-archive-upload' });
    if (!(await isAdmin(req))) return json({ error: 'غير مصرح — سجّل الدخول كمدير' }, 401);
    try {
      if (p === '/mpu/create' && req.method === 'POST') {
        const ext = (q.get('ext') || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'mp4';
        const key = 'v/' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9) + '.' + ext;
        const m = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: q.get('type') || 'video/mp4' } });
        return json({ key: m.key, uploadId: m.uploadId });
      }
      const key = q.get('key'), id = q.get('uploadId');
      if (!key || !id) return json({ error: 'بيانات ناقصة' }, 400);
      const m = env.BUCKET.resumeMultipartUpload(key, id);
      if (p === '/mpu/part' && req.method === 'PUT') {
        const n = parseInt(q.get('n'), 10);
        if (!(n >= 1 && n <= 10000) || !req.body) return json({ error: 'رقم الجزء غير صالح' }, 400);
        return json(await m.uploadPart(n, req.body));
      }
      if (p === '/mpu/complete' && req.method === 'POST') {
        const { parts } = await req.json();
        await m.complete(parts);
        return json({ url: u.origin + '/f/' + key });
      }
      if (p === '/mpu/abort' && req.method === 'DELETE') { await m.abort(); return json({ ok: true }); }
      if (p === '/del' && req.method === 'DELETE') { await env.BUCKET.delete(key); return json({ ok: true }); }
      return json({ error: 'مسار غير معروف' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500);
    }
  },
};
