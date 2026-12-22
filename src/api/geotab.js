// Integração com a API do MyGeotab pela sessão do host (sem credenciais próprias).

export const ADDIN_DATA_ID = 'akFVAfnO2VVgmW2isej8doA';
export const PAIRING_TYPE = 'hikPairing';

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

/** Veículos ativos dentro do filtro de grupos atual do MyGeotab. */
export async function loadDevices(api, groupFilter) {
  const search = { fromDate: new Date().toISOString() };
  if (Array.isArray(groupFilter) && groupFilter.length > 0) search.groups = groupFilter.map((group) => ({ id: group.id }));
  const devices = await geotabCall(api, 'Get', {
    typeName: 'Device', search, resultsLimit: 5000,
    propertySelector: { fields: ['id', 'name', 'serialNumber', 'licensePlate', 'vehicleIdentificationNumber', 'groups'] }
  });
  return (Array.isArray(devices) ? devices : []).sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'));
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

/** Vínculos câmera HAT → veículo MyGeotab gravados em AddInData. */
export async function loadPairings(api) {
  const records = await geotabCall(api, 'Get', {
    typeName: 'AddInData', search: { addInId: ADDIN_DATA_ID, whereClause: `type = "${PAIRING_TYPE}"` }
  });
  return (Array.isArray(records) ? records : [])
    .filter((record) => record?.details?.type === PAIRING_TYPE && record.details.deviceCode)
    .map((record) => ({ id: record.id, ...record.details }));
}

export async function savePairing(api, pairing, userName) {
  const details = {
    type: PAIRING_TYPE,
    deviceCode: String(pairing.deviceCode),
    geotabDeviceId: pairing.geotabDeviceId,
    channels: pairing.channels || {},
    updatedBy: userName || null,
    updatedAt: new Date().toISOString()
  };
  if (pairing.id) {
    await geotabCall(api, 'Set', { typeName: 'AddInData', entity: { id: pairing.id, addInId: ADDIN_DATA_ID, groups: [{ id: 'GroupCompanyId' }], details } });
    return pairing.id;
  }
  return geotabCall(api, 'Add', { typeName: 'AddInData', entity: { addInId: ADDIN_DATA_ID, groups: [{ id: 'GroupCompanyId' }], details } });
}

export function removePairing(api, id) {
  return geotabCall(api, 'Remove', { typeName: 'AddInData', entity: { id, addInId: ADDIN_DATA_ID } });
}

const normalizePlate = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Sugere o veículo MyGeotab pela placa cadastrada na HAT-Cloud. */
export function suggestDevice(hatDevice, devices) {
  const plate = normalizePlate(hatDevice.plateNum || hatDevice.actCarNumber);
  if (!plate) return null;
  return devices.find((device) => normalizePlate(device.licensePlate) === plate || normalizePlate(device.name) === plate) || null;
}
