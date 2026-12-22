// Rótulos pt-BR para todos os campos conhecidos de GPS, alarme e dispositivo da HAT-Cloud.
// Campos desconhecidos continuam visíveis com o nome original, para que nenhum dado se perca.

import { formatBytes, formatNumber } from './format.js';

const yesNo = (value) => (value === null || value === undefined ? '—' : (value === true || value === 1 || value === '1') ? 'Sim' : 'Não');
const onOff = (value) => (value === null || value === undefined ? '—' : String(value) === '1' ? 'Ligado' : 'Desligado');
const unit = (suffix) => (value) => formatNumber(value, suffix);
const per1000 = (suffix) => (value) => formatNumber(Number(value) / 1000, suffix);
const map = (dictionary) => (value) => dictionary[value] ?? String(value);

export const FIELDS = {
  // Posição e movimento
  gpsValid: ['Posição GPS válida', yesNo],
  latitude: ['Latitude', (v) => formatCoordinate(v)],
  longitude: ['Longitude', (v) => formatCoordinate(v)],
  Longitude: ['Longitude', (v) => formatCoordinate(v)],
  divisionNS: ['Hemisfério N/S', map({ N: 'Norte', S: 'Sul' })],
  divisionEW: ['Hemisfério L/O', map({ E: 'Leste', W: 'Oeste' })],
  altitude: ['Altitude', unit('m')],
  speed: ['Velocidade', unit('km/h')],
  recorderSpeed: ['Velocidade do tacógrafo', unit('km/h')],
  direction: ['Direção', unit('°')],
  totalMileage: ['Odômetro do dispositivo', unit('km')],
  satelliteNum: ['Satélites', unit('')],
  locationSignal: ['Sinal de localização', unit('')],
  positionSignalStrength: ['Intensidade do sinal (dBm)', unit('dBm')],
  communicateSignal: ['Sinal da rede móvel (dBm)', unit('dBm')],
  gpsStatus: ['Status do GNSS', unit('')],
  gpsType: ['Tipo de GNSS', unit('')],
  locationType: ['Tipo de localização', unit('')],
  accStatus: ['Ignição (ACC)', onOff],
  accState: ['Ignição (ACC)', onOff],
  moveState: ['Movimento', map({ 0: 'Parado', 1: 'Em movimento' })],
  supplementSign: ['Envio retroativo', yesNo],
  collectTime: ['Horário no dispositivo', String],
  utcTime: ['Horário UTC', String],
  createTime: ['Recebido pela plataforma', String],
  receiveTime: ['Recebido pela plataforma (UTC)', String],
  timeZone: ['Fuso do dispositivo', (v) => `UTC${Number(v) >= 0 ? '+' : ''}${v}`],
  continuousDrivingDuration: ['Direção contínua', unit('s')],
  parkingDuration: ['Tempo parado', unit('s')],
  alarmStatusNum: ['Bits de alarme', String],
  vehicleStatusNum: ['Bits de estado do veículo', String],
  ioStatus: ['Entradas/saídas digitais', String],
  remainingOilValue: ['Combustível restante', unit('')],
  liquidPositionHeightChange: ['Variação do nível de líquido', unit('')],
  gateSensorState: ['Sensor de porta', map({ 0: 'Fechada/sem sensor', 1: 'Aberta' })],
  temperatureInfo: ['Temperatura (sensores)', (v) => objectSummary(v)],
  humidityInfo: ['Umidade (sensores)', (v) => objectSummary(v)],
  co2Info: ['CO₂ (sensores)', (v) => objectSummary(v)],
  cementTransportation: ['Betoneira', (v) => objectSummary(v)],
  refrigeratedTransportation: ['Refrigeração', (v) => objectSummary(v)],
  carFreeze: ['Veículo bloqueado', yesNo],
  areaOverSpeed: ['Excesso de velocidade em área', yesNo],
  leftSignal: ['Seta esquerda', onOff],
  rightSignal: ['Seta direita', onOff],
  extendVehicleStatus: ['Estado estendido do veículo', String],
  mileageCorrect: ['Correção de odômetro', String],
  uploadMode: ['Modo de envio', String],
  // Alarme
  type: ['Categoria (tipo)', String],
  subType: ['Subtipo', String],
  level: ['Nível', map({ 1: 'Aviso', 2: 'Alarme' })],
  state: ['Estado', map({ 0: 'Fim', 1: 'Início', 2: 'Em andamento' })],
  time: ['Horário do alarme (dispositivo)', String],
  alarmSign: ['Identificador do alarme', String],
  alarmSignTime: ['Hora de identificação', String],
  attachCount: ['Anexos', unit('')],
  chanNo: ['Canal', unit('')],
  frontCarSpeed: ['Velocidade do veículo à frente', unit('km/h')],
  frontDistance: ['Distância à frente', unit('')],
  deviationType: ['Tipo de desvio', map({ 1: 'Esquerda', 2: 'Direita' })],
  roadSignsType: ['Placa reconhecida', map({ 1: 'Limite de velocidade', 2: 'Limite de altura', 3: 'Limite de peso' })],
  roadSignsValue: ['Valor da placa', unit('')],
  fatigueDegree: ['Grau de fadiga (1-10)', unit('')],
  leftTurnState: ['Seta esquerda', onOff],
  rightTurnState: ['Seta direita', onOff],
  wiperState: ['Limpador', onOff],
  brakingState: ['Freio', map({ 0: 'Sem frenagem', 1: 'Freando' })],
  cardState: ['Cartão do motorista', map({ 0: 'Não inserido', 1: 'Inserido' })],
  accelerationImmediateValue: ['Aceleração medida', unit('')],
  accelerationThresholdValue: ['Limite de aceleração', unit('')],
  angleImmediateValue: ['Ângulo medido', unit('°')],
  angleThresholdValue: ['Limite de ângulo', unit('°')],
  duration: ['Duração', unit('s')],
  carSign: ['Placa / VIN', String],
  color: ['Cor da placa', String],
  qualificationNumber: ['Certificado do motorista', String],
  efcType: ['Cerca', map({ 0: 'Entrada', 1: 'Saída' })],
  efcName: ['Nome da cerca', String],
  limitState: ['Restrição', map({ 1: 'Entrada proibida', 2: 'Saída proibida', 3: 'Desvio de rota' })],
  areaType: ['Tipo de área/via', String],
  areaId: ['Área/via', String],
  position: ['Local', String],
  voltage: ['Tensão da bateria', per1000('V')],
  temperature: ['Temperatura do dispositivo', per1000('°C')],
  stayTime: ['Tempo parado', unit('min')],
  videoChannelStatus: ['Canais de vídeo afetados', (v) => channelsFromBits(v)],
  videoChannelStatusLostValue: ['Máscara de canais perdidos', String],
  tirePressureInfo: ['Pressão dos pneus', (v) => objectSummary(v)],
  needAttachUpload: ['Aguardando anexos', yesNo],
  attachFlag: ['Mensagem de anexo', yesNo],
  eventId: ['Código do evento', String],
  trafficLimit: ['Limite de dados atingido', yesNo],
  // Dispositivo
  terminalID: ['Terminal (deviceCode)', String],
  deviceCode: ['Terminal (deviceCode)', String],
  serialNumber: ['Número de série', String],
  sequence: ['Número de série', String],
  productKey: ['Product key', String],
  deviceModelCode: ['Modelo', String],
  version: ['Firmware', String],
  protocol: ['Protocolo', String],
  language: ['Idioma do firmware', String],
  deviceStatus: ['Status', map({ '-1': 'Não encontrado', 0: 'Offline', 1: 'Online', 2: 'Dormindo' })],
  organizeName: ['Grupo HAT', String],
  groupName: ['Grupo HAT', String],
  plateNum: ['Placa (HAT)', String],
  actCarNumber: ['Placa (HAT)', String],
  frozen: ['Veículo congelado', yesNo],
  disable: ['Desativado', yesNo],
  portable: ['Portátil', yesNo],
  fileSize: ['Tamanho', (v) => formatBytes(v)],
  flow: ['Dados', (v) => formatBytes(v)]
};

const HIDDEN = new Set(['productKey', 'projectCode', 'iak', 'deviceSequence', 'uuid', 'id', 'alarmSignVo', 'gpsData', 'alarmStatus', 'vehicleStatus', 'threeLevel', 'threeSysParentId', 'operUserType', 'manufacturerName', 'collectTimeLong', 'shadow', 'discard', 'serializeState', 'timeQuality', 'timeDelayQuality', 'timeFutureQuality', 'locateQuality', 'invalidSign', 'deviceChannelList', 'normalCard', 'deviceId', 'index']);

function formatCoordinate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(6) : '—';
}

function objectSummary(value) {
  if (!value || typeof value !== 'object') return value === undefined || value === null ? '—' : String(value);
  const entries = Object.entries(value).filter(([, item]) => item !== null && item !== undefined && item !== '');
  if (entries.length === 0) return 'Sem leitura';
  return entries.map(([key, item]) => `${key}: ${typeof item === 'object' ? JSON.stringify(item) : item}`).join(' · ');
}

function channelsFromBits(value) {
  if (!Array.isArray(value)) return String(value ?? '—');
  const channels = value.map((bit, index) => (bit ? index + 1 : null)).filter(Boolean);
  return channels.length ? channels.map((channel) => `CH${channel}`).join(', ') : 'Nenhum';
}

const isEmpty = (value) => value === null || value === undefined || value === ''
  || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

/** Lista [rótulo, valor formatado, chave] de todos os campos com valor, inclusive desconhecidos. */
export function describeFields(record, { includeEmptyObjects = false } = {}) {
  if (!record || typeof record !== 'object') return [];
  return Object.entries(record)
    .filter(([key, value]) => !HIDDEN.has(key) && (includeEmptyObjects ? value !== undefined && value !== null : !isEmpty(value)))
    .map(([key, value]) => {
      const known = FIELDS[key];
      if (known) return [known[0], known[1](value), key];
      return [key, typeof value === 'object' ? JSON.stringify(value) : String(value), key];
    });
}

export function fieldLabel(key) {
  return FIELDS[key]?.[0] || key;
}

export const DEVICE_STATUS = {
  '-1': { label: 'Não encontrado', tone: 'error' },
  0: { label: 'Offline', tone: 'default' },
  1: { label: 'Online', tone: 'success' },
  2: { label: 'Dormindo', tone: 'info' }
};

export const FLOW_TYPES = {
  1: 'Ao vivo', 2: 'Reprodução', 3: 'Envio de vídeo', 4: 'Localização e alarmes', 5: 'Anexos de alarme',
  6: 'Envio de arquivos', 7: 'Firmware', 8: 'Sinalização', 9: 'Configuração', 10: 'Contagem de passageiros',
  11: 'Dados de motoristas', 12: 'Intercomunicação'
};

export const DOWNLOAD_STATUS = {
  0: { label: 'Enviando do dispositivo', tone: 'info' },
  1: { label: 'Disponível', tone: 'success' },
  2: { label: 'Falhou', tone: 'error' },
  3: { label: 'Excluída', tone: 'default' },
  4: { label: 'Tempo esgotado', tone: 'warning' }
};
