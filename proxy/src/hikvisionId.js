// Fonte única da regra "ID Hikvision": a câmera de um ativo MyGeotab vem exclusivamente da
// propriedade personalizada de ativo "ID Hikvision" (texto com o deviceCode/terminalID da HAT-Cloud).
// A conta HAT-Cloud é compartilhada entre clientes; câmeras fora dessa propriedade nunca são exibidas
// nem autorizadas. Usado pelo add-in (frontend) e pelo proxy (servidor).

export const HIKVISION_PROPERTY_NAME = 'ID Hikvision';
export const DEVICE_CODE_PATTERN = /^\d{6,12}$/;

const normalizeName = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** deviceCode da propriedade "ID Hikvision" do Device, ou null se vazia/inválida. */
export function hikvisionIdOf(device) {
  const list = Array.isArray(device?.customProperties) ? device.customProperties : [];
  const item = list.find((entry) => normalizeName(entry?.property?.name) === normalizeName(HIKVISION_PROPERTY_NAME));
  const value = String(item?.value ?? '').trim();
  return DEVICE_CODE_PATTERN.test(value) ? value : null;
}

/** Parâmetros do Get Device que traz os ativos ativos com suas propriedades personalizadas. */
export function hikvisionDeviceSearch(groupFilter, nowIso = new Date().toISOString()) {
  const search = { fromDate: nowIso };
  if (Array.isArray(groupFilter) && groupFilter.length > 0) search.groups = groupFilter.map((group) => ({ id: group.id }));
  return {
    typeName: 'Device',
    search,
    resultsLimit: 5000,
    propertySelector: { fields: ['id', 'name', 'serialNumber', 'licensePlate', 'vehicleIdentificationNumber', 'groups', 'customProperties'] }
  };
}
