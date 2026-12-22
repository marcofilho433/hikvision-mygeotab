import React, { useMemo, useState } from 'react';
import { Banner, Button, SearchInput } from '@geotab/zenith';
import { ChannelEditor } from '../components/ChannelEditor.jsx';
import { DataTable, ErrorBanner, Section, StatusPill } from '../components/common.jsx';
import { channelLabel, isChannelInUse } from '../domain/channels.js';
import { useAddin, useAsync } from '../hooks.js';

const PAGE_SIZE = 200;
const MAX_PAGES = 10;

/**
 * Dados HAT-Cloud das câmeras do usuário. O proxy filtra a lista da conta (compartilhada entre
 * clientes) e devolve só as câmeras do "ID Hikvision" de ativos visíveis ao usuário.
 */
async function loadHatInfo(proxy) {
  const byCode = new Map();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await proxy.call('devices.list', { pageNo: page, pageSize: PAGE_SIZE });
    (data?.results || []).forEach((item) => byCode.set(String(item.terminalID), item));
    if (page >= Number(data?.totalPages || 1)) break;
  }
  return byCode;
}

export function CamerasView() {
  const { proxy, cameras, selectCamera, refreshToken } = useAddin();
  const hat = useAsync(() => loadHatInfo(proxy), [proxy, refreshToken, cameras.length], { enabled: cameras.length > 0 });
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState(null);
  const editing = cameras.find((camera) => camera.id === editingId) || null;

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cameras
      .map((camera) => ({ ...camera, hat: hat.data?.get(camera.deviceCode) || null }))
      .filter((row) => !term || [row.device.name, row.device.licensePlate, row.device.serialNumber, row.deviceCode, row.hat?.deviceModelCode]
        .some((value) => String(value || '').toLowerCase().includes(term)));
  }, [cameras, hat.data, query]);

  const channelSummary = (row) => {
    const numbers = Object.keys(row.channels || {}).map(Number).sort((a, b) => a - b);
    if (!numbers.length) return <span className="hikv-muted">Todos (padrão)</span>;
    const used = numbers.filter((number) => isChannelInUse(row.channels, number));
    return used.map((number) => `${number}: ${channelLabel(row.channels, number)}`).join(' · ') || '—';
  };

  return <><Section id="hikv-cameras" title="Câmeras por ativo"
    description="A câmera de cada ativo vem da propriedade personalizada “ID Hikvision” do MyGeotab. Só aparecem ativos com esse campo preenchido e visíveis para o seu usuário.">
    <Banner type="info" header="Como incluir uma câmera">
      Em Ativos, abra o veículo, preencha a propriedade “ID Hikvision” com o ID da câmera (ex.: 16173306957), salve e clique em Atualizar.
    </Banner>
    <ErrorBanner error={hat.error} onRetry={hat.reload} title="Falha ao consultar as câmeras na HAT-Cloud" />
    <div className="hikv-filters">
      <SearchInput id="hikv-cameras-search" label="Buscar" placeholder="Ativo, placa, série ou ID da câmera" value={query} onChange={setQuery} />
    </div>
    <DataTable rows={rows} isLoading={hat.loading && rows.length === 0} empty="Nenhum ativo com “ID Hikvision” no filtro atual." columns={[
      ['vehicle', 'Ativo MyGeotab', (row) => <><strong>{row.device.name}</strong><br /><span className="hikv-muted">{row.device.licensePlate || row.device.serialNumber || '—'}</span></>],
      ['code', 'ID Hikvision', (row) => row.deviceCode],
      ['found', 'Na HAT-Cloud', (row) => (hat.loading ? '…' : row.hat ? 'Encontrada' : 'Não encontrada na conta')],
      ['status', 'Status', (row) => (row.hat ? <StatusPill status={row.hat.deviceStatus} /> : '—')],
      ['channels', 'Canais em uso', channelSummary],
      ['model', 'Modelo / firmware', (row) => (row.hat ? <>{row.hat.deviceModelCode || '—'}<br /><span className="hikv-muted">{row.hat.version || '—'}</span></> : '—')],
      ['actions', 'Ações', (row) => <span className="hikv-inline-actions">
        <Button type="secondary" disabled={!row.hat} onClick={() => selectCamera(row.id, 'live')}>Ao vivo</Button>
        <Button type="secondary" disabled={!row.hat} onClick={() => setEditingId(row.id)}>Canais</Button>
        <Button type="tertiary" disabled={!row.hat} onClick={() => selectCamera(row.id, 'device')}>Equipamento</Button>
      </span>]
    ]} />
  </Section>
  {editing && <ChannelEditor key={editing.id} camera={editing} onClose={() => setEditingId(null)} />}
  </>;
}
