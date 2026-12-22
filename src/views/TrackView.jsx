import React, { useMemo, useState } from 'react';
import { Banner, Button, Chart, DateRange, GET_TODAY_OPTION, Checkbox, Summaries, SummaryTile } from '@geotab/zenith';
import { TrackMap } from '../components/TrackMap.jsx';
import { DataTable, ErrorBanner, Section } from '../components/common.jsx';
import { describeAlarm } from '../domain/alarms.js';
import { formatDateTime, formatNumber, normalizePosition, recordDate, splitWindow, summarizeTrack, toHatUtc } from '../domain/format.js';
import { fieldLabel } from '../domain/fields.js';
import { useAddin, useAsync } from '../hooks.js';

const RANGE_OPTIONS = ['Today', 'Yesterday', 'Custom'];
const MAX_DAYS = 3;
const PAGE_SIZE = 1000;
const MAX_PAGES = 6;
const CHART_POINTS = 400;

async function loadTrack(proxy, code, from, to, withEvents) {
  const points = [];
  let partial = false;
  for (const [start, end] of splitWindow(from, to, 86_400_000)) {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await proxy.call('gps.list', { deviceCode: code, startTime: toHatUtc(start), endTime: toHatUtc(end), utc: 1, pageNo: page, pageSize: PAGE_SIZE });
      points.push(...(Array.isArray(data?.results) ? data.results : []));
      if (page >= Number(data?.totalPages || 1)) break;
      if (page === MAX_PAGES) partial = true;
    }
  }
  points.sort((a, b) => (recordDate(a)?.getTime() || 0) - (recordDate(b)?.getTime() || 0));
  let events = [];
  if (withEvents) {
    for (const [start, end] of splitWindow(from, to, 7 * 86_400_000)) {
      const data = await proxy.call('alarms.list', { deviceCode: code, startTime: toHatUtc(start), endTime: toHatUtc(end), utc: 1, pageNo: 1, pageSize: 100 });
      events.push(...(Array.isArray(data?.results) ? data.results : []));
    }
    events = events.map((alarm) => ({ position: alarm.gpsData || alarm, label: `${describeAlarm(alarm).label} · ${formatDateTime(recordDate(alarm))}` }));
  }
  return { points, events, partial };
}

function sample(list, max) {
  if (list.length <= max) return list;
  const step = list.length / max;
  return Array.from({ length: max }, (_, index) => list[Math.floor(index * step)]);
}

function series(points, key, label) {
  return { label, data: points.map((point) => ({ x: recordDate(point)?.toISOString(), y: Number(point[key]) })).filter((item) => item.x && Number.isFinite(item.y)) };
}

function downloadCsv(points, name) {
  const keys = [...new Set(points.flatMap((point) => Object.keys(point).filter((key) => typeof point[key] !== 'object')))];
  const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [keys.map((key) => escape(fieldLabel(key))).join(';'), ...points.map((point) => keys.map((key) => escape(point[key])).join(';'))];
  const blob = new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export function TrackView() {
  const { proxy, selected, goToVehicle } = useAddin();
  const today = GET_TODAY_OPTION();
  const initial = { label: today.label, ...today.getRange() };
  const [range, setRange] = useState(initial);
  const [withEvents, setWithEvents] = useState(true);
  const window = useMemo(() => {
    const from = new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate());
    const end = new Date(range.to.getFullYear(), range.to.getMonth(), range.to.getDate() + 1);
    const limit = from.getTime() + MAX_DAYS * 86_400_000;
    const to = new Date(Math.min(end.getTime(), limit, Date.now() + 60_000));
    return { from, to, truncated: limit < end.getTime() };
  }, [range]);
  const result = useAsync(() => loadTrack(proxy, selected.deviceCode, window.from, window.to, withEvents),
    [selected.deviceCode, window.from.getTime(), window.to.getTime(), withEvents]);

  const points = result.data?.points || [];
  const summary = useMemo(() => summarizeTrack(points), [points]);
  const chartPoints = useMemo(() => sample(points, CHART_POINTS), [points]);
  const tablePoints = useMemo(() => sample([...points].reverse(), 300).map((point, index) => ({ id: `${point.utcTime || point.collectTime}-${index}`, point })), [points]);

  return <>
    <div className="hikv-filters">
      <DateRange id="hikv-track-range" name="periodo" value={range} defaultValue={initial} options={RANGE_OPTIONS} hasApplyButton
        onChange={(value) => value?.from && value?.to && setRange(value)} />
      <Checkbox id="hikv-track-events" checked={withEvents} onChange={() => setWithEvents((value) => !value)}>Sobrepor eventos</Checkbox>
      <Button type="secondary" disabled={!points.length} onClick={() => downloadCsv(points, `trajeto-${selected.deviceCode}.csv`)}>Exportar CSV (todos os campos)</Button>
      <Button type="tertiary" onClick={() => goToVehicle('trips', selected.geotabDeviceId)}>Viagens no MyGeotab</Button>
    </div>
    {window.truncated && <Banner type="info">O trajeto foi limitado a {MAX_DAYS} dias para respeitar o limite de requisições da HAT-Cloud.</Banner>}
    {result.data?.partial && <Banner type="warning">Período com muitos pontos: parte do trajeto não foi carregada. Reduza o período.</Banner>}
    <ErrorBanner error={result.error} onRetry={result.reload} title="Falha ao consultar o trajeto" />
    <Summaries>
      <SummaryTile title="Distância (GPS)" isLoading={result.loading}>{formatNumber(summary.distanceKm, 'km')}</SummaryTile>
      <SummaryTile title="Odômetro da câmera" isLoading={result.loading}>{formatNumber(summary.odometerKm, 'km')}</SummaryTile>
      <SummaryTile title="Velocidade máxima" isLoading={result.loading}>{formatNumber(summary.maxSpeed, 'km/h')}</SummaryTile>
      <SummaryTile title="Média em movimento" isLoading={result.loading}>{formatNumber(summary.avgMovingSpeed, 'km/h')}</SummaryTile>
      <SummaryTile title="Ignição ligada" isLoading={result.loading}>{summary.accOnRatio === null ? '—' : `${Math.round(summary.accOnRatio * 100)}%`}</SummaryTile>
      <SummaryTile title="Pontos GPS" isLoading={result.loading}>{summary.points}</SummaryTile>
    </Summaries>
    <Section id="hikv-track-map" title="Trajeto da câmera" description="Posições reportadas pelo GNSS da câmera Hikvision (fonte independente do telemático Geotab).">
      <TrackMap points={points} events={result.data?.events || []} height={420} />
    </Section>
    {chartPoints.length > 1 && <div className="hikv-columns">
      <Section id="hikv-speed" title="Velocidade e altitude">
        <div className="hikv-chart"><Chart type="line" axis={{ xFormat: 'HH:mm' }}
          data={{ datasets: [series(chartPoints, 'speed', 'Velocidade (km/h)'), series(chartPoints, 'altitude', 'Altitude (m)')] }} /></div>
      </Section>
      <Section id="hikv-signal" title="Qualidade de sinal">
        <div className="hikv-chart"><Chart type="line" axis={{ xFormat: 'HH:mm' }}
          data={{ datasets: [series(chartPoints, 'satelliteNum', 'Satélites'), series(chartPoints, 'communicateSignal', 'Sinal 4G (dBm)')] }} /></div>
      </Section>
    </div>}
    <Section id="hikv-points" title="Pontos GPS" description={`Mostrando ${tablePoints.length} de ${points.length} pontos (mais recentes primeiro). O CSV contém todos os pontos e campos.`}>
      <DataTable rows={tablePoints} isLoading={result.loading} empty="Sem pontos GPS no período." columns={[
        ['time', 'Horário', ({ point }) => formatDateTime(recordDate(point))],
        ['position', 'Posição', ({ point }) => {
          const position = normalizePosition(point);
          return position ? `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}` : 'Inválida';
        }],
        ['speed', 'Velocidade', ({ point }) => formatNumber(point.speed, 'km/h')],
        ['direction', 'Direção', ({ point }) => formatNumber(point.direction, '°')],
        ['altitude', 'Altitude', ({ point }) => formatNumber(point.altitude, 'm')],
        ['acc', 'Ignição', ({ point }) => (String(point.accStatus) === '1' ? 'Ligada' : 'Desligada')],
        ['sat', 'Satélites', ({ point }) => formatNumber(point.satelliteNum)],
        ['signal', 'Sinal 4G', ({ point }) => formatNumber(point.communicateSignal, 'dBm')],
        ['odo', 'Odômetro', ({ point }) => formatNumber(point.totalMileage, 'km')],
        ['supplement', 'Retroativo', ({ point }) => (Number(point.supplementSign) === 1 ? 'Sim' : 'Não')]
      ]} />
    </Section>
  </>;
}
