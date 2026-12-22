// Assinatura POP HMAC-SHA1 da HAT-Cloud (Web Crypto: funciona no Worker e no Node 18+).

const encoder = new TextEncoder();

/** Encoding especial do fornecedor: equivale ao URLEncoder Java + `*`→%2A, `+`→%20, `%7E`→`~`. */
export function specialUrlEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%7E/gi, '~');
}

export function buildCanonicalQuery(params) {
  return Object.keys(params)
    .filter((key) => key !== 'Signature' && params[key] !== undefined && params[key] !== null)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((key) => `${specialUrlEncode(key)}=${specialUrlEncode(params[key])}`)
    .join('&');
}

export function buildStringToSign(method, params) {
  return `${String(method).toUpperCase()}&${specialUrlEncode('/')}&${specialUrlEncode(buildCanonicalQuery(params))}`;
}

function toBase64(buffer) {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function hmacBase64(algorithm, secret, message) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: algorithm }, false, ['sign']);
  return toBase64(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

export function calculateSignature(accessSecret, method, params) {
  if (!accessSecret) throw new TypeError('accessSecret é obrigatório');
  return hmacBase64('SHA-1', `${accessSecret}&`, buildStringToSign(method, params));
}

/** Monta a URL assinada. Cada chamada gera nonce e timestamp novos (nunca reutilizar em retry). */
export async function buildSignedUrl({ endpoint, accessKey, accessSecret, method, path, query }) {
  const params = {
    AccessKey: accessKey,
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: crypto.randomUUID(),
    Timestamp: String(Date.now()),
    RegionId: 'cn-hangzhou',
    Version: '2.1.0',
    ...query
  };
  const signature = await calculateSignature(accessSecret, method, params);
  return `${endpoint}${path}?${buildCanonicalQuery(params)}&Signature=${specialUrlEncode(signature)}`;
}
