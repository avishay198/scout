/**
 * Scout Cloudflare Worker
 * ────────────────────────
 * Endpoint:
 *   POST /track  — קבלת אירועי Scout → Make webhook
 *
 * Secrets (Cloudflare Dashboard → Settings → Variables → Secrets):
 *   MAKE_WEBHOOK_URL  — ה-URL הסודי של Make webhook
 *   MAKE_API_KEY      — מפתח לאימות הבקשה (מוגדר גם ב-Make)
 *   ADMIN_PASSWORD    — סיסמת המנהל של admin.html (נבדקת כאן, לא בדפדפן; זהה בכל מכשיר)
 *   ADMIN_SESSION_SECRET — מחרוזת אקראית ארוכה לחתימת אסימון הכניסה (לא חובה; ברירת מחדל: הסיסמה)
 *
 * Endpoints:
 *   POST /admin/login    { password } -> { ok, token, exp }
 *   GET  /admin/session  Authorization: Bearer <token> -> { ok }
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const ALLOWED_EVENTS = ['checkout', 'login', 'tool_run', 'subscription_update'];

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/track') {
      return handleTrack(request, env);
    }
    if (request.method === 'POST' && url.pathname === '/admin/login') return adminLogin(request, env);
    if (request.method === 'GET' && url.pathname === '/admin/session') return adminSession(request, env);

    return new Response('Not found', { status: 404, headers: CORS });
  }
};

async function handleTrack(request, env) {
  try {
    const body = await request.json();
    const { event, email } = body;

    // ולידציה בסיסית
    if (!event || !email) {
      return json({ ok: false, error: 'missing_params' }, 400);
    }
    if (!ALLOWED_EVENTS.includes(event)) {
      return json({ ok: false, error: 'unknown_event' }, 400);
    }
    if (!env.MAKE_WEBHOOK_URL) {
      return json({ ok: false, error: 'server_config' }, 500);
    }

    // שלח ל-Make עם ה-API key לאימות
    const makeResp = await fetch(env.MAKE_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.MAKE_API_KEY ? { 'x-make-apikey': env.MAKE_API_KEY } : {}),
      },
      body: JSON.stringify(body),
    });

    return json({ ok: makeResp.ok, status: makeResp.status });

  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}

/* ---------- admin password (checked on the server, identical on every device) ---------- */
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
async function safeEqual(a, b) {
  const x = await hmac('cmp', a), y = await hmac('cmp', b);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
const sessionKey = (env) => env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD;
async function adminLogin(request, env) {
  if (!env.ADMIN_PASSWORD) return json({ ok: false, error: 'server_config' }, 500);
  let body = {}; try { body = await request.json(); } catch (e) {}
  await new Promise((r) => setTimeout(r, 400)); // slows down password guessing
  const pwd = String(body.password == null ? '' : body.password).slice(0, 200);
  if (!(await safeEqual(pwd, String(env.ADMIN_PASSWORD)))) return json({ ok: false, error: 'bad_password' }, 401);
  const exp = Date.now() + 12 * 3600 * 1000;
  const payload = b64u(enc.encode(JSON.stringify({ exp })));
  const sig = b64u(await hmac(sessionKey(env), payload));
  return json({ ok: true, token: payload + '.' + sig, exp });
}
async function adminSession(request, env) {
  if (!env.ADMIN_PASSWORD) return json({ ok: false, error: 'server_config' }, 500);
  const t = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const [payload, sig] = t.split('.');
  if (!payload || !sig || !(await safeEqual(sig, b64u(await hmac(sessionKey(env), payload))))) return json({ ok: false, error: 'unauthorized' }, 401);
  let exp = 0; try { exp = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).exp; } catch (e) {}
  if (!(exp > Date.now())) return json({ ok: false, error: 'expired' }, 401);
  return json({ ok: true });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
