// Controle de taxa e cache para respeitar o limite de requisições da HAT-Cloud.
// Estado por isolate do Worker: o limite global é aproximado; o front-end também espaça chamadas.

export class RateLimitError extends Error {
  constructor(message, retryAfterSeconds) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfterSeconds;
  }
}

/** Balde de fichas com fila curta: espera até `maxWaitMs` por uma ficha antes de recusar. */
export class TokenBucket {
  constructor({ capacity, refillPerSecond, maxWaitMs, now = () => Date.now(), sleep }) {
    this.capacity = capacity;
    this.tokens = capacity;
    this.refillPerSecond = refillPerSecond;
    this.maxWaitMs = maxWaitMs;
    this.now = now;
    this.updated = now();
    this.sleep = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  refill() {
    const current = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((current - this.updated) / 1000) * this.refillPerSecond);
    this.updated = current;
  }

  async take() {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return;
    }
    const waitMs = Math.ceil(((1 - this.tokens) / this.refillPerSecond) * 1000);
    if (waitMs > this.maxWaitMs) throw new RateLimitError('limite de requisições da HAT-Cloud atingido', Math.ceil(waitMs / 1000));
    this.tokens -= 1;
    await this.sleep(waitMs);
  }
}

/** Janela deslizante por chave (usuário, operação). */
export class WindowLimiter {
  constructor({ limit, windowMs, now = () => Date.now() }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }

  check(key) {
    const current = this.now();
    const list = (this.hits.get(key) || []).filter((time) => current - time < this.windowMs);
    if (list.length >= this.limit) {
      const retryAfter = Math.ceil((this.windowMs - (current - list[0])) / 1000);
      this.hits.set(key, list);
      throw new RateLimitError('muitas requisições; aguarde antes de tentar novamente', retryAfter);
    }
    list.push(current);
    this.hits.set(key, list);
    if (this.hits.size > 2000) this.hits.delete(this.hits.keys().next().value);
  }
}

/** Cache TTL com deduplicação de chamadas simultâneas (single-flight). */
export class TtlCache {
  constructor({ maxEntries = 1000, now = () => Date.now() } = {}) {
    this.maxEntries = maxEntries;
    this.now = now;
    this.entries = new Map();
    this.inflight = new Map();
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expires <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value, ttlSeconds) {
    if (!ttlSeconds) return;
    this.entries.set(key, { value, expires: this.now() + ttlSeconds * 1000 });
    if (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value);
  }

  async wrap(key, ttlSeconds, producer) {
    const cached = this.get(key);
    if (cached !== undefined) return { value: cached, cached: true };
    if (this.inflight.has(key)) return { value: await this.inflight.get(key), cached: true };
    const promise = (async () => {
      const value = await producer();
      if (value && value.cacheable !== false) this.set(key, value, ttlSeconds);
      return value;
    })();
    this.inflight.set(key, promise);
    try {
      return { value: await promise, cached: false };
    } finally {
      this.inflight.delete(key);
    }
  }
}
