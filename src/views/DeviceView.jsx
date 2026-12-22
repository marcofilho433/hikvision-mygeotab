import React, { useMemo } from 'react';
import { Card, Chart, Pill, Summaries, SummaryTile } from '@geotab/zenith';
import { DataTable, ErrorBanner, FieldList, Section, StatusPill } from '../components/common.jsx';
import { FLOW_TYPES } from '../domain/fields.js';
import { isChannelInUse } from '../domain/channels.js';
import { addDays, formatBytes, isoDay, isoMonth, toHatUtc } from '../domain/format.js';
import { useAddin, useAsync } from '../hooks.js';

async function findHatDevice(proxy, code) {
  for (let page = 1; page <= 10; page += 1) {
    const data = await proxy.call('devices.list', { pageNo: page, pageSize: 200 });
    const found = (data?.results || []).find((item) => String(item.terminalID) === code);
    if (found) return found;
    if (page >= Number(data?.totalPages || 1)) break;
  }
  return null;
}

async function loadFlow(proxy, code) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [months, days, detail] = await Promise.all([
    proxy.call('flow.month', { deviceCode: code, startMonth: isoMonth(monthStart), endMonth: isoMonth(now) }).catch(() => []),
    proxy.call('flow.day', { deviceCode: code, startDay: isoDay(addDays(now, -29)), endDay: isoDay(now) }).catch(() => []),
    proxy.call('flow.detail', { deviceCode: code, startTime: toHatUtc(addDays(now, -7)), endTime: toHatUtc(now), pageNo: 1, pageSize: 100 }).catch(() => null)
  ]);
  return { months: Array.isArray(months) ? months : [], days: Array.isArray(days) ? days : [], detail: detail?.results || [] };
}

export function DeviceView() {
  const { proxy, selected } = useAddin();
  const code = selected.deviceCode;
  const detail = useAsync(() => proxy.call('device.detail', { deviceCode: code }), [code]);
  const hat = useAsync(() => findHatDevice(proxy, code), [code]);
  const car = useAsync(() => proxy.call('car.detail', { deviceCode: code }), [code]);
  const face = useAsync(() => proxy.call('face.info', { deviceCode: code }), [code]);
  const flow = useAsync(() => loadFlow(proxy, code), [code]);

  const byType = useMemo(() => {
    const totals = new Map();
    (flow.data?.detail || []).forEach((item) => totals.set(item.type, (totals.get(item.type) || 0) + Number(item.flow || 0)));
    return [...totals.entries()].map(([type, bytes]) => ({ id: String(type), type, bytes })).sort((a, b) => b.bytes - a.bytes);
  }, [flow.data]);

  const totalMonth = (flow.data?.months || []).find((item) => item.date === isoMonth(new Date()))?.flow;
  const totalDays = (flow.data?.days || []).reduce((sum, item) => sum + Number(item.flow || 0), 0);
  const info = { ...(hat.data || {}), ...(detail.data || {}) };
  const channelList = info.deviceChannelList || [];

  return <>
    <Summaries>
      <SummaryTile title="Status" isLoading={detail.loading}><StatusPill status={info.deviceStatus} /></SummaryTile>
      <SummaryTile title="Modelo" isLoading={hat.loading}>{info.deviceModelCode || '—'}</SummaryTile>
      <SummaryTile title="Firmware" isLoading={detail.loading}>{info.version || '—'}</SummaryTile>
      <SummaryTile title="Dados no mês" isLoading={flow.loading}>{totalMonth === undefined ? '—' : formatBytes(totalMonth)}</SummaryTile>
      <SummaryTile title="Dados em 30 dias" isLoading={flow.loading}>{formatBytes(totalDays)}</SummaryTile>
    </Summaries>
    <div className="hikv-columns">
      <Card title="Equipamento" size="L" fullWidth autoHeight scrollableContent={false}>
        <Card.Content>
          <ErrorBanner error={detail.error || hat.error} onRetry={() => { detail.reload(); hat.reload(); }} title="Falha ao ler o equipamento" />
          <FieldList record={info} />
          <h3 className="hikv-subtitle">Canais</h3>
          <div className="hikv-chips">
            {channelList.map((channel) => {
              const video = Number(channel.channelType) !== 1;
              const unused = video && !isChannelInUse(selected.channels, channel.channelNum);
              const name = (video && selected.channels?.[channel.channelNum]?.name) || channel.channelName || `CH${channel.channelNum}`;
              return <Pill key={`${channel.channelType}-${channel.channelNum}`} type={unused ? 'default' : 'info'}>
                {name} · {video ? 'vídeo' : 'áudio'}{unused ? ' · fora de uso' : ''}
              </Pill>;
            })}
          </div>
          <p className="hikv-muted">Câmera do ativo MyGeotab <strong>{selected.device.name}</strong> (propriedade “ID Hikvision”).</p>
        </Card.Content>
      </Card>
      <div className="hikv-stack">
        <Card title="Veículo na HAT-Cloud" size="L" fullWidth autoHeight scrollableContent={false}>
          <Card.Content>
            <ErrorBanner error={car.error} onRetry={car.reload} title="Falha ao ler o veículo" />
            {car.data ? <FieldList record={car.data} /> : !car.loading && <p className="hikv-muted">Câmera sem veículo cadastrado na HAT-Cloud (o vínculo com o MyGeotab é feito pelo add-in).</p>}
          </Card.Content>
        </Card>
        <Card title="Faces cadastradas no equipamento" size="L" fullWidth autoHeight scrollableContent={false}>
          <Card.Content>
            {face.error ? <p className="hikv-muted">{face.error.message}</p>
              : <DataTable rows={(face.data?.localFaceInfoList || []).map((item) => ({ ...item, id: String(item.driverId) }))} isLoading={face.loading}
                empty="Nenhuma face sincronizada neste equipamento." columns={[
                  ['name', 'Motorista', (item) => item.driverName],
                  ['cert', 'Documento', (item) => item.certId || '—'],
                  ['version', 'Versão', (item) => item.driverVersion],
                  ['time', 'Atualizado', (item) => item.driverTime || '—']
                ]} />}
          </Card.Content>
        </Card>
      </div>
    </div>
    <Section id="hikv-flow" title="Consumo de dados móveis" description="Volume trafegado pelo chip da câmera (fonte: HAT-Cloud).">
      <ErrorBanner error={flow.error} onRetry={flow.reload} title="Falha ao consultar o consumo" />
      <div className="hikv-columns">
        <div className="hikv-chart">
          {(flow.data?.days || []).length > 0
            ? <Chart type="bar" data={{ datasets: [{ label: 'MB por dia', data: flow.data.days.map((item) => ({ x: item.date.slice(5).split('-').reverse().join('/'), y: Math.round(Number(item.flow || 0) / 10485.76) / 100 })) }] }} />
            : <p className="hikv-muted">{flow.loading ? 'Carregando…' : 'Sem consumo diário registrado nos últimos 30 dias.'}</p>}
        </div>
        <DataTable rows={byType} isLoading={flow.loading} empty="Sem detalhamento por tipo nos últimos 7 dias." columns={[
          ['type', 'Uso (7 dias)', (item) => FLOW_TYPES[item.type] || `Tipo ${item.type}`],
          ['bytes', 'Volume', (item) => formatBytes(item.bytes)]
        ]} />
      </div>
    </Section>
  </>;
}
