// Datas, coordenadas e formatação. A HAT-Cloud usa "yyyy-MM-dd HH:mm:ss" no fuso do dispositivo
// ou em UTC (campos utcTime / parâmetro utc=1). O add-in exibe tudo no fuso do navegador do usuário.

const pad = (value) => String(value).padStart(2, '0');

/** Date → "yyyy-MM-dd HH:mm:ss" em UTC (para consultas com utc=1). */
export function toHatUtc(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** Date → "yyyy-MM-dd HH:mm:ss" no fuso do dispositivo (offset em horas, ex.: -3). */
export function toHatDeviceTime(date, timeZoneHours) {
  return toHatUtc(new Date(date.getTime() + Number(timeZoneHours || 0) * 3_600_000));
}

/** Aceita "yyyy-MM-dd HH:mm:ss", "yy-MM-dd-HH-mm-ss" e "yyMMddHHmmss". */
export function parseHatTime(text, timeZoneHours = 0) {
  if (!text) return null;
  const value = String(text).trim();
  let match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    const short = value.match(/^(\d{2})-?(\d{2})-?(\d{2})[- ]?(\d{2})-?(\d{2})-?(\d{2})$/);
    if (short) match = [value, `20${short[1]}`, short[2], short[3], short[4], short[5], short[6]];
  }
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match.map(Number);
  const utc = Date.UTC(year, month - 1, day, hour, minute, second) - Number(timeZoneHours || 0) * 3_600_000;
  return Number.isNaN(utc) ? null : new Date(utc);
}

/** Instante de um registro HAT: prefere utcTime; senão usa o horário local do dispositivo. */
export function recordDate(record, timeZoneHours) {
  return parseHatTime(record?.utcTime) || parseHatTime(record?.collectTime || record?.time, timeZoneHours ?? record?.timeZone ?? 0);
}

const dateTimeFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' });
const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export const formatDateTime = (date) => (date ? dateTimeFormat.format(date) : '—');
export const formatTime = (date) => (date ? timeFormat.format(date) : '—');
export const formatNumber = (value, unit = '') => (value === null || value === undefined || value === '' || Number.isNaN(Number(value))
  ? '—' : `${numberFormat.format(Number(value))}${unit ? ` ${unit}` : ''}`);

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${numberFormat.format(size)} ${units[index]}`;
}

export function relativeTime(date, now = new Date()) {
  if (!date) return '—';
  const seconds = Math.round((now - date) / 1000);
  if (seconds < 60) return 'agora';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `há ${hours} h`;
  return `há ${Math.round(hours / 24)} dias`;
}

/**
 * Normaliza latitude/longitude. Algumas respostas trazem módulo positivo com divisionNS/EW
 * (S/W) e outras já trazem o sinal; o hemisfério informado prevalece.
 */
export function normalizePosition(record) {
  if (!record) return null;
  let latitude = Number(record.latitude);
  let longitude = Number(record.longitude ?? record.Longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  if (record.divisionNS === 'S') latitude = -Math.abs(latitude);
  if (record.divisionNS === 'N') latitude = Math.abs(latitude);
  if (record.divisionEW === 'W') longitude = -Math.abs(longitude);
  if (record.divisionEW === 'E') longitude = Math.abs(longitude);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

export function mapsLink(position) {
  return position ? `https://www.google.com/maps?q=${position.latitude.toFixed(6)},${position.longitude.toFixed(6)}` : null;
}

/** Distância em km entre dois pontos (haversine). */
export function distanceKm(a, b) {
  const rad = (value) => (value * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** Resumo de um trajeto GPS da HAT-Cloud. */
export function summarizeTrack(points) {
  const valid = points.map((point) => ({ point, position: normalizePosition(point) })).filter((item) => item.position);
  let distance = 0;
  for (let index = 1; index < valid.length; index += 1) {
    const step = distanceKm(valid[index - 1].position, valid[index].position);
    if (step < 5) distance += step; // descarta saltos de GPS improváveis entre amostras próximas
  }
  const speeds = points.map((point) => Number(point.speed)).filter(Number.isFinite);
  const mileages = points.map((point) => Number(point.totalMileage)).filter((value) => Number.isFinite(value) && value > 0);
  const accOn = points.filter((point) => String(point.accStatus) === '1').length;
  return {
    points: points.length,
    validPositions: valid.length,
    distanceKm: distance,
    odometerKm: mileages.length > 1 ? Math.max(...mileages) - Math.min(...mileages) : null,
    maxSpeed: speeds.length ? Math.max(...speeds) : null,
    avgMovingSpeed: (() => {
      const moving = speeds.filter((speed) => speed > 3);
      return moving.length ? moving.reduce((sum, speed) => sum + speed, 0) / moving.length : null;
    })(),
    accOnRatio: points.length ? accOn / points.length : null
  };
}

/** Divide [from, to) em janelas de no máximo `maxMs`, para respeitar os limites da API. */
export function splitWindow(from, to, maxMs) {
  const windows = [];
  let start = from.getTime();
  const end = to.getTime();
  while (start < end) {
    const stop = Math.min(start + maxMs, end);
    windows.push([new Date(start), new Date(stop - 1000 >= start ? stop - 1000 : stop)]);
    start = stop;
  }
  return windows;
}

export const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes(), date.getSeconds());
export const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const isoMonth = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
