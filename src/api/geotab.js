// Integração com a API do MyGeotab pela sessão do host (sem credenciais próprias).

import { hikvisionDeviceSearch, hikvisionIdOf } from '../../proxy/src/hikvisionId.js';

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
