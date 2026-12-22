// Proxy de assinatura HAT-Cloud para o add-in MyGeotab (Cloudflare Worker).
// Segredos: HAT_ACCESS_KEY, HAT_ACCESS_SECRET (wrangler secret). Nunca chegam ao navegador.

import { AuthError, allowedDeviceCodes, invalidatePairings, parseSession, validateSession } from './auth.js';
import { RateLimitError, TokenBucket, TtlCache, WindowLimiter } from './limits.js';
import { ValidationError, resolveOperation } from './operations.js';
import { buildSignedUrl, hmacBase64 } from './signature.js';

const DEFAULT_ORIGINS = ['https://marcofilho433.github.io'];
const GEOTAB_ORIGIN = /^https:\/\/(?:[a-z0-9-]+\.)*geotab\.com$/i;
const ALLOWED_ENDPOINT = /^https:\/\/[a-z]{2}-api\.hat-cloud\.com:14021$/;
const MEDIA_RESOLVE_LIMIT = 12;
const GPS_GAP_MS = 3100;

class UpstreamError extends Error {
  constructor(message, status = 502, code = 'upstream_unavailable') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Status de negócio da HAT-Cloud → HTTP do proxy. */
export function mapBusinessStatus(status) {
  switch (Number(status)) {
    case 2: return 422;
    case 3: return 403;
    case 4: return 409;
    case 400: return 400;
    case 404: return 404;
    default: return 502;
  }
}

function readConfig(env) {
  const endpoint = String(env.HAT_ENDPOINT || 'https://us-api.hat-cloud.com:14021').replace(/\/+$/, '');
  if (!ALLOWED_ENDPOINT.test(endpoint)) throw new Error('HAT_ENDPOINT fora da lista permitida');
  if (!env.HAT_ACCESS_KEY || !env.HAT_ACCESS_SECRET) throw new Error('credenciais HAT não configuradas');
  return {
    endpoint,
    accessKey: env.HAT_ACCESS_KEY,
    accessSecret: env.HAT_ACCESS_SECRET,
    taskSecret: env.TASK_TOKEN_SECRET || `task:${env.HAT_ACCESS_SECRET}`,
    allowedDatabases: String(env.ALLOWED_DATABASES || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean),
    allowedOrigins: [...DEFAULT_ORIGINS, ...String(env.ALLOWED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean)]
  };
}

export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return true;
  return allowedOrigins.includes(origin) || GEOTAB_ORIGIN.test(origin);
}

function corsHeaders(origin, allowedOrigins) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-MyGeotab-Session',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  };
  if (origin && isOriginAllowed(origin, allowedOrigins)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(body, status, cors, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors, ...extra }
  });
}

async function taskToken(secret, deviceCode, taskId) {
  const signature = await hmacBase64('SHA-256', secret, `${deviceCode}:${taskId}`);
  return signature.replace(/[+/=]/g, '').slice(0, 24);
}

export function createHandler({ fetcher = fetch, now = () => Date.now(), sleep } = {}) {
  const bucket = new TokenBucket({ capacity: 6, refillPerSecond: 3, maxWaitMs: 6000, now, sleep });
  const readLimiter = new WindowLimiter({ limit: 120, windowMs: 60_000, now });
  const actionLimiter = new WindowLimiter({ limit: 20, windowMs: 60_000, now });
  const cache = new TtlCache({ now });
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  // A HAT-Cloud aceita no máximo 1 consulta de GPS a cada 3 s: serializa e espaça essas chamadas.
  const lanes = new Map();
  function throttled(key, minGapMs, task) {
    const lane = lanes.get(key) || { tail: Promise.resolve(), last: 0 };
    lanes.set(key, lane);
    const run = lane.tail.then(async () => {
      const gap = lane.last + minGapMs - now();
      if (gap > 0) await wait(gap);
      try {
        return await task();
      } finally {
        lane.last = now();
      }
    });
    lane.tail = run.catch(() => undefined);
    return run;
  }

  async function hatRequest(config, method, path, query, { timeoutMs = 15_000, retry = false } = {}) {
    const attempts = retry ? 2 : 1;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      await bucket.take();
      // Nonce e timestamp novos a cada tentativa.
      const url = await buildSignedUrl({ ...config, method, path, query });
      let response;
      try {
        response = await fetcher(url, {
          method,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'MyGeotabHikvisionAddin/1.0' },
          body: method === 'POST' ? JSON.stringify(query) : undefined,
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (error) {
        if (attempt < attempts) { await (sleep || ((ms) => new Promise((r) => setTimeout(r, ms))))(600); continue; }
        throw new UpstreamError(error?.name === 'TimeoutError' ? 'HAT-Cloud não respondeu a tempo' : 'HAT-Cloud indisponível', 504, 'upstream_timeout');
      }
      if (response.status === 429) throw new RateLimitError('HAT-Cloud recusou por limite de requisições', 10);
      if (response.status >= 500 && attempt < attempts) { await (sleep || ((ms) => new Promise((r) => setTimeout(r, ms))))(600); continue; }
      const text = await response.text();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        throw new UpstreamError(`HAT-Cloud respondeu HTTP ${response.status} sem JSON`);
      }
      if (!response.ok) throw new UpstreamError(`HAT-Cloud respondeu HTTP ${response.status}`);
      if (typeof body?.status !== 'number') throw new UpstreamError('resposta inesperada da HAT-Cloud');
      return body;
    }
    throw new UpstreamError('HAT-Cloud indisponível');
  }

  async function resolveMedia(config, items) {
    const list = Array.isArray(items) ? items : [];
    for (const item of list.slice(0, MEDIA_RESOLVE_LIMIT)) {
      const fileName = item?.fileName || item?.url;
      if (!fileName || /^https?:\/\//i.test(item?.url || '')) continue;
      const key = `media|${fileName}`;
      const { value } = await cache.wrap(key, 480, async () => {
        const body = await hatRequest(config, 'GET', '/v2/media/download/', { fileName }, { retry: true });
        return body.status === 0 ? { url: body.data } : { cacheable: false, url: null };
      });
      item.downloadUrl = value.url;
    }
    return list;
  }

  async function handleCall(request, config, cors) {
    const session = parseSession(request.headers.get('X-MyGeotab-Session'), config.allowedDatabases);
    const user = await validateSession(session, fetcher, now());
    let payload;
    try {
      payload = await request.json();
    } catch {
      throw new ValidationError('corpo JSON inválido');
    }
    const resolved = resolveOperation(String(payload?.operation || ''), payload?.params ?? {});
    const { operation, devices, query, name } = resolved;
    const userKey = `${session.database}|${user.id}`;
    (operation.kind === 'action' ? actionLimiter : readLimiter).check(userKey);

    let allowed = null;
    if (devices.length > 0 || operation.scope === 'filtered') allowed = await allowedDeviceCodes(session, fetcher, now());
    if (devices.length > 0) {
      const denied = devices.filter((code) => !allowed.has(code));
      if (denied.length > 0) throw new AuthError('câmera não vinculada a um veículo visível para este usuário', 403);
    }
    if (operation.taskToken === 'verify') {
      const expected = await taskToken(config.taskSecret, devices[0], query.taskId);
      if (payload.params.taskToken !== expected) throw new AuthError('tarefa de download não pertence a esta câmera', 403);
    }

    const callHat = () => hatRequest(config, operation.method, operation.path, query, {
      timeoutMs: operation.timeoutMs, retry: operation.kind === 'read'
    });
    const execute = async () => {
      let body = operation.path.startsWith('/v2/gps/') ? await throttled('gps', GPS_GAP_MS, callHat) : await callHat();
      // Limite de frequência informado pela HAT (ex.: maximum_of_1_gps_requests_within_3_seconds): espera e tenta de novo.
      for (let retry = 0; retry < 2 && body.status !== 0; retry += 1) {
        const limit = /^maximum_of_\d+_\w+?_within_(\d+)_seconds?$/.exec(String(body.msg || ''));
        if (!limit) break;
        const gapMs = Number(limit[1]) * 1000 + 200;
        body = operation.path.startsWith('/v2/gps/')
          ? await throttled('gps', gapMs, callHat)
          : await (async () => { await wait(gapMs); return callHat(); })();
      }
      if (body.status !== 0) return { cacheable: false, business: { status: body.status, msg: body.msg || 'erro_desconhecido' } };
      let data = body.data ?? null;
      if (operation.resolveMedia) data = await resolveMedia(config, data);
      if (operation.taskToken === 'issue' && typeof data === 'string') {
        data = { taskId: data, taskToken: await taskToken(config.taskSecret, devices[0], data) };
      }
      return { data };
    };

    const cacheKey = `${session.database}|${name}|${JSON.stringify(query)}`;
    const { value, cached } = operation.kind === 'read'
      ? await cache.wrap(cacheKey, operation.ttl, execute)
      : { value: await execute(), cached: false };

    if (value.business) {
      return json({ ok: false, operation: name, error: { kind: 'business', code: value.business.status, message: value.business.msg } },
        mapBusinessStatus(value.business.status), cors);
    }
    let data = value.data;
    if (operation.scope === 'filtered') {
      // Só câmeras do "ID Hikvision" de ativos visíveis ao usuário; nada da conta compartilhada vaza.
      const results = (Array.isArray(data?.results) ? data.results : []).filter((item) => allowed.has(String(item?.terminalID)));
      data = { ...data, results, totalRecords: results.length };
    }
    return json({ ok: true, operation: name, cached, data }, 200, cors);
  }

  return async function handle(request, env) {
    const origin = request.headers.get('Origin');
    let config;
    try {
      config = readConfig(env);
    } catch (error) {
      return json({ ok: false, error: { kind: 'config', message: error.message } }, 500, corsHeaders(origin, DEFAULT_ORIGINS));
    }
    const cors = corsHeaders(origin, config.allowedOrigins);
    if (!isOriginAllowed(origin, config.allowedOrigins)) return json({ ok: false, error: { kind: 'origin', message: 'origem não autorizada' } }, 403, cors);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const { pathname } = new URL(request.url);
    const started = now();
    try {
      if (request.method === 'GET' && pathname === '/health') {
        return json({ status: 'ok', configured: true, databases: config.allowedDatabases.length }, 200, cors);
      }
      if (request.method === 'POST' && pathname === '/api/pairings/refresh') {
        const session = parseSession(request.headers.get('X-MyGeotab-Session'), config.allowedDatabases);
        await validateSession(session, fetcher, now());
        invalidatePairings(session);
        return json({ ok: true }, 200, cors);
      }
      if (request.method === 'POST' && pathname === '/api/call') {
        const response = await handleCall(request, config, cors);
        console.log(`[hik-proxy] ${response.status} ${Math.round(now() - started)}ms`);
        return response;
      }
      return json({ ok: false, error: { kind: 'not_found', message: 'rota inexistente' } }, 404, cors);
    } catch (error) {
      if (error instanceof ValidationError) return json({ ok: false, error: { kind: 'validation', message: error.message } }, 400, cors);
      if (error instanceof AuthError) return json({ ok: false, error: { kind: 'auth', message: error.message } }, error.status, cors);
      if (error instanceof RateLimitError) {
        return json({ ok: false, error: { kind: 'rate_limit', message: error.message, retryAfter: error.retryAfter } }, 429, cors,
          { 'Retry-After': String(error.retryAfter || 5) });
      }
      if (error instanceof UpstreamError) return json({ ok: false, error: { kind: 'upstream', code: error.code, message: error.message } }, error.status, cors);
      console.error(`[hik-proxy] erro interno: ${error?.name || 'Error'}`);
      return json({ ok: false, error: { kind: 'internal', message: 'erro interno do proxy' } }, 500, cors);
    }
  };
}

const handle = createHandler();
export default { fetch: (request, env) => handle(request, env) };
