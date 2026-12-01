/**
 * Scout Cloudflare Worker
 * ────────────────────────
 * Endpoint:
 *   POST /track  — קבלת אירועי Scout → Make webhook
 *
 * Secrets (Cloudflare Dashboard → Settings → Variables → Secrets):
 *   MAKE_WEBHOOK_URL  — ה-URL הסודי של Make webhook
 *   MAKE_API_KEY      — מפתח לאימות הבקשה (מוגדר גם ב-Make)
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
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

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
