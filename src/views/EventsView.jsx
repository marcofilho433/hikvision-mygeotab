import React, { useMemo, useState } from 'react';
import { Banner, Button, Card, DateRange, Dropdown, GET_TODAY_OPTION, Pill, Summaries, SummaryTile, SummaryTileType, Waiting } from '@geotab/zenith';
import { EventVideo } from '../components/EventVideo.jsx';
import { TrackMap } from '../components/TrackMap.jsx';
import { DataTable, ErrorBanner, FieldList, Section } from '../components/common.jsx';
import { ACCELEROMETER_FIELDS, ATTACH_TYPES, CATEGORIES, LEVELS, describeAlarm } from '../domain/alarms.js';
import { formatBytes, formatDateTime, formatNumber, mapsLink, normalizePosition, recordDate, splitWindow, toHatUtc } from '../domain/format.js';
import { describeFields } from '../domain/fields.js';
import { alarmOnUnusedChannel, channelLabel } from '../domain/channels.js';
import { useAddin, useAsync } from '../hooks.js';

const RANGE_OPTIONS = ['Today', 'Yesterday', 'ThisWeek', 'LastWeek', 'Custom'];
const MAX_DAYS = 31;
const PAGE_SIZE = 100;
const MAX_PAGES_PER_WINDOW = 10;
const CATEGORY_COLORS = { dms: '#d6331f', adas: '#e08600', driving: '#8f4dc6', blindspot: '#c2185b', emergency: '#b00020', fence: '#0078d3', sensors: '#00897b', system: '#5f6b7a' };

export function rangeToWindow(range) {
  const from = new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate());
  const to = new Date(range.to.getFullYear(), range.to.getMonth(), range.to.getDate() + 1);
  const limit = from.getTime() + MAX_DAYS * 86_400_000;
  const capped = new Date(Math.min(to.getTime(), limit, Date.now() + 60_000));
  return { from, to: capped, truncated: limit < to.getTime() };
}

async function loadAlarms(proxy, code, window) {
  const all = [];
  let partial = false;
  for (const [start, end] of splitWindow(window.from, window.to, 7 * 86_400_000)) {
    for (let page = 1; page <= MAX_PAGES_PER_WINDOW; page += 1) {
      const data = await proxy.call('alarms.list', { deviceCode: code, startTime: toHatUtc(start), endTime: toHatUtc(end), utc: 1, pageNo: page, pageSize: PAGE_SIZE });
      const results = Array.isArray(data?.results) ? data.results : [];
      all.push(...results);
      const totalPages = Number(data?.totalPages || 1);
      if (page >= totalPages) break;
      if (page === MAX_PAGES_PER_WINDOW) partial = true;
    }
  }
  const unique = new Map();
  all.forEach((alarm) => unique.set(alarm.uuid || alarm.id || `${alarm.alarmSign}-${alarm.type}-${alarm.subType}-${alarm.time}`, alarm));
  const rows = [...unique.values()].map((alarm) => {
    const meta = describeAlarm(alarm);
    const position = normalizePosition(alarm.gpsData) || normalizePosition(alarm);
    return { id: String(alarm.uuid || alarm.id || alarm.alarmSign), alarm, meta, position, date: recordDate(alarm) || recordDate(alarm.gpsData) };
  }).sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0));
  return { rows, partial };
}

function Attachments({ row }) {
  const { proxy, selected } = useAddin();
  const [resent, setResent] = useState(null);
  const { alarm } = row;
  const canLoad = Number(alarm.attachCount) > 0 && alarm.alarmSign;
  const attach = useAsync(() => proxy.call('alarms.attach', { deviceCode: selected.deviceCode, alarmSign: alarm.alarmSign }), [alarm.alarmSign], { enabled: Boolean(canLoad) });
  const resend = async () => {
    try {
      await proxy.call('alarm.resendAttach', { deviceCode: selected.deviceCode, alarmSign: alarm.alarmSign });
      setResent({ type: 'success', text: 'Reenvio solicitado ao equipamento. Consulte novamente em alguns minutos.' });
    } catch (error) {
      setResent({ type: 'error', text: error.message });
    }
  };
  if (!canLoad) {
    return <div className="hikv-stack">
      <p className="hikv-muted">Este evento não possui anexos de foto ou vídeo.</p>
      {alarm.needAttachUpload && alarm.alarmSign && <Button type="secondary" onClick={resend}>Solicitar reenvio dos anexos</Button>}
      {resent && <Banner type={resent.type} size="S">{resent.text}</Banner>}
    </div>;
  }
  if (attach.loading) return <Waiting isLoading hideOverlay label="Carregando anexos" />;
  if (attach.error) return <ErrorBanner error={attach.error} onRetry={attach.reload} title="Falha ao carregar anexos" />;
  const files = Array.isArray(attach.data) ? attach.data : [];
  return <div className="hikv-stack">
    <div className="hikv-gallery">
      {files.map((file, index) => {
        const url = file.downloadUrl;
        const kind = Number(file.type);
        return <figure key={`${file.fileName}-${index}`}>
          {url && kind === 0 && <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={`Anexo ${index + 1} do evento`} loading="lazy" /></a>}
          {url && kind === 2 && <video src={url} controls preload="metadata" aria-label={`Vídeo ${index + 1} do evento`} />}
          {url && kind === 1 && <audio src={url} controls aria-label={`Áudio ${index + 1} do evento`} />}
          <figcaption>
            {ATTACH_TYPES[kind] || 'Arquivo'}{file.chanNo ? ` · canal ${file.chanNo}` : ''} · {formatBytes(file.fileSize)}
            {url ? <> · <a href={url} target="_blank" rel="noopener noreferrer" download>Baixar</a></> : ' · link indisponível'}
          </figcaption>
        </figure>;
      })}
    </div>
    {files.length < Number(alarm.attachCount) && <Button type="secondary" onClick={resend}>Solicitar reenvio dos anexos faltantes</Button>}
    {resent && <Banner type={resent.type} size="S">{resent.text}</Banner>}
    <p className="hikv-muted">Links de anexos valem 10 minutos; os arquivos ficam 7 dias na HAT-Cloud.</p>
  </div>;
}

function EventDetail({ row, onClose }) {
  const { alarm, meta, position, date } = row;
  const accelerometer = alarm.type === 104 ? ACCELEROMETER_FIELDS.filter(([key]) => alarm[key] !== undefined && alarm[key] !== null) : [];
  return <Card title={`${meta.label} · ${formatDateTime(date)}`} size="XL" fullWidth autoHeight scrollableContent={false}
    secondary={<Button type="tertiary" onClick={onClose}>Fechar</Button>}>
    <Card.Content>
      <h3 className="hikv-subtitle">Vídeo do evento (todos os canais)</h3>
      <EventVideo date={date} />
      <div className="hikv-columns">
        <div className="hikv-stack">
          <h3 className="hikv-subtitle">Evidências anexadas ao evento</h3>
          <Attachments row={row} />
          {accelerometer.length > 0 && <>
            <h3 className="hikv-subtitle">Acelerômetro</h3>
            <dl className="hikv-fields">{accelerometer.map(([key, label]) => <div key={key} className="hikv-fields__item"><dt>{label}</dt><dd>{formatNumber(alarm[key])}</dd></div>)}</dl>
          </>}
          {position && <TrackMap events={[{ position, label: meta.label, color: CATEGORY_COLORS[meta.category] }]} height={220} label="Local do evento" />}
        </div>
        <div className="hikv-stack">
          <h3 className="hikv-subtitle">Dados do evento</h3>
          <FieldList record={alarm} />
          {alarm.gpsData && <>
            <h3 className="hikv-subtitle">GPS no momento do evento</h3>
            <FieldList record={alarm.gpsData} />
          </>}
        </div>
      </div>
    </Card.Content>
  </Card>;
}

export function EventsView() {
  const { proxy, selected } = useAddin();
  const today = GET_TODAY_OPTION();
  const initial = { label: today.label, ...today.getRange() };
  const [range, setRange] = useState(initial);
  const [categories, setCategories] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [showMap, setShowMap] = useState(false);
  const [showUnused, setShowUnused] = useState(false);
  const window = useMemo(() => rangeToWindow(range), [range]);
  const result = useAsync(() => loadAlarms(proxy, selected.deviceCode, window), [selected.deviceCode, window.from.getTime(), window.to.getTime()]);

  const allRows = result.data?.rows || [];
  // Alarmes de canais marcados como fora de uso (sem câmera física) ficam ocultos por padrão.
  const hidden = allRows.filter((row) => alarmOnUnusedChannel(row.alarm, selected.channels));
  const rows = showUnused ? allRows : allRows.filter((row) => !alarmOnUnusedChannel(row.alarm, selected.channels));
  const filtered = categories.length ? rows.filter((row) => categories.includes(row.meta.category)) : rows;
  const countBy = (category) => rows.filter((row) => row.meta.category === category).length;
  const present = Object.keys(CATEGORIES).filter((category) => countBy(category) > 0);
  const driving = rows.filter((row) => row.meta.category === 'driving');
  const active = filtered.find((row) => row.id === activeId) || null;

  return <>
    <div className="hikv-filters">
      <DateRange id="hikv-events-range" name="periodo" value={range} defaultValue={initial} options={RANGE_OPTIONS} hasApplyButton
        onChange={(value) => value?.from && value?.to && setRange(value)} />
      <Dropdown id="hikv-events-categories" name="categorias" filterName="Categorias" placeholder="Todas as categorias"
        triggerAriaLabel="Filtrar por categoria" dialogAriaLabel="Selecionar categorias" hasApplyButton selectAllButton showCounterPill
        dataItems={Object.entries(CATEGORIES).map(([id, item]) => ({ id, name: `${item.label} (${countBy(id)})` }))}
        value={categories} onChange={(selection) => setCategories(selection.map((item) => item.id))} errorHandler={() => {}} />
      <Button type="secondary" onClick={() => setShowMap((value) => !value)}>{showMap ? 'Ocultar mapa' : 'Mostrar no mapa'}</Button>
      <Button type="tertiary" onClick={result.reload} disabled={result.loading}>Atualizar</Button>
    </div>
    {window.truncated && <Banner type="info">O período foi limitado a {MAX_DAYS} dias para respeitar o limite de requisições da HAT-Cloud.</Banner>}
    {result.data?.partial && <Banner type="warning">Muitos eventos no período: exibindo os primeiros {PAGE_SIZE * MAX_PAGES_PER_WINDOW} de cada semana. Reduza o período para ver todos.</Banner>}
    <Summaries>
      <SummaryTile title="Eventos no período" isLoading={result.loading}>{rows.length}</SummaryTile>
      <SummaryTile title="DMS (motorista)" tileType={countBy('dms') ? SummaryTileType.Error : SummaryTileType.Default} isLoading={result.loading}>{countBy('dms')}</SummaryTile>
      <SummaryTile title="ADAS" tileType={countBy('adas') ? SummaryTileType.Warning : SummaryTileType.Default} isLoading={result.loading}>{countBy('adas')}</SummaryTile>
      <SummaryTile title="Condução (acelerômetro)" tileType={driving.length ? SummaryTileType.Warning : SummaryTileType.Default} isLoading={result.loading}>{driving.length}</SummaryTile>
      <SummaryTile title="Com foto/vídeo" isLoading={result.loading}>{rows.filter((row) => Number(row.alarm.attachCount) > 0).length}</SummaryTile>
    </Summaries>
    <ErrorBanner error={result.error} onRetry={result.reload} title="Falha ao consultar eventos" />
    {hidden.length > 0 && <p className="hikv-muted">
      {showUnused ? `${hidden.length} evento(s) de canais fora de uso incluídos.` : `${hidden.length} evento(s) de canais fora de uso ocultados (configuração na aba Câmeras).`}{' '}
      <Button type="tertiary" onClick={() => setShowUnused((value) => !value)}>{showUnused ? 'Ocultar' : 'Mostrar'}</Button>
    </p>}
    {showMap && <TrackMap height={340} label="Eventos no mapa" events={filtered.filter((row) => row.position).map((row) => ({
      position: row.position, label: `${row.meta.label} · ${formatDateTime(row.date)}`, color: CATEGORY_COLORS[row.meta.category]
    }))} />}
    {driving.length > 0 && <Section id="hikv-driving" title="Telemetria de condução (acelerômetro)"
      description="Acelerações, frenagens, curvas, colisões e capotamentos detectados pelo sensor inercial da câmera.">
      <div className="hikv-chips">
        {[...new Set(driving.map((row) => row.meta.label))].map((label) => <Pill key={label} type="warning">{label}: {driving.filter((row) => row.meta.label === label).length}</Pill>)}
      </div>
    </Section>}
    <Section id="hikv-events" title="Eventos de videotelemetria" description={`${filtered.length} evento(s)${present.length ? ` em ${present.length} categoria(s)` : ''}. Selecione uma linha para ver evidências e todos os dados.`}>
      <DataTable rows={filtered} isLoading={result.loading} active={activeId || undefined} onClick={(id) => setActiveId(id || null)}
        empty="Nenhum evento no período selecionado." columns={[
          ['time', 'Horário', (row) => formatDateTime(row.date)],
          ['event', 'Evento', (row) => <Button type="tertiary" onClick={() => setActiveId(row.id)}>{row.meta.label}</Button>],
          ['category', 'Categoria', (row) => <Pill type={CATEGORIES[row.meta.category]?.tone || 'default'}>{CATEGORIES[row.meta.category]?.short}</Pill>],
          ['level', 'Nível', (row) => LEVELS[row.alarm.level] || '—'],
          ['speed', 'Velocidade', (row) => formatNumber(row.alarm.speed ?? row.alarm.gpsData?.speed, 'km/h')],
          ['channel', 'Canal', (row) => row.alarm.chanNo ? channelLabel(selected.channels, row.alarm.chanNo) : '—'],
          ['attach', 'Anexos', (row) => Number(row.alarm.attachCount) > 0 ? <Pill type="info">{row.alarm.attachCount}</Pill> : '—'],
          ['fields', 'Campos', (row) => describeFields(row.alarm).length],
          ['where', 'Local', (row) => row.position ? <a href={mapsLink(row.position)} target="_blank" rel="noopener noreferrer">Ver</a> : '—']
        ]} />
    </Section>
    {active && <EventDetail key={active.id} row={active} onClose={() => setActiveId(null)} />}
  </>;
}
