import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { resetAuthCaches } from '../proxy/src/auth.js';
import { TokenBucket, TtlCache, WindowLimiter } from '../proxy/src/limits.js';
import { resolveOperation } from '../proxy/src/operations.js';
import { buildCanonicalQuery, buildStringToSign, calculateSignature, specialUrlEncode } from '../proxy/src/signature.js';
import { createHandler, isOriginAllowed, mapBusinessStatus } from '../proxy/src/worker.js';

const ENV = { HAT_ACCESS_KEY: 'key-test', HAT_ACCESS_SECRET: 'secret-test', ALLOWED_DATABASES: 'logos_interna' };
const SESSION = JSON.stringify({ database: 'logos_interna', userName: 'user@example.com', sessionId: 's1', server: 'my.geotab.com' });
const DEVICE = '16173306957';

test('encoding especial segue o URLEncoder Java do fornecedor', () => {
  assert.equal(specialUrlEncode("a b*c~d!e'f(g)h"), 'a%20b%2Ac~d%21e%27f%28g%29h');
  assert.equal(specialUrlEncode('2026-12-22 10:00:00'), '2026-12-22%2010%3A00%3A00');
  assert.equal(specialUrlEncode('["1"]'), '%5B%221%22%5D');
});

test('query canônica ordena por ASCII, ignora Signature e não muta a entrada', () => {
  const params = { deviceCode: '1', AccessKey: 'k', Signature: 'x', Version: '2.1.0' };
  assert.equal(buildCanonicalQuery(params), 'AccessKey=k&Version=2.1.0&deviceCode=1');
  assert.equal(params.Signature, 'x');
});

test('assinatura confere com HMAC-SHA1 independente (Node crypto)', async () => {
  const params = { AccessKey: 'k', SignatureMethod: 'HMAC-SHA1', SignatureNonce: 'n', Timestamp: '1', RegionId: 'cn-hangzhou', Version: '2.1.0', deviceCode: DEVICE };
  const expected = createHmac('sha1', 'segredo&').update(buildStringToSign('GET', params)).digest('base64');
  assert.equal(await calculateSignature('segredo', 'get', params), expected);
});

test('operações rejeitam caminhos fora do catálogo e parâmetros inválidos', () => {
  assert.throws(() => resolveOperation('device.delete', { deviceCode: DEVICE }), /não permitida/);
  assert.throws(() => resolveOperation('__proto__', {}), /não permitida/);
  assert.throws(() => resolveOperation('gps.latest', { deviceCode: 'abc' }), /deviceCode inválido/);
  assert.throws(() => resolveOperation('alarms.list', { deviceCode: DEVICE, startTime: '2026-12-01 00:00:00', endTime: '2026-12-09 00:00:00' }), /7 dia/);
  assert.throws(() => resolveOperation('alarms.attach', { deviceCode: DEVICE, alarmSign: '99999999999-1-0-0' }), /alarmSign/);
  assert.throws(() => resolveOperation('text.send', { deviceCode: DEVICE, textMessage: '' }), /mensagem/);
});

test('operações montam parâmetros de negócio esperados pela HAT-Cloud', () => {
  const status = resolveOperation('devices.status', { deviceCodeList: [DEVICE, DEVICE] });
  assert.deepEqual(status.devices, [DEVICE]);
  assert.equal(status.query.deviceCodeList, `["${DEVICE}"]`);
  const live = resolveOperation('live.url', { deviceCode: DEVICE, channelNo: 2 });
  assert.deepEqual(live.query, { deviceCode: DEVICE, channelNo: '2', streamType: '1', streamProtocol: '2' });
  const alarms = resolveOperation('alarms.list', { deviceCode: DEVICE, startTime: '2026-12-16 00:00:00', endTime: '2026-12-22 23:59:59' });
  assert.equal(alarms.query.utc, '1');
  assert.equal(alarms.query.pageSize, '100');
});

test('playback multicanal do evento: até 4 canais, HLS e codificação por canal validada', () => {
  const base = { deviceCode: DEVICE, startTime: '2026-12-22 09:30:00', endTime: '2026-12-22 09:30:30' };
  const enc = { audioEncoderType: 7, audioNum: 1, audioSamplingRate: 0, audioBitWidth: 1, videoEncoderType: 98 };
  const batch = resolveOperation('playback.batch', { ...base, channelNoList: [1, 2], chEncodingList: [{ channelNo: 1, ...enc }, { channelNo: 2, ...enc }] });
  assert.equal(batch.query.channelNoList, '[1,2]');
  assert.equal(batch.query.streamProtocol, '2');
  assert.deepEqual(JSON.parse(batch.query.chEncodingList)[1], { channelNo: 2, ...enc });
  assert.equal(resolveOperation('playback.batch', { ...base, channelNoList: [3] }).query.chEncodingList, undefined);
  assert.throws(() => resolveOperation('playback.batch', { ...base, channelNoList: [1, 2, 3, 4, 5] }), /até 4/);
  assert.throws(() => resolveOperation('playback.batch', { ...base, channelNoList: [1], chEncodingList: [{ channelNo: 2, ...enc }] }), /fora de channelNoList/);
  assert.throws(() => resolveOperation('playback.batch', { ...base, endTime: '2026-12-24 09:30:30', channelNoList: [1] }), /dia/);
});

test('origens: GitHub Pages e domínios geotab.com', () => {
  assert.ok(isOriginAllowed('https://my.geotab.com', []));
  assert.ok(isOriginAllowed('https://my1234.geotab.com', []));
  assert.ok(isOriginAllowed('https://marcofilho433.github.io', ['https://marcofilho433.github.io']));
  assert.ok(!isOriginAllowed('https://geotab.com.evil.io', []));
  assert.ok(!isOriginAllowed('http://my.geotab.com', []));
});

test('status de negócio vira HTTP coerente', () => {
  assert.equal(mapBusinessStatus(2), 422);
  assert.equal(mapBusinessStatus(3), 403);
  assert.equal(mapBusinessStatus(4), 409);
  assert.equal(mapBusinessStatus(1), 502);
});

test('limites: balde de fichas, janela por usuário e cache single-flight', async () => {
  let clock = 0;
  const slept = [];
  const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 1, maxWaitMs: 1500, now: () => clock, sleep: async (ms) => { slept.push(ms); } });
  await bucket.take();
  await bucket.take();
  await bucket.take();
  assert.deepEqual(slept, [1000]);
  await assert.rejects(() => bucket.take(), /limite/);

  const limiter = new WindowLimiter({ limit: 2, windowMs: 1000, now: () => clock });
  limiter.check('u');
  limiter.check('u');
  assert.throws(() => limiter.check('u'), /muitas/);
  clock = 1001;
  limiter.check('u');

  const cache = new TtlCache({ now: () => clock });
  let calls = 0;
  const producer = async () => { calls += 1; return { data: calls }; };
  const [first, second] = await Promise.all([cache.wrap('k', 10, producer), cache.wrap('k', 10, producer)]);
  assert.equal(calls, 1);
  assert.equal(first.value.data, 1);
  assert.equal(second.cached, true);
});

const hikDevice = (id, value) => ({ id, customProperties: [
  { property: { name: 'ID Hikvision', propertyType: 'String' }, ...(value === undefined ? {} : { value }) },
  { property: { name: 'Veiculo refrigerado', propertyType: 'Boolean' }, value: 'true' }
] });

function mockFetch({ visible = true, hat, devices } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url).startsWith('https://my.geotab.com/apiv1')) {
      const body = JSON.parse(init.body);
      if (body.params.credentials.sessionId !== 's1') return Response.json({ error: { message: 'Incorrect login credentials', errors: [{ name: 'InvalidUserException' }] } });
      if (body.method === 'Get' && body.params.typeName === 'User') return Response.json({ result: [{ id: 'u1', name: 'user@example.com' }] });
      if (body.method === 'Get' && body.params.typeName === 'Device') {
        assert.ok(body.params.propertySelector.fields.includes('customProperties'));
        // O MyGeotab só devolve os ativos visíveis à sessão; "visible: false" simula ativo fora dos grupos do usuário.
        return Response.json({ result: visible ? (devices || [hikDevice('b1', DEVICE), hikDevice('b2')]) : [hikDevice('b2')] });
      }
      if (body.method === 'Get' && body.params.typeName === 'AddInData') {
        // Vínculo antigo em AddInData não pode liberar câmera.
        return Response.json({ result: [{ details: { type: 'hikPairing', deviceCode: '22222222222', vehicleId: 'b2' } }] });
      }
      return Response.json({ error: { message: 'unexpected' } });
    }
    return hat(String(url), init);
  };
  return { fetcher, calls };
}

const call = (handle, operation, params, session = SESSION, origin = 'https://marcofilho433.github.io') => handle(new Request('https://proxy.test/api/call', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-MyGeotab-Session': session, Origin: origin },
  body: JSON.stringify({ operation, params })
}), ENV);

test('proxy assina, consulta a HAT e aplica cache em leituras', async () => {
  resetAuthCaches();
  let hatCalls = 0;
  const { fetcher } = mockFetch({
    hat: async (url) => {
      hatCalls += 1;
      const parsed = new URL(url);
      assert.equal(parsed.pathname, '/v2/gps/latest');
      assert.equal(parsed.searchParams.get('AccessKey'), 'key-test');
      assert.ok(parsed.searchParams.get('Signature'));
      return Response.json({ status: 0, data: { latitude: -25.39, longitude: -49.24 } });
    }
  });
  const handle = createHandler({ fetcher, sleep: async () => {} });
  const first = await call(handle, 'gps.latest', { deviceCode: DEVICE });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('Access-Control-Allow-Origin'), 'https://marcofilho433.github.io');
  const body = await first.json();
  assert.equal(body.ok, true);
  assert.equal(body.data.latitude, -25.39);
  const second = await (await call(handle, 'gps.latest', { deviceCode: DEVICE })).json();
  assert.equal(second.cached, true);
  assert.equal(hatCalls, 1);
});

test('proxy recusa sessão inválida, base não autorizada, origem externa e câmera não vinculada', async () => {
  resetAuthCaches();
  const hat = async () => Response.json({ status: 0, data: {} });
  const handle = createHandler({ fetcher: mockFetch({ hat }).fetcher, sleep: async () => {} });
  assert.equal((await call(handle, 'gps.latest', { deviceCode: DEVICE }, JSON.stringify({ database: 'logos_interna', userName: 'x', sessionId: 'bad' }))).status, 401);
  assert.equal((await call(handle, 'gps.latest', { deviceCode: DEVICE }, JSON.stringify({ database: 'outra_base', userName: 'x', sessionId: 's1' }))).status, 403);
  assert.equal((await call(handle, 'gps.latest', { deviceCode: DEVICE }, SESSION, 'https://evil.example')).status, 403);
  assert.equal((await call(handle, 'gps.latest', { deviceCode: '11111111111' })).status, 403);

  resetAuthCaches();
  const hidden = createHandler({ fetcher: mockFetch({ hat, visible: false }).fetcher, sleep: async () => {} });
  assert.equal((await call(hidden, 'gps.latest', { deviceCode: DEVICE })).status, 403);
});

test('erro de negócio da HAT não é tratado como sucesso nem cacheado', async () => {
  resetAuthCaches();
  let hatCalls = 0;
  const handle = createHandler({
    fetcher: mockFetch({ hat: async () => { hatCalls += 1; return Response.json({ status: 4, msg: 'device_offline' }); } }).fetcher,
    sleep: async () => {}
  });
  const response = await call(handle, 'gps.latest', { deviceCode: DEVICE });
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.deepEqual(body.error, { kind: 'business', code: 4, message: 'device_offline' });
  await call(handle, 'gps.latest', { deviceCode: DEVICE });
  assert.equal(hatCalls, 2);
});

test('tarefa de download emite token e exige o mesmo token na consulta', async () => {
  resetAuthCaches();
  const handle = createHandler({
    fetcher: mockFetch({
      hat: async (url) => {
        const path = new URL(url).pathname;
        if (path === '/v2/download/create/') return Response.json({ status: 0, data: 'upload_123' });
        return Response.json({ status: 0, data: { downloadStatus: 1, downloadUrlList: ['https://x/y.mp4'] } });
      }
    }).fetcher,
    sleep: async () => {}
  });
  const created = await (await call(handle, 'download.create', {
    deviceCode: DEVICE, productKey: '808_D_SUB_x', channelNo: 1, startTime: '2026-12-22 07:00:00', endTime: '2026-12-22 07:05:00'
  })).json();
  assert.equal(created.data.taskId, 'upload_123');
  assert.ok(created.data.taskToken.length >= 16);
  assert.equal((await call(handle, 'download.query', { deviceCode: DEVICE, taskId: 'upload_123', taskToken: 'forjado' })).status, 403);
  const queried = await (await call(handle, 'download.query', { deviceCode: DEVICE, taskId: 'upload_123', taskToken: created.data.taskToken })).json();
  assert.equal(queried.data.downloadStatus, 1);
});

test('anexos de alarme recebem URL de download resolvida no servidor', async () => {
  resetAuthCaches();
  const handle = createHandler({
    fetcher: mockFetch({
      hat: async (url) => {
        const parsed = new URL(url);
        if (parsed.pathname === '/v2/alarm/attach') return Response.json({ status: 0, data: [{ fileName: 'a.jpg', type: 0, url: 'a.jpg' }] });
        assert.equal(parsed.searchParams.get('fileName'), 'a.jpg');
        return Response.json({ status: 0, data: 'https://oss.example/a.jpg?Expires=1' });
      }
    }).fetcher,
    sleep: async () => {}
  });
  const body = await (await call(handle, 'alarms.attach', { deviceCode: DEVICE, alarmSign: `${DEVICE}-261221141512-0-0-5532` })).json();
  assert.equal(body.data[0].downloadUrl, 'https://oss.example/a.jpg?Expires=1');
});

test('limite de GPS da HAT: espaça chamadas e repete após maximum_of_1_gps_requests_within_3_seconds', async () => {
  resetAuthCaches();
  let clock = 1_000_000;
  const slept = [];
  let hatCalls = 0;
  const handle = createHandler({
    now: () => clock,
    sleep: async (ms) => { slept.push(ms); clock += ms; },
    fetcher: mockFetch({
      hat: async () => {
        hatCalls += 1;
        return hatCalls === 1
          ? Response.json({ status: 2, msg: 'maximum_of_1_gps_requests_within_3_seconds' })
          : Response.json({ status: 0, data: { latitude: 25.39 } });
      }
    }).fetcher
  });
  const response = await call(handle, 'gps.latest', { deviceCode: DEVICE });
  assert.equal(response.status, 200);
  assert.equal(hatCalls, 2);
  assert.ok(slept.some((ms) => ms >= 3000), 'deve aguardar a janela de 3 s antes de repetir');
});

test('ID Hikvision: lista da conta é filtrada e vínculo em AddInData não libera câmera', async () => {
  resetAuthCaches();
  const handle = createHandler({
    fetcher: mockFetch({
      devices: [hikDevice('b1', ` ${DEVICE} `), hikDevice('b2'), hikDevice('b3', 'texto-invalido')],
      hat: async () => Response.json({ status: 0, data: { totalPages: 1, totalRecords: 3, results: [
        { terminalID: DEVICE }, { terminalID: '22222222222' }, { terminalID: '33333333333' }
      ] } })
    }).fetcher,
    sleep: async () => {}
  });
  const list = await (await call(handle, 'devices.list', { pageNo: 1, pageSize: 200 })).json();
  assert.deepEqual(list.data.results.map((item) => item.terminalID), [DEVICE]);
  assert.equal(list.data.totalRecords, 1);
  assert.equal((await call(handle, 'gps.latest', { deviceCode: '22222222222' })).status, 403);
  assert.equal((await call(handle, 'drivers.list', {})).status, 400);
  assert.equal((await call(handle, 'groups.tree', {})).status, 400);
});
