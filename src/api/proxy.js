// Cliente do proxy HAT-Cloud. Autentica com a sessão do MyGeotab, enfileira chamadas para respeitar
// o limite de requisições e traduz falhas para mensagens de negócio em pt-BR.

export const DEFAULT_PROXY_URL = 'https://hikvision-mygeotab-proxy.mercado-livre-discord.workers.dev';

const BUSINESS_MESSAGES = {
  device_offline: 'Câmera offline no momento.',
  device_sleep: 'Câmera em dormência (veículo desligado). Tente quando a ignição estiver ligada.',
  device_unsupported: 'Recurso não suportado por este equipamento.',
  device_access_denied: 'A conta HAT-Cloud não tem acesso a esta câmera.',
  get_preview_url_failed: 'A câmera não liberou o vídeo ao vivo.',
  get_record_url_failed: 'A câmera não liberou a reprodução da gravação.',
  get_video_list_failed: 'A câmera não retornou a lista de gravações.',
  request_timeout: 'A câmera demorou a responder.',
  service_unavailable: 'Serviço HAT-Cloud indisponível.',
  server_error: 'Erro no servidor de mídia HAT-Cloud.',
  send_text_msg_failed: 'A mensagem não foi entregue ao dispositivo.',
  send_text_msg_timeout: 'Tempo esgotado ao enviar a mensagem.',
  end_time_cannot_later_than_7_days_from_start_time: 'O período máximo é de 7 dias.',
  query_flow_date_exceed_2_months: 'O período máximo de consumo mensal é de 2 meses.',
  param_illegal: 'Parâmetro recusado pela HAT-Cloud.',
  no_this_task: 'Tarefa de download não encontrada.',
  maximum_of_1_gps_requests_within_3_seconds: 'Limite da HAT-Cloud: 1 consulta de GPS a cada 3 s. Tente novamente em instantes.'
};

export class ProxyError extends Error {
  constructor({ kind, code, message, status, retryAfter }) {
    super(BUSINESS_MESSAGES[message] || message || 'Falha na comunicação com o proxy.');
    this.name = 'ProxyError';
    this.kind = kind;
    this.code = code;
    this.status = status;
    this.raw = message;
    this.retryAfter = retryAfter;
  }
}

export class CancelledError extends Error {
  constructor() {
    super('cancelado');
    this.name = 'CancelledError';
  }
}

function getSession(api, forceNew = false) {
  return new Promise((resolve, reject) => {
    try {
      api.getSession((credentials, server) => {
        if (!credentials?.sessionId) {
          reject(new ProxyError({ kind: 'auth', message: 'Sessão MyGeotab indisponível.' }));
          return;
        }
        resolve({
          database: credentials.database,
          userName: credentials.userName,
          sessionId: credentials.sessionId,
          server: server || credentials.server || globalThis.location?.hostname || 'my.geotab.com'
        });
      }, forceNew);
    } catch (error) {
      reject(error);
    }
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createProxyClient({ baseUrl = DEFAULT_PROXY_URL, concurrency = 2, minGapMs = 250, fetcher } = {}) {
  let api = null;
  let session = null;
  let generation = 0;
  let active = 0;
  let lastStart = 0;
  const queue = [];
  const doFetch = fetcher || ((...args) => globalThis.fetch(...args));

  const pump = () => {
    while (active < concurrency && queue.length > 0) {
      const job = queue.shift();
      if (job.generation !== generation) {
        job.reject(new CancelledError());
        continue;
      }
      active += 1;
      const delay = Math.max(0, lastStart + minGapMs - Date.now());
      lastStart = Date.now() + delay;
      wait(delay).then(job.run).then(job.resolve, job.reject).finally(() => {
        active -= 1;
        pump();
      });
    }
  };

  const enqueue = (run) => new Promise((resolve, reject) => {
    queue.push({ run, resolve, reject, generation });
    pump();
  });

  async function post(path, body, retryAuth = true) {
    if (!api) throw new ProxyError({ kind: 'auth', message: 'API MyGeotab não inicializada.' });
    session = session || await getSession(api);
    let response;
    try {
      response = await doFetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-MyGeotab-Session': JSON.stringify(session) },
        body: JSON.stringify(body)
      });
    } catch {
      throw new ProxyError({ kind: 'network', message: 'Não foi possível contatar o serviço de vídeo. Verifique a conexão e tente novamente.' });
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      throw new ProxyError({ kind: 'upstream', status: response.status, message: `Proxy respondeu HTTP ${response.status}.` });
    }
    if (response.status === 401 && retryAuth) {
      session = await getSession(api, true);
      return post(path, body, false);
    }
    if (!response.ok || payload?.ok === false) {
      throw new ProxyError({ ...(payload?.error || {}), status: response.status });
    }
    return payload;
  }

  return {
    setApi(nextApi) {
      if (nextApi !== api) session = null;
      api = nextApi;
    },
    /** Cancela tudo que ainda está na fila (usado no blur do add-in). */
    cancelPending() {
      generation += 1;
      while (queue.length) queue.shift().reject(new CancelledError());
    },
    async call(operation, params = {}) {
      const jobGeneration = generation;
      const attempt = async () => {
        if (jobGeneration !== generation) throw new CancelledError();
        return post('/api/call', { operation, params });
      };
      try {
        return (await enqueue(attempt)).data;
      } catch (error) {
        if (error instanceof ProxyError && error.kind === 'rate_limit' && (error.retryAfter || 5) <= 15) {
          await wait((error.retryAfter || 5) * 1000);
          if (jobGeneration !== generation) throw new CancelledError();
          return (await enqueue(attempt)).data;
        }
        throw error;
      }
    },
    refreshPairings() {
      return enqueue(() => post('/api/pairings/refresh', {})).catch(() => null);
    }
  };
}

export const isCancelled = (error) => error instanceof CancelledError;
