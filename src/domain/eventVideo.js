// Vídeo de um evento a partir das gravações do cartão do equipamento (playback HAT-Cloud).
import { toHatDeviceTime } from './format.js';

export const EVENT_PRE_SECONDS = 15;
export const EVENT_POST_SECONDS = 15;
export const MAX_BATCH_CHANNELS = 4;
const ENCODING_FIELDS = ['audioEncoderType', 'audioNum', 'audioSamplingRate', 'audioBitWidth', 'videoEncoderType'];

/** Janela do evento no fuso do dispositivo (videoList/videoReplay não aceitam UTC). */
export function eventVideoWindow(date, timeZoneHours, now = Date.now()) {
  const start = new Date(date.getTime() - EVENT_PRE_SECONDS * 1000);
  const end = new Date(Math.min(date.getTime() + EVENT_POST_SECONDS * 1000, now));
  return { startTime: toHatDeviceTime(start, timeZoneHours), endTime: toHatDeviceTime(end, timeZoneHours) };
}

/** Primeiro trecho com vídeo do canal na janela, com os parâmetros exigidos pelo playback. */
export function channelRecording(channel, items) {
  const item = (items || []).find((entry) => Number(entry.mediaType) !== 1);
  if (!item) return null;
  const encoding = item.avEncoding && ENCODING_FIELDS.every((field) => item.avEncoding[field] !== undefined && item.avEncoding[field] !== null)
    ? { channelNo: channel.number, ...Object.fromEntries(ENCODING_FIELDS.map((field) => [field, Number(item.avEncoding[field])])) }
    : null;
  // videoList: 1 principal / 2 secundário; videoReplay*: 0 principal / 1 secundário.
  return { channel, streamType: Number(item.streamType) === 2 ? 1 : 0, storeType: Number(item.storeType) || 0, encoding };
}

/** Agrupa canais com o mesmo fluxo/memória em lotes de até 4 (limite recomendado pela HAT-Cloud). */
export function playbackBatches(recordings) {
  const groups = new Map();
  for (const recording of recordings) {
    const key = `${recording.streamType}-${recording.storeType}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(recording);
  }
  const batches = [];
  for (const list of groups.values()) {
    for (let index = 0; index < list.length; index += MAX_BATCH_CHANNELS) {
      const items = list.slice(index, index + MAX_BATCH_CHANNELS);
      const encodings = items.map((item) => item.encoding).filter(Boolean);
      batches.push({
        channelNoList: items.map((item) => item.channel.number), streamType: items[0].streamType, storeType: items[0].storeType,
        ...(encodings.length ? { chEncodingList: encodings } : {})
      });
    }
  }
  return batches;
}

/** Canais com gravação que cruza a janela (datas "yyyy-MM-dd HH:mm:ss" no mesmo fuso comparam como texto). */
export function overlappingRecordings(segments, channels, window) {
  return channels.map((channel) => {
    const hits = segments.filter((segment) => Number(segment.channelNo) === channel.number
      && segment.startTime < window.endTime && segment.endTime > window.startTime);
    return channelRecording(channel, hits);
  }).filter(Boolean);
}
