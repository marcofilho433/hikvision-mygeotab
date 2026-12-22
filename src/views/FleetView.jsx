import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Pill, Summaries, SummaryTile, SummaryTileType } from '@geotab/zenith';
import { loadStatusInfo } from '../api/geotab.js';
import { isCancelled } from '../api/proxy.js';
import { DataTable, ErrorBanner, Section, StatusPill } from '../components/common.jsx';
import { formatNumber, mapsLink, normalizePosition, recordDate, relativeTime } from '../domain/format.js';
import { runSequential, useAddin, usePolling } from '../hooks.js';

const REFRESH_MS = 60_000;
const MAX_POSITIONS = 40; // acima disso, a frota mostra só o status (uma chamada em lote)

export function FleetView() {
  const { api, proxy, cameras, active, selectCamera, goToVehicle, refreshToken } = useAddin();
  const [status, setStatus] = useState({});
  const [latest, setLatest] = useState({});
  const [geotab, setGeotab] = useState(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (cameras.length === 0) {
      setLoading(false);
      return;
    }
    const request = ++requestRef.current;
    setError(null);
    try {
      const codes = cameras.map((camera) => camera.deviceCode);
      const [statusMap, infoMap] = await Promise.all([
        proxy.call('devices.status', { deviceCodeList: codes.slice(0, 100) }),
        loadStatusInfo(api, cameras.map((camera) => camera.geotabDeviceId)).catch(() => new Map())
      ]);
      if (request !== requestRef.current) return;
      setStatus(statusMap || {});
      setGeotab(infoMap);
      setLoading(false);
      // Posição apenas de câmeras online/dormindo, em série, para não estourar o limite da HAT-Cloud.
      const reachable = cameras.filter((camera) => [1, 2].includes(Number(statusMap?.[camera.deviceCode]))).slice(0, MAX_POSITIONS);
      const results = await runSequential(reachable, (camera) => proxy.call('gps.latest', { deviceCode: camera.deviceCode }));
      if (request !== requestRef.current) return;
      setLatest((current) => {
        const next = { ...current };
        results.forEach(({ item, value }) => { if (value) next[item.deviceCode] = value; });
        return next;
      });
      setUpdatedAt(new Date());
    } catch (loadError) {
      if (request === requestRef.current && !isCancelled(loadError)) {
        setError(loadError);
        setLoading(false);
      }
    }
  }, [api, cameras, proxy]);

  useEffect(() => {
    if (active) load();
    return () => { requestRef.current += 1; };
  }, [load, active, refreshToken]);
  usePolling(load, REFRESH_MS, active && cameras.length > 0);

  const counts = cameras.reduce((acc, camera) => {
    const value = Number(status[camera.deviceCode]);
    if (value === 1) acc.online += 1;
    else if (value === 2) acc.sleep += 1;
    else acc.offline += 1;
    return acc;
  }, { online: 0, sleep: 0, offline: 0 });

  const rows = cameras.map((camera) => ({ id: camera.deviceCode, camera, gps: latest[camera.deviceCode], info: geotab.get(camera.geotabDeviceId) }));

  return <>
    <Summaries>
      <SummaryTile title="Câmeras vinculadas" isLoading={loading}>{cameras.length}</SummaryTile>
      <SummaryTile title="Online" tileType={SummaryTileType.Success} isLoading={loading}>{counts.online}</SummaryTile>
      <SummaryTile title="Dormindo" tileType={SummaryTileType.Info} isLoading={loading}>{counts.sleep}</SummaryTile>
      <SummaryTile title="Offline ou sem status" tileType={counts.offline ? SummaryTileType.Warning : SummaryTileType.Default} isLoading={loading}>{counts.offline}</SummaryTile>
    </Summaries>
    <Section id="hikv-fleet" title="Situação da frota"
      description={`Status e última posição reportada pela câmera. Atualização automática a cada minuto${updatedAt ? ` · última às ${updatedAt.toLocaleTimeString('pt-BR')}` : ''}.`}>
      <ErrorBanner error={error} onRetry={load} />
      <DataTable rows={rows} isLoading={loading} empty="Nenhuma câmera vinculada aos veículos do filtro atual." columns={[
        ['vehicle', 'Veículo', ({ camera }) => <Button type="tertiary" onClick={() => selectCamera(camera.deviceCode, 'live')}>{camera.device.name}</Button>],
        ['code', 'Câmera (terminal)', ({ camera }) => camera.deviceCode],
        ['status', 'Status', ({ camera }) => <StatusPill status={status[camera.deviceCode]} />],
        ['last', 'Último GPS da câmera', ({ gps }) => gps ? relativeTime(recordDate(gps)) : '—'],
        ['speed', 'Velocidade', ({ gps }) => gps ? formatNumber(gps.speed, 'km/h') : '—'],
        ['acc', 'Ignição', ({ gps }) => gps ? <Pill type={String(gps.accStatus) === '1' ? 'success' : 'default'}>{String(gps.accStatus) === '1' ? 'Ligada' : 'Desligada'}</Pill> : '—'],
        ['sat', 'Satélites', ({ gps }) => gps ? formatNumber(gps.satelliteNum) : '—'],
        ['signal', 'Sinal 4G', ({ gps }) => gps ? formatNumber(gps.communicateSignal ?? gps.positionSignalStrength, 'dBm') : '—'],
        ['go', 'Telemático Geotab', ({ info }) => info ? <Pill type={info.isDeviceCommunicating ? 'success' : 'warning'}>{info.isDeviceCommunicating ? 'Comunicando' : 'Sem comunicação'}</Pill> : '—'],
        ['where', 'Local', ({ gps, camera }) => {
          const position = normalizePosition(gps);
          return <span className="hikv-inline-actions">
            {position && <a href={mapsLink(position)} target="_blank" rel="noopener noreferrer">Ver posição</a>}
            <Button type="tertiary" onClick={() => goToVehicle('map', camera.geotabDeviceId)}>Mapa MyGeotab</Button>
          </span>;
        }]
      ]} />
    </Section>
  </>;
}
