// Catálogo fechado de operações expostas ao add-in. O front-end nunca informa caminho, método ou
// parâmetros de sistema: só o nome da operação e parâmetros de negócio, validados aqui.
// Operações destrutivas da HAT-Cloud (cadastro/remoção de dispositivos, corte de combustível,
// firmware, configuração remota etc.) ficam fora de propósito.

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

const DEVICE_CODE = /^\d{6,12}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const TASK_ID = /^[\w-]{3,80}$/;
const PRODUCT_KEY = /^[\w-]{3,80}$/;

function fail(message) {
  throw new ValidationError(message);
}

export function deviceCode(value, name = 'deviceCode') {
  const text = String(value ?? '').trim();
  if (!DEVICE_CODE.test(text)) fail(`${name} inválido`);
  return text;
}

function dateTime(value, name) {
  const text = String(value ?? '').trim();
  if (!DATE_TIME.test(text) || Number.isNaN(parseLocal(text))) fail(`${name} deve usar yyyy-MM-dd HH:mm:ss`);
  return text;
}

function parseLocal(text) {
  const [day, time] = text.split(' ');
  return Date.parse(`${day}T${time}Z`);
}

function int(value, name, min, max, fallback) {
  if (value === undefined || value === null || value === '') {
    if (fallback === undefined) fail(`${name} é obrigatório`);
    return String(fallback);
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) fail(`${name} fora do intervalo ${min}-${max}`);
  return String(number);
}

function optionalInt(value, name, min, max) {
  return value === undefined || value === null || value === '' ? undefined : int(value, name, min, max);
}

function period(params, maxDays) {
  const startTime = dateTime(params.startTime, 'startTime');
  const endTime = dateTime(params.endTime, 'endTime');
  const span = parseLocal(endTime) - parseLocal(startTime);
  if (span < 0) fail('endTime deve ser posterior a startTime');
  if (span > maxDays * 86_400_000) fail(`período máximo de ${maxDays} dia(s)`);
  return { startTime, endTime };
}

function channelList(value, name = 'channelNoList') {
  const list = Array.isArray(value) ? value : [];
  if (list.length === 0 || list.length > 16) fail(`${name} deve ter de 1 a 16 canais`);
  return JSON.stringify(list.map((channel) => Number(int(channel, 'canal', 0, 32))));
}

// Lista de codificação por canal exigida pelo playback multicanal quando videoList traz avEncoding.
function channelEncodings(value, channels) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!Array.isArray(value) || value.length > channels.length) fail('chEncodingList inválido');
  const fields = ['audioEncoderType', 'audioNum', 'audioSamplingRate', 'audioBitWidth', 'videoEncoderType'];
  return JSON.stringify(value.map((item) => {
    const channelNo = Number(int(item?.channelNo, 'channelNo', 0, 32));
    if (!channels.includes(channelNo)) fail('chEncodingList contém canal fora de channelNoList');
    const entry = { channelNo };
    for (const field of fields) entry[field] = Number(int(item[field], field, 0, 255));
    return entry;
  }));
}

function avEncoding(params) {
  const fields = ['audioEncoderType', 'audioNum', 'audioSamplingRate', 'audioBitWidth', 'videoEncoderType'];
  const result = {};
  for (const field of fields) {
    const parsed = optionalInt(params[field], field, 0, 255);
    if (parsed !== undefined) result[field] = parsed;
  }
  return result;
}

const pagination = (params, maxSize) => ({
  pageNo: int(params.pageNo, 'pageNo', 1, 100_000, 1),
  pageSize: int(params.pageSize, 'pageSize', 1, maxSize, Math.min(100, maxSize))
});

const utcFlag = (params) => (params.utc === 0 || params.utc === '0' ? '0' : '1');

/**
 * scope:
 *  - filtered: lista da conta HAT-Cloud; o resultado é filtrado no servidor para conter só as câmeras
 *    presentes no "ID Hikvision" de ativos visíveis ao usuário (a conta é compartilhada entre clientes).
 *  - device/devices: exige que o deviceCode esteja no "ID Hikvision" de um ativo visível ao usuário.
 * Listagens de conta sem filtro por câmera (motoristas, grupos) não existem: expõem dados de outros clientes.
 * kind: read (cacheável, com retry) | action (sem cache, limite mais estrito).
 */
export const OPERATIONS = {
  'devices.list': {
    scope: 'filtered', kind: 'read', ttl: 60, method: 'GET', path: '/v2/device/list/',
    build: (p) => pagination(p, 200)
  },
  'devices.status': {
    scope: 'devices', kind: 'read', ttl: 15, method: 'GET', path: '/v2/device/status/',
    devices: (p) => {
      const list = Array.isArray(p.deviceCodeList) ? p.deviceCodeList : [];
      if (list.length === 0 || list.length > 100) fail('deviceCodeList deve ter de 1 a 100 itens');
      return [...new Set(list.map((code) => deviceCode(code)))];
    },
    build: (p, devices) => ({ deviceCodeList: JSON.stringify(devices) })
  },
  'device.detail': {
    scope: 'device', kind: 'read', ttl: 300, method: 'GET', path: '/v2/device/query',
    build: (p) => ({ terminalID: deviceCode(p.deviceCode) })
  },
  'car.detail': {
    scope: 'device', kind: 'read', ttl: 300, method: 'GET', path: '/v2/car/query',
    build: (p) => ({ terminalID: deviceCode(p.deviceCode) })
  },
  'gps.latest': {
    scope: 'device', kind: 'read', ttl: 10, method: 'GET', path: '/v2/gps/latest',
    build: (p) => ({ deviceCode: deviceCode(p.deviceCode) })
  },
  'gps.list': {
    scope: 'device', kind: 'read', ttl: 60, method: 'GET', path: '/v2/gps/list/',
    build: (p) => ({
      deviceCode: deviceCode(p.deviceCode), ...period(p, 1), utc: utcFlag(p),
      filterInvalidGps: p.filterInvalidGps === false ? 'false' : 'true', ...pagination({ ...p, pageSize: p.pageSize ?? 1000 }, 1000)
    })
  },
  'alarms.list': {
    scope: 'device', kind: 'read', ttl: 30, method: 'GET', path: '/v2/alarm/list',
    build: (p) => ({ deviceCode: deviceCode(p.deviceCode), ...period(p, 7), utc: utcFlag(p), ...pagination(p, 100) })
  },
  'alarms.attach': {
    scope: 'device', kind: 'read', ttl: 300, method: 'GET', path: '/v2/alarm/attach', resolveMedia: true,
    build: (p) => {
      const code = deviceCode(p.deviceCode);
      const alarmSign = String(p.alarmSign ?? '');
      if (!/^[\w-]{5,100}$/.test(alarmSign) || !alarmSign.startsWith(`${code}-`)) fail('alarmSign inválido para o dispositivo');
      return { deviceCode: code, alarmSign };
    }
  },
  'video.list': {
    scope: 'device', kind: 'read', ttl: 30, method: 'GET', path: '/v2/device/videoList/',
    build: (p) => ({
      deviceCode: deviceCode(p.deviceCode), ...period(p, 1),
      channelNo: int(p.channelNo, 'channelNo', 0, 32, 1),
      streamType: int(p.streamType, 'streamType', 0, 1, 1),
      storeType: int(p.storeType, 'storeType', 0, 2, 0)
    })
  },
  'flow.day': {
    scope: 'device', kind: 'read', ttl: 600, method: 'GET', path: '/v2/device/queryDayFlow',
    build: (p) => {
      if (!DAY.test(p.startDay ?? '') || !DAY.test(p.endDay ?? '')) fail('startDay/endDay devem usar yyyy-MM-dd');
      return { deviceCode: deviceCode(p.deviceCode), startDay: p.startDay, endDay: p.endDay };
    }
  },
  'flow.month': {
    scope: 'device', kind: 'read', ttl: 3600, method: 'GET', path: '/v2/device/queryMonthFlow',
    build: (p) => {
      if (!MONTH.test(p.startMonth ?? '') || !MONTH.test(p.endMonth ?? '')) fail('startMonth/endMonth devem usar yyyy-MM');
      return { deviceCode: deviceCode(p.deviceCode), startMonth: p.startMonth, endMonth: p.endMonth };
    }
  },
  'flow.detail': {
    scope: 'device', kind: 'read', ttl: 300, method: 'GET', path: '/v2/flow/detail',
    build: (p) => ({ deviceCode: deviceCode(p.deviceCode), ...period(p, 7), ...pagination(p, 100) })
  },
  'face.info': {
    scope: 'device', kind: 'read', ttl: 300, method: 'GET', path: '/v2/device/queryFaceInfo',
    build: (p) => ({ deviceCode: deviceCode(p.deviceCode) })
  },
  'live.url': {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/device/preview',
    build: (p) => ({
      deviceCode: deviceCode(p.deviceCode), channelNo: int(p.channelNo, 'channelNo', 0, 32, 1),
      streamType: int(p.streamType, 'streamType', 0, 1, 1), streamProtocol: '2'
    })
  },
  'live.urls': {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/device/previewBatchChannel',
    build: (p) => ({
      deviceCode: deviceCode(p.deviceCode), channelNoList: channelList(p.channelNoList),
      streamType: int(p.streamType, 'streamType', 0, 1, 1), streamProtocol: '2'
    })
  },
  'playback.url': {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/device/videoReplay/',
    build: (p) => ({
      deviceCode: deviceCode(p.deviceCode), ...period(p, 1),
      fileSize: int(p.fileSize, 'fileSize', 0, Number.MAX_SAFE_INTEGER),
      channelNo: int(p.channelNo, 'channelNo', 0, 32, 1),
      streamType: int(p.streamType, 'streamType', 0, 1, 0),
      storeType: int(p.storeType, 'storeType', 0, 2, 1),
      streamProtocol: '2', ...avEncoding(p)
    })
  },
  'playback.batch': {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/device/videoReplayBatchChannel',
    build: (p) => {
      const channels = JSON.parse(channelList(p.channelNoList));
      if (channels.length > 4) fail('playback multicanal aceita até 4 canais por vez');
      const encodings = channelEncodings(p.chEncodingList, channels);
      return {
        deviceCode: deviceCode(p.deviceCode), ...period(p, 1), channelNoList: JSON.stringify(channels),
        streamType: int(p.streamType, 'streamType', 0, 1, 1),
        storeType: int(p.storeType, 'storeType', 0, 2, 0),
        streamProtocol: '2', ...(encodings ? { chEncodingList: encodings } : {})
      };
    }
  },
  capture: {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/device/capture', timeoutMs: 35_000,
    build: (p) => ({
      deviceCode: deviceCode(p.deviceCode), channelNo: int(p.channelNo, 'channelNo', 1, 32, 1),
      resolution: int(p.resolution, 'resolution', 1, 4, 2), quality: int(p.quality, 'quality', 1, 10, 3)
    })
  },
  'download.create': {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/download/create/', taskToken: 'issue',
    build: (p) => {
      if (!PRODUCT_KEY.test(p.productKey ?? '')) fail('productKey inválido');
      return {
        terminalID: deviceCode(p.deviceCode), productKey: p.productKey, channelNo: int(p.channelNo, 'channelNo', 0, 32),
        ...period(p, 1), storeType: int(p.storeType, 'storeType', 0, 2, 1),
        mediaType: int(p.mediaType, 'mediaType', 0, 2, 0), streamType: int(p.streamType, 'streamType', 0, 1, 0)
      };
    }
  },
  'download.query': {
    scope: 'device', kind: 'read', ttl: 8, method: 'GET', path: '/v2/download/query', taskToken: 'verify',
    build: (p) => {
      if (!TASK_ID.test(p.taskId ?? '')) fail('taskId inválido');
      return { taskId: p.taskId };
    }
  },
  'download.delete': {
    scope: 'device', kind: 'action', method: 'DELETE', path: '/v2/download/delete/', taskToken: 'verify',
    build: (p) => {
      if (!TASK_ID.test(p.taskId ?? '')) fail('taskId inválido');
      return { taskId: p.taskId };
    }
  },
  'text.send': {
    scope: 'device', kind: 'action', method: 'GET', path: '/v2/device/sendTextMsg/',
    build: (p) => {
      const textMessage = String(p.textMessage ?? '').trim();
      if (textMessage.length < 1 || textMessage.length > 120) fail('mensagem deve ter de 1 a 120 caracteres');
      return { deviceCode: deviceCode(p.deviceCode), textMessage, type: int(p.type, 'type', 0, 255, 12) };
    }
  },
  'alarm.resendAttach': {
    scope: 'device', kind: 'action', method: 'POST', path: '/v2/alarm/attach/resend',
    build: (p) => {
      const code = deviceCode(p.deviceCode);
      const alarmSign = String(p.alarmSign ?? '');
      if (!/^[\w-]{5,100}$/.test(alarmSign) || !alarmSign.startsWith(`${code}-`)) fail('alarmSign inválido para o dispositivo');
      return { deviceCode: code, alarmSign };
    }
  }
};

export function resolveOperation(name, params) {
  const operation = Object.hasOwn(OPERATIONS, name) ? OPERATIONS[name] : null;
  if (!operation) fail('operação não permitida');
  if (!params || typeof params !== 'object' || Array.isArray(params)) fail('params deve ser um objeto');
  let devices = [];
  if (operation.scope === 'device') devices = [deviceCode(params.deviceCode)];
  if (operation.scope === 'devices') devices = operation.devices(params);
  const query = operation.build(params, devices);
  return { name, operation, devices, query };
}
