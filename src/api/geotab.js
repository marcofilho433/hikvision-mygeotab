// Integração com a API do MyGeotab pela sessão do host (sem credenciais próprias).

import { hikvisionDeviceSearch, hikvisionIdOf } from '../../proxy/src/hikvisionId.js';
import { CHANNEL_CONFIG_TYPE, normalizeChannelConfig } from '../domain/channels.js';

export const ADDIN_DATA_ID = 'akFVAfnO2VVgmW2isej8doA';

export function geotabCall(api, method, params) {
  return new Promise((resolve, reject) => {
    api.call(method, params, resolve, (error) => reject(error instanceof Error ? error : new Error(error?.message || String(error))));
  });
}

export function geotabMultiCall(api, calls) {
  return new Promise((resolve, reject) => {
    api.multiCall(calls, resolve, (error) => reject(error instanceof Error ? error : new Error(error?.message || String(error))));
  });
}

/**
 * Ativos com câmera: somente os Device (no filtro de grupos atual) com a propriedade personalizada
 * "ID Hikvision" preenchida. Ativos sem a propriedade não entram no add-in.
 */
export async function loadCameraDevices(api, groupFilter) {
  const devices = await geotabCall(api, 'Get', hikvisionDeviceSearch(groupFilter));
  return (Array.isArray(devices) ? devices : [])
    .map((device) => ({ device, deviceCode: hikvisionIdOf(device) }))
    .filter((item) => item.deviceCode)
    .map(({ device, deviceCode }) => {
      const { customProperties, ...rest } = device;
      return { id: device.id, deviceCode, vehicleId: device.id, channels: {}, device: rest };
    })
    .sort((a, b) => String(a.device.name).localeCompare(String(b.device.name), 'pt-BR'));
}

/**
 * Configuração de canais (em uso + nomes) por câmera, em AddInData. Só organiza a exibição: a
 * autorização de acesso continua vindo do "ID Hikvision". O registro vale para o par ativo + câmera
 * e herda os grupos do ativo, ficando visível apenas para quem enxerga o ativo.
 */
export async function loadChannelConfigs(api) {
  const records = await geotabCall(api, 'Get', {
    typeName: 'AddInData', search: { addInId: ADDIN_DATA_ID, whereClause: `type = "${CHANNEL_CONFIG_TYPE}"` }
  });
  const byKey = new Map();
  (Array.isArray(records) ? records : [])
    .filter((record) => record?.details?.type === CHANNEL_CONFIG_TYPE && record.details.vehicleId && record.details.deviceCode)
    .sort((a, b) => String(a.details.updatedAt || '').localeCompare(String(b.details.updatedAt || '')))
    .forEach((record) => byKey.set(`${record.details.vehicleId}|${record.details.deviceCode}`,
      { id: record.id, channels: normalizeChannelConfig(record.details.channels) }));
  return byKey;
}

export function applyChannelConfigs(cameras, configs) {
  return cameras.map((camera) => {
    const config = configs.get(`${camera.vehicleId}|${camera.deviceCode}`);
    return config ? { ...camera, channels: config.channels, channelConfigId: config.id } : camera;
  });
}

export async function saveChannelConfig(api, camera, channels) {
  const groups = (camera.device.groups || []).map((group) => ({ id: group.id })).filter((group) => group.id);
  const entity = {
    addInId: ADDIN_DATA_ID,
    groups: groups.length ? groups : [{ id: 'GroupCompanyId' }],
    details: {
      type: CHANNEL_CONFIG_TYPE, vehicleId: camera.vehicleId, deviceCode: camera.deviceCode,
      channels: normalizeChannelConfig(channels), updatedAt: new Date().toISOString()
    }
  };
  if (camera.channelConfigId) {
    await geotabCall(api, 'Set', { typeName: 'AddInData', entity: { id: camera.channelConfigId, ...entity } });
    return camera.channelConfigId;
  }
  return geotabCall(api, 'Add', { typeName: 'AddInData', entity });
}

export async function loadStatusInfo(api, deviceIds) {
  if (!deviceIds.length) return new Map();
  const results = await geotabMultiCall(api, deviceIds.map((id) => ['Get', {
    typeName: 'DeviceStatusInfo', search: { deviceSearch: { id } },
    propertySelector: { fields: ['device', 'latitude', 'longitude', 'speed', 'dateTime', 'isDeviceCommunicating', 'isDriving', 'driver'] }
  }]));
  const byDevice = new Map();
  (results || []).forEach((list) => {
    const info = Array.isArray(list) ? list[0] : null;
    if (info?.device?.id) byDevice.set(info.device.id, info);
  });
  return byDevice;
}
