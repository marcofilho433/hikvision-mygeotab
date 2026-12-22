import React, { useMemo, useState } from 'react';
import { Banner, Button, Card, Pill, SearchInput, Select, TextInput } from '@geotab/zenith';
import { DataTable, ErrorBanner, Section, StatusPill } from '../components/common.jsx';
import { removePairing, savePairing, suggestDevice } from '../api/geotab.js';
import { formatDateTime } from '../domain/format.js';
import { useAddin, useAsync } from '../hooks.js';

const PAGE_SIZE = 200;
const MAX_PAGES = 10;

/** Todas as câmeras da conta HAT-Cloud, paginadas de forma sequencial (limite de requisições). */
async function loadHatDevices(proxy) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await proxy.call('devices.list', { pageNo: page, pageSize: PAGE_SIZE });
    all.push(...(data?.results || []));
    if (page >= Number(data?.totalPages || 1)) break;
  }
  return all;
}

function currentUserName(api) {
  return new Promise((resolve) => {
    try {
      api.getSession((credentials) => resolve(credentials?.userName || null));
    } catch {
      resolve(null);
    }
  });
}

const videoChannelsOf = (hatDevice) => (hatDevice?.deviceChannelList || [])
  .filter((channel) => Number(channel.channelType) === 0)
  .sort((a, b) => a.channelNum - b.channelNum);

function PairingEditor({ hatDevice, pairing, devices, pairings, onDone, onCancel }) {
  const { api } = useAddin();
  const suggestion = useMemo(() => suggestDevice(hatDevice, devices), [hatDevice, devices]);
  const [deviceId, setDeviceId] = useState(pairing?.geotabDeviceId || suggestion?.id || '');
  const [channels, setChannels] = useState(() => ({ ...(pairing?.channels || {}) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const takenBy = pairings.find((item) => item.geotabDeviceId === deviceId && item.deviceCode !== hatDevice.terminalID);
  const items = devices.map((device) => ({
    id: device.id,
    title: device.name,
    children: `${device.name}${device.licensePlate ? ` · ${device.licensePlate}` : ''}${device.serialNumber ? ` · ${device.serialNumber}` : ''}`
  }));

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const cleanChannels = Object.fromEntries(Object.entries(channels)
        .map(([key, value]) => [key, String(value || '').trim().slice(0, 40)])
        .filter(([, value]) => value));
      await savePairing(api, { id: pairing?.id, deviceCode: hatDevice.terminalID, geotabDeviceId: deviceId, channels: cleanChannels }, await currentUserName(api));
      await onDone(`Câmera ${hatDevice.terminalID} vinculada.`);
    } catch (saveError) {
      setError(saveError);
      setSaving(false);
    }
  }

  return <Card title={`${pairing ? 'Editar vínculo' : 'Vincular'} · câmera ${hatDevice.terminalID}`} size="L" fullWidth autoHeight scrollableContent={false}>
    <Card.Content>
      <div className="hikv-stack">
        <ErrorBanner error={error} title="Não foi possível salvar o vínculo" />
        <Select id="hikv-pair-device" title="Veículo MyGeotab" label="Veículo MyGeotab" placeholder="Selecione o veículo"
          items={items} value={deviceId || undefined} onChange={(value) => setDeviceId(value || '')} />
        {suggestion && !pairing && <p className="hikv-muted">Sugestão pela placa {hatDevice.plateNum}: <strong>{suggestion.name}</strong>.</p>}
        {takenBy && <Banner type="warning" size="S" header="Veículo já possui câmera">
          O veículo também está vinculado à câmera {takenBy.deviceCode}. Ambas serão exibidas para ele.
        </Banner>}
        <h3 className="hikv-subtitle">Nomes dos canais de vídeo</h3>
        <div className="hikv-filters">
          {videoChannelsOf(hatDevice).map((channel) => <TextInput key={channel.channelNum} id={`hikv-ch-${channel.channelNum}`}
            label={`Canal ${channel.channelNum}`} placeholder={channel.channelName || `CH${channel.channelNum}`} maxLength={40}
            value={channels[channel.channelNum] || ''}
            onChange={(event) => setChannels((current) => ({ ...current, [channel.channelNum]: event.target.value }))} />)}
        </div>
        <div className="hikv-inline-actions">
          <Button type="primary" disabled={!deviceId || saving} onClick={save}>{saving ? 'Salvando…' : 'Salvar vínculo'}</Button>
          <Button type="tertiary" disabled={saving} onClick={onCancel}>Cancelar</Button>
        </div>
      </div>
    </Card.Content>
  </Card>;
}

export function PairingView() {
  const { api, proxy, devices, pairings, reloadCatalog, selectCamera } = useAddin();
  const hat = useAsync(() => loadHatDevices(proxy), [proxy]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const deviceById = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);
  const pairingByCode = useMemo(() => new Map(pairings.map((pairing) => [pairing.deviceCode, pairing])), [pairings]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (hat.data || [])
      .map((item) => ({ ...item, id: item.terminalID, pairing: pairingByCode.get(item.terminalID) || null }))
      .filter((item) => !term || [item.terminalID, item.serialNumber, item.plateNum, item.deviceModelCode, item.organizeName,
        deviceById.get(item.pairing?.geotabDeviceId)?.name].some((value) => String(value || '').toLowerCase().includes(term)))
      .sort((a, b) => Number(Boolean(b.pairing)) - Number(Boolean(a.pairing)) || String(a.terminalID).localeCompare(String(b.terminalID)));
  }, [hat.data, query, pairingByCode, deviceById]);

  const orphanPairings = pairings.filter((pairing) => hat.data && !hat.data.some((item) => item.terminalID === pairing.deviceCode));

  async function finish(message) {
    setEditing(null);
    setConfirmRemove(null);
    await reloadCatalog();
    setNotice({ type: 'success', text: message });
  }

  async function remove(pairing) {
    setBusy(true);
    try {
      await removePairing(api, pairing.id);
      await finish(`Vínculo da câmera ${pairing.deviceCode} removido.`);
    } catch (removeError) {
      setNotice({ type: 'error', text: removeError.message || String(removeError) });
    } finally {
      setBusy(false);
    }
  }

  const editingDevice = editing && (hat.data || []).find((item) => item.terminalID === editing);

  return <>
    <Section id="hikv-pairing" title="Vínculo câmera ↔ veículo"
      description="Associe cada câmera da conta HAT-Cloud a um veículo do MyGeotab. O vínculo fica salvo no MyGeotab (AddInData) e define quem pode ver vídeo e telemetria: apenas usuários com acesso ao veículo.">
      {notice && <Banner type={notice.type} size="S">{notice.text}</Banner>}
      <ErrorBanner error={hat.error} onRetry={hat.reload} title="Falha ao listar câmeras da HAT-Cloud" />
      {editingDevice && <PairingEditor key={editing} hatDevice={editingDevice} pairing={pairingByCode.get(editing)} devices={devices}
        pairings={pairings} onDone={finish} onCancel={() => setEditing(null)} />}
      <div className="hikv-filters">
        <SearchInput id="hikv-pair-search" label="Buscar" placeholder="Código, série, placa, modelo ou veículo" value={query} onChange={setQuery} />
      </div>
      <DataTable rows={rows} isLoading={hat.loading} empty="Nenhuma câmera encontrada na conta HAT-Cloud." columns={[
        ['code', 'Câmera', (item) => <><strong>{item.terminalID}</strong><br /><span className="hikv-muted">{item.serialNumber || '—'}</span></>],
        ['model', 'Modelo / firmware', (item) => <>{item.deviceModelCode || '—'}<br /><span className="hikv-muted">{item.version || '—'}</span></>],
        ['status', 'Status', (item) => <StatusPill status={item.deviceStatus} />],
        ['org', 'Grupo HAT', (item) => item.organizeName || '—'],
        ['plate', 'Placa HAT', (item) => item.plateNum || '—'],
        ['vehicle', 'Veículo MyGeotab', (item) => {
          if (!item.pairing) return <Pill>Não vinculada</Pill>;
          const device = deviceById.get(item.pairing.geotabDeviceId);
          return <>
            {device ? <strong>{device.name}</strong> : <Pill type="warning">Fora do filtro ou sem acesso</Pill>}
            <br /><span className="hikv-muted">{item.pairing.updatedAt ? `atualizado ${formatDateTime(new Date(item.pairing.updatedAt))}` : ''}</span>
          </>;
        }],
        ['actions', 'Ações', (item) => <div className="hikv-inline-actions">
          {item.pairing && deviceById.has(item.pairing.geotabDeviceId)
            && <Button type="secondary" onClick={() => selectCamera(item.terminalID, 'live')}>Abrir</Button>}
          <Button type="tertiary" onClick={() => { setNotice(null); setEditing(item.terminalID); }}>{item.pairing ? 'Editar' : 'Vincular'}</Button>
          {item.pairing && (confirmRemove === item.terminalID
            ? <Button type="tertiary-destructive" disabled={busy} onClick={() => remove(item.pairing)}>Confirmar remoção</Button>
            : <Button type="tertiary-destructive" onClick={() => setConfirmRemove(item.terminalID)}>Remover</Button>)}
        </div>]
      ]} />
    </Section>
    {orphanPairings.length > 0 && <Section id="hikv-orphans" title="Vínculos sem câmera na HAT-Cloud"
      description="Estes vínculos apontam para câmeras que não estão mais na conta HAT-Cloud.">
      <DataTable rows={orphanPairings} columns={[
        ['code', 'Câmera', (item) => item.deviceCode],
        ['vehicle', 'Veículo', (item) => deviceById.get(item.geotabDeviceId)?.name || item.geotabDeviceId],
        ['actions', 'Ações', (item) => <Button type="tertiary-destructive" disabled={busy} onClick={() => remove(item)}>Remover vínculo</Button>]
      ]} />
    </Section>}
  </>;
}
