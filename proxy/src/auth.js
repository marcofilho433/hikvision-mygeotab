// Autenticação pela sessão do MyGeotab: o add-in envia as credenciais da sessão ativa e o proxy
// confirma, com a própria API do MyGeotab, que a sessão é válida e que o veículo vinculado à
// câmera está visível para esse usuário (respeita grupos e permissões da plataforma).

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

const SERVER = /^(?:[a-z0-9-]+\.)*geotab\.com$/i;
const SESSION_TTL_MS = 10 * 60_000;
const PAIRING_TTL_MS = 60_000;
const sessions = new Map();
const pairings = new Map();

export function parseSession(header, allowedDatabases) {
  if (!header) throw new AuthError('sessão MyGeotab ausente');
  let session;
  try {
    session = JSON.parse(header);
  } catch {
    throw new AuthError('sessão MyGeotab inválida');
  }
  const database = String(session.database ?? '').trim();
  const userName = String(session.userName ?? '').trim();
  const sessionId = String(session.sessionId ?? '').trim();
  const server = String(session.server ?? 'my.geotab.com').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!database || !userName || !sessionId) throw new AuthError('sessão MyGeotab incompleta');
  if (!SERVER.test(server)) throw new AuthError('servidor MyGeotab não permitido', 403);
  if (!allowedDatabases.includes(database.toLowerCase())) throw new AuthError('base MyGeotab não autorizada', 403);
  return { database, userName, sessionId, server };
}

async function geotabCall(session, method, params, fetcher) {
  const response = await fetcher(`https://${session.server}/apiv1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      method,
      params: { ...params, credentials: { database: session.database, userName: session.userName, sessionId: session.sessionId } }
    })
  });
  if (!response.ok) throw new AuthError(`MyGeotab respondeu HTTP ${response.status}`, 502);
  const body = await response.json();
  if (body.error) {
    const name = body.error?.errors?.[0]?.name || body.error?.data?.type || body.error?.name || '';
    if (/InvalidUser|DbUnavailable|Session/i.test(name) || /credentials/i.test(body.error.message || '')) {
      throw new AuthError('sessão MyGeotab expirada ou inválida');
    }
    throw new AuthError('falha ao consultar o MyGeotab', 502);
  }
  return body.result;
}

const sessionKey = (session) => `${session.server}|${session.database}|${session.userName}|${session.sessionId}`;

export async function validateSession(session, fetcher = fetch, now = Date.now()) {
  const key = sessionKey(session);
  const cached = sessions.get(key);
  if (cached && cached.expires > now) return cached.user;
  const users = await geotabCall(session, 'Get', {
    typeName: 'User', search: { name: session.userName }, resultsLimit: 1, propertySelector: { fields: ['id', 'name'] }
  }, fetcher);
  if (!Array.isArray(users) || users.length === 0) throw new AuthError('usuário MyGeotab não encontrado');
  const user = { id: users[0].id, name: users[0].name };
  sessions.set(key, { user, expires: now + SESSION_TTL_MS });
  if (sessions.size > 500) sessions.delete(sessions.keys().next().value);
  return user;
}

/**
 * Lê os vínculos câmera→veículo (AddInData) com a sessão do usuário e mantém apenas os veículos
 * que o próprio MyGeotab devolve para ele. O resultado é o conjunto de deviceCodes permitidos.
 */
export async function allowedDeviceCodes(session, addInDataId, fetcher = fetch, now = Date.now()) {
  const key = sessionKey(session);
  const cached = pairings.get(key);
  if (cached && cached.expires > now) return cached.codes;
  const records = await geotabCall(session, 'Get', {
    typeName: 'AddInData', search: { addInId: addInDataId, whereClause: 'type = "hikPairing"' }
  }, fetcher);
  const links = (Array.isArray(records) ? records : [])
    .map((record) => record.details || {})
    .filter((details) => details.type === 'hikPairing' && details.deviceCode && details.geotabDeviceId);
  const codes = new Set();
  if (links.length > 0) {
    const calls = links.map((link) => ['Get', { typeName: 'Device', search: { id: link.geotabDeviceId }, resultsLimit: 1, propertySelector: { fields: ['id'] } }]);
    const results = await geotabCall(session, 'ExecuteMultiCall', {
      calls: calls.map(([method, params]) => ({ method, params }))
    }, fetcher);
    links.forEach((link, index) => {
      if (Array.isArray(results?.[index]) && results[index].length > 0) codes.add(String(link.deviceCode));
    });
  }
  pairings.set(key, { codes, expires: now + PAIRING_TTL_MS });
  if (pairings.size > 500) pairings.delete(pairings.keys().next().value);
  return codes;
}

export function invalidatePairings(session) {
  pairings.delete(sessionKey(session));
}

export function resetAuthCaches() {
  sessions.clear();
  pairings.clear();
}
