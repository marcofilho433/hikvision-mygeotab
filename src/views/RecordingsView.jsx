import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banner, Button, DateRange, GET_TODAY_OPTION, Pill, Select } from '@geotab/zenith';
import { HlsPlayer } from '../components/HlsPlayer.jsx';
import { DataTable, ErrorBanner, Section } from '../components/common.jsx';
import { DOWNLOAD_STATUS } from '../domain/fields.js';
import { formatBytes, formatDateTime, isoDay, parseHatTime } from '../domain/format.js';
import { runSequential, useAddin, useAsync, usePolling } from '../hooks.js';
import { channelLabel, videoChannels } from '../domain/channels.js';

const RANGE_OPTIONS = ['Today', 'Yesterday', 'Custom'];
const STORAGE = [
  { id: '0', title: 'Todos os armazenamentos', children: 'Todos os armazenamentos' },
  { id: '1', title: 'Memória principal', children: 'Memória principal' },
  { id: '2', title: 'Memória de recuperação', children: 'Memória de recuperação' }
];
const MEDIA = { 0: 'Áudio e vídeo', 1: 'Áudio', 2: 'Vídeo' };
const TASKS_KEY = 'hikv.downloadTasks';

/** Normaliza a resposta de videoList: a referência documenta objeto paginado, a API real devolve lista. */
export function videoItems(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.results)) return data.results;
  return [];
}

function readTasks() {
  try {
    return JSON.parse(localStorage.getItem(TASKS_KEY) || '[]');
  } catch {
    return [];
  }
}

function writeTasks(tasks) {
  try {
    localStorage.setItem(TASKS_KEY, JSON.stringify(tasks.slice(0, 50)));
  } catch { /* armazenamento indisponível: tarefas ficam só na sessão */ }
}

function Timeline({ day, segments, timeZone, onPick, current }) {
  const dayStart = parseHatTime(`${day} 00:00:00`, timeZone)?.getTime();
  if (!dayStart) return null;
  const span = 86_400_000;
  return <div className="hikv-timeline" role="list" aria-label="Linha do tempo das gravações do dia">
    {[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => <span key={hour} className="hikv-timeline__tick" style={{ left: `${(hour / 24) * 100}%` }}>{String(hour).padStart(2, '0')}h</span>)}
    {segments.map((segment) => {
      const start = parseHatTime(segment.startTime, timeZone)?.getTime();
      const end = parseHatTime(segment.endTime, timeZone)?.getTime();
      if (!start || !end) return null;
      const left = Math.max(0, ((start - dayStart) / span) * 100);
      const width = Math.max(0.3, ((end - start) / span) * 100);
      return <button key={segment.id} type="button" role="listitem"
        className={`hikv-timeline__segment${current === segment.id ? ' is-active' : ''}${Number(segment.storeType) === 2 ? ' is-backup' : ''}`}
        style={{ left: `${left}%`, width: `${width}%` }} onClick={() => onPick(segment)}
        aria-label={`Gravação de ${segment.startTime.slice(11)} a ${segment.endTime.slice(11)}`} title={`${segment.startTime.slice(11)} – ${segment.endTime.slice(11)}`} />;
    })}
  </div>;
}

export function RecordingsView() {
  const { proxy, selected, active } = useAddin();
  const code = selected.deviceCode;
  const today = GET_TODAY_OPTION();
  const initial = { label: today.label, ...today.getRange() };
  const [range, setRange] = useState(initial);
  const [channel, setChannel] = useState('1');
  const [storage, setStorage] = useState('0');
  const [current, setCurrent] = useState(null);
  const [tasks, setTasks] = useState(() => readTasks().filter((task) => task.deviceCode === code));
  const [taskError, setTaskError] = useState(null);

  const detail = useAsync(() => proxy.call('device.detail', { deviceCode: code }), [code]);
  const timeZone = Number(detail.data?.timeZone ?? -3);
  const channels = videoChannels(detail.data, selected);
  const channelKey = channels.map((item) => item.number).join(',');
  // Canal 1 pode estar fora de uso: cai para o primeiro canal em uso.
  useEffect(() => {
    if (channels.length && !channels.some((item) => String(item.number) === channel)) setChannel(String(channels[0].number));
  }, [channelKey]);
  const day = isoDay(range.from);
  const list = useAsync(() => proxy.call('video.list', {
    deviceCode: code, startTime: `${day} 00:00:00`, endTime: `${day} 23:59:59`, channelNo: Number(channel), streamType: 0, storeType: Number(storage)
  }), [code, day, channel, storage]);

  const segments = useMemo(() => videoItems(list.data).map((item, index) => ({ ...item, id: `${item.channelNo}-${item.startTime}-${item.storeType}-${index}` })), [list.data]);
  const playing = segments.find((segment) => segment.id === current) || null;

  useEffect(() => { setCurrent(null); }, [day, channel, storage]);

  const requestPlayback = useCallback(() => proxy.call('playback.url', {
    deviceCode: code, startTime: playing.startTime, endTime: playing.endTime, fileSize: playing.fileSize, channelNo: playing.channelNo,
    streamType: Number(playing.streamType) === 2 ? 1 : 0, storeType: playing.storeType, ...(playing.avEncoding || {})
  }), [proxy, code, playing]);

  const updateTasks = (updater) => setTasks((currentTasks) => {
    const next = updater(currentTasks);
    writeTasks([...next, ...readTasks().filter((task) => task.deviceCode !== code)]);
    return next;
  });

  const createDownload = async (segment) => {
    setTaskError(null);
    try {
      const productKey = detail.data?.productKey;
      const task = await proxy.call('download.create', {
        deviceCode: code, productKey, channelNo: segment.channelNo, startTime: segment.startTime, endTime: segment.endTime,
        storeType: segment.storeType, mediaType: segment.mediaType ?? 0, streamType: Number(segment.streamType) === 2 ? 1 : 0
      });
      updateTasks((list) => [{ ...task, deviceCode: code, channelNo: segment.channelNo, startTime: segment.startTime, endTime: segment.endTime, createdAt: new Date().toISOString(), downloadStatus: 0, urls: [] }, ...list]);
    } catch (error) {
      setTaskError(error);
    }
  };

  const pollTasks = useCallback(async () => {
    const pending = tasks.filter((task) => Number(task.downloadStatus) === 0);
    if (!pending.length) return;
    const results = await runSequential(pending, (task) => proxy.call('download.query', { deviceCode: code, taskId: task.taskId, taskToken: task.taskToken }));
    updateTasks((list) => list.map((task) => {
      const found = results.find((result) => result.item.taskId === task.taskId);
      if (!found?.value) return found?.error?.raw === 'no_this_task' ? { ...task, downloadStatus: 3 } : task;
      return { ...task, downloadStatus: found.value.downloadStatus, urls: found.value.downloadUrlList || [], errorMsg: found.value.errorMsg };
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, proxy, code]);
  usePolling(pollTasks, 15_000, active && tasks.some((task) => Number(task.downloadStatus) === 0));

  const deleteTask = async (task) => {
    try {
      await proxy.call('download.delete', { deviceCode: code, taskId: task.taskId, taskToken: task.taskToken });
    } catch { /* tarefa já removida na HAT-Cloud */ }
    updateTasks((list) => list.filter((item) => item.taskId !== task.taskId));
  };

  const channelItems = channels.map((item) => ({ id: String(item.number), title: item.name, children: `${item.name} (canal ${item.number})` }));

  return <>
    <div className="hikv-filters">
      <DateRange id="hikv-rec-day" name="dia" value={range} defaultValue={initial} options={RANGE_OPTIONS} hasApplyButton
        onChange={(value) => value?.from && setRange({ ...value, to: value.from })} />
      <div className="hikv-select-inline"><Select id="hikv-rec-channel" title="Canal" label="Canal" items={channelItems.length ? channelItems : [{ id: '1', title: 'CH1', children: 'CH1' }]}
        value={channel} forceSelection onChange={(value) => value && setChannel(value)} /></div>
      <div className="hikv-select-inline"><Select id="hikv-rec-storage" title="Armazenamento" label="Armazenamento" items={STORAGE} value={storage} forceSelection onChange={(value) => value && setStorage(value)} /></div>
      <Button type="tertiary" onClick={list.reload} disabled={list.loading}>Atualizar</Button>
    </div>
    <p className="hikv-muted">Gravações no cartão do equipamento, em horário do dispositivo (UTC{timeZone >= 0 ? '+' : ''}{timeZone}). A consulta exige a câmera online.</p>
    <ErrorBanner error={list.error} onRetry={list.reload} title="Falha ao listar gravações" />
    <Section id="hikv-timeline" title={`Linha do tempo · ${day.split('-').reverse().join('/')}`}>
      <Timeline day={day} segments={segments} timeZone={timeZone} current={current} onPick={(segment) => setCurrent(segment.id)} />
    </Section>
    {playing && <Section id="hikv-playback" title={`Reprodução · ${channelLabel(selected.channels, playing.channelNo)} · ${playing.startTime.slice(11)}–${playing.endTime.slice(11)}`}
      actions={<Button type="secondary" onClick={() => createDownload(playing)}>Baixar este trecho</Button>}>
      <HlsPlayer key={playing.id} label={`Gravação ${channelLabel(selected.channels, playing.channelNo)}`} live={false} maxSeconds={1800} requestUrl={requestPlayback} active={active} />
    </Section>}
    <Section id="hikv-recordings" title="Arquivos gravados" description={`${segments.length} trecho(s) encontrado(s).`}>
      <DataTable rows={segments} isLoading={list.loading} empty="Nenhuma gravação neste dia/canal." active={current || undefined} onClick={(id) => setCurrent(id || null)} columns={[
        ['start', 'Início', (segment) => segment.startTime],
        ['end', 'Fim', (segment) => segment.endTime],
        ['channel', 'Canal', (segment) => channelLabel(selected.channels, segment.channelNo)],
        ['media', 'Conteúdo', (segment) => MEDIA[segment.mediaType] || '—'],
        ['stream', 'Fluxo', (segment) => (Number(segment.streamType) === 2 ? 'Secundário' : 'Principal')],
        ['store', 'Armazenamento', (segment) => (Number(segment.storeType) === 2 ? 'Recuperação' : 'Principal')],
        ['event', 'Evento', (segment) => (Number(segment.eventCode) ? <Pill type="warning">{segment.eventCode}</Pill> : '—')],
        ['size', 'Tamanho', (segment) => formatBytes(segment.fileSize)],
        ['actions', 'Ações', (segment) => <span className="hikv-inline-actions">
          <Button type="tertiary" onClick={() => setCurrent(segment.id)}>Reproduzir</Button>
          <Button type="tertiary" onClick={() => createDownload(segment)}>Baixar</Button>
        </span>]
      ]} />
    </Section>
    <Section id="hikv-downloads" title="Downloads solicitados" description="O equipamento envia o arquivo à nuvem; o status é consultado a cada 15 s.">
      <ErrorBanner error={taskError} title="Falha ao criar download" />
      {tasks.length === 0 ? <p className="hikv-muted">Nenhum download solicitado para esta câmera.</p>
        : <DataTable rows={tasks.map((task) => ({ ...task, id: task.taskId }))} columns={[
          ['created', 'Solicitado em', (task) => formatDateTime(new Date(task.createdAt))],
          ['window', 'Trecho', (task) => `${channelLabel(selected.channels, task.channelNo)} · ${task.startTime} – ${task.endTime.slice(11)}`],
          ['status', 'Status', (task) => {
            const meta = DOWNLOAD_STATUS[task.downloadStatus] || { label: 'Desconhecido', tone: 'default' };
            return <Pill type={meta.tone}>{meta.label}</Pill>;
          }],
          ['files', 'Arquivos', (task) => (task.urls?.length ? <span className="hikv-inline-actions">{task.urls.map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" download>Arquivo {index + 1}</a>)}</span> : task.errorMsg || '—')],
          ['actions', 'Ações', (task) => <Button type="tertiary-destructive" onClick={() => deleteTask(task)}>Excluir</Button>]
        ]} />}
      {tasks.some((task) => Number(task.downloadStatus) === 0) && <Banner type="info" size="S">Downloads em andamento continuam no equipamento mesmo se você sair da página.</Banner>}
    </Section>
  </>;
}
