// Canais de vídeo por câmera: quais estão em uso (têm câmera física) e o nome de cada um.
// Sem configuração salva, todos os canais informados pelo equipamento contam como em uso.

export const CHANNEL_CONFIG_TYPE = 'hikChannels';
export const MAX_CHANNEL_NAME = 40;

/** Normaliza { "1": { name, inUse } } (aceita também o formato antigo { "1": "Frontal" }). */
export function normalizeChannelConfig(raw) {
  const result = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const [key, value] of Object.entries(raw)) {
    const number = Number(key);
    if (!Number.isInteger(number) || number < 0 || number > 32) continue;
    const entry = typeof value === 'string' ? { name: value } : value || {};
    const name = String(entry.name || '').trim().slice(0, MAX_CHANNEL_NAME);
    result[number] = { name, inUse: entry.inUse !== false };
  }
  return result;
}

export const isChannelInUse = (config, number) => config?.[Number(number)]?.inUse !== false;
export const channelLabel = (config, number) => config?.[Number(number)]?.name || `CH${number}`;

/** Todos os canais de vídeo do equipamento, com nome e situação de uso aplicados. */
export function cameraChannels(detail, config) {
  const list = (detail?.deviceChannelList || []).filter((channel) => Number(channel.channelType) === 0);
  const channels = list.length ? list : [{ channelNum: 1, channelName: 'CH1' }];
  return channels.map((channel) => {
    const number = Number(channel.channelNum);
    const defaultName = channel.channelName || `CH${number}`;
    return { number, defaultName, name: config?.[number]?.name || defaultName, inUse: isChannelInUse(config, number) };
  });
}

/** Canais exibidos no add-in (ao vivo, gravações, vídeo do evento): só os em uso. */
export function videoChannels(detail, camera) {
  return cameraChannels(detail, camera?.channels).filter((channel) => channel.inUse);
}

/** Alarme de canal fora de uso (ex.: perda de sinal de vídeo de entrada sem câmera). */
export function alarmOnUnusedChannel(alarm, config) {
  const number = Number(alarm?.chanNo);
  return Number.isInteger(number) && number > 0 && !isChannelInUse(config, number);
}
