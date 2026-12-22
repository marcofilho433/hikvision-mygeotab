import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banner, EmptyState, Header, IconRotateClockwise, Select, Tabs, Waiting } from '@geotab/zenith';
import { createProxyClient, DEFAULT_PROXY_URL } from './api/proxy.js';
import { loadDevices, loadPairings } from './api/geotab.js';
import { AddinContext } from './hooks.js';
import { FleetView } from './views/FleetView.jsx';
import { LiveView } from './views/LiveView.jsx';
import { EventsView } from './views/EventsView.jsx';
import { TrackView } from './views/TrackView.jsx';
import { RecordingsView } from './views/RecordingsView.jsx';
import { DeviceView } from './views/DeviceView.jsx';
import { PairingView } from './views/PairingView.jsx';

const TABS = [
  { id: 'fleet', name: 'Frota' },
  { id: 'live', name: 'Ao vivo' },
  { id: 'events', name: 'Eventos' },
  { id: 'track', name: 'Trajeto e telemetria' },
  { id: 'recordings', name: 'Gravações' },
  { id: 'device', name: 'Equipamento e dados' },
  { id: 'pairing', name: 'Vínculos' }
];
const CAMERA_TABS = new Set(['live', 'events', 'track', 'recordings', 'device']);

function proxyUrl() {
  try {
    return globalThis.localStorage?.getItem('hikv.proxyUrl') || DEFAULT_PROXY_URL;
  } catch {
    return DEFAULT_PROXY_URL;
  }
}

export function App({ initialApi, initialState, register }) {
  const proxy = useMemo(() => createProxyClient({ baseUrl: proxyUrl() }), []);
  const [api, setApi] = useState(initialApi);
  const [addinState, setAddinState] = useState(initialState);
  const [active, setActive] = useState(true);
  const [tab, setTab] = useState('fleet');
  const [devices, setDevices] = useState([]);
  const [pairings, setPairings] = useState([]);
  const [selectedCode, setSelectedCode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const loadRef = useRef(0);

  proxy.setApi(api);

  const loadCatalog = useCallback(async (nextApi = api, nextState = addinState) => {
    const request = ++loadRef.current;
    setLoading(true);
    setError(null);
    try {
      const groupFilter = typeof nextState?.getGroupFilter === 'function' ? nextState.getGroupFilter() : [];
      const [deviceList, pairingList] = await Promise.all([loadDevices(nextApi, groupFilter), loadPairings(nextApi)]);
      if (request !== loadRef.current) return;
      setDevices(deviceList);
      setPairings(pairingList);
    } catch (loadError) {
      if (request === loadRef.current) setError(loadError);
    } finally {
      if (request === loadRef.current) setLoading(false);
    }
  }, [api, addinState]);

  useEffect(() => {
    register((nextApi, nextState, blurred) => {
      if (blurred) {
        setActive(false);
        proxy.cancelPending();
        return;
      }
      setApi(nextApi);
      setAddinState(nextState);
      setActive(true);
      proxy.setApi(nextApi);
      loadCatalog(nextApi, nextState);
      setRefreshToken((value) => value + 1);
    });
    loadCatalog(initialApi, initialState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Câmeras visíveis = vínculos cujo veículo está no filtro de grupos atual do MyGeotab.
  const cameras = useMemo(() => {
    const byId = new Map(devices.map((device) => [device.id, device]));
    return pairings
      .filter((pairing) => byId.has(pairing.geotabDeviceId))
      .map((pairing) => ({ ...pairing, device: byId.get(pairing.geotabDeviceId) }))
      .sort((a, b) => String(a.device.name).localeCompare(String(b.device.name), 'pt-BR'));
  }, [devices, pairings]);

  useEffect(() => {
    if (cameras.length === 0) setSelectedCode(null);
    else if (!cameras.some((camera) => camera.deviceCode === selectedCode)) setSelectedCode(cameras[0].deviceCode);
  }, [cameras, selectedCode]);

  const selected = cameras.find((camera) => camera.deviceCode === selectedCode) || null;

  const goToVehicle = useCallback((page, deviceId) => {
    if (!deviceId || typeof addinState?.gotoPage !== 'function') return;
    if (page === 'map') addinState.gotoPage('map', { liveVehicleIds: [deviceId] });
    else addinState.gotoPage('tripsHistory', { devices: [deviceId] });
  }, [addinState]);

  const context = useMemo(() => ({
    api, state: addinState, proxy, active, devices, pairings, cameras, selected, refreshToken,
    selectCamera: (code, nextTab) => {
      setSelectedCode(code);
      if (nextTab) setTab(nextTab);
    },
    reloadCatalog: async () => {
      await loadCatalog();
      await proxy.refreshPairings();
    },
    goToVehicle,
    userName: null
  }), [api, addinState, proxy, active, devices, pairings, cameras, selected, refreshToken, loadCatalog, goToVehicle]);

  const cameraItems = cameras.map((camera) => ({
    id: camera.deviceCode,
    title: `${camera.device.name} · ${camera.deviceCode}`,
    children: `${camera.device.name} · ${camera.deviceCode}`
  }));

  const needsCamera = CAMERA_TABS.has(tab);
  return <AddinContext.Provider value={context}>
    <main className="hikv-app">
      <Header>
        <Header.Title pageName="Câmeras Hikvision" />
        <Header.Button id="hikv-refresh" icon={IconRotateClockwise} onClick={() => { loadCatalog(); setRefreshToken((value) => value + 1); }}>
          Atualizar
        </Header.Button>
      </Header>
      <div className="hikv-toolbar">
        <p className="hikv-toolbar__summary">
          {loading ? 'Carregando veículos e vínculos…' : `${cameras.length} câmera(s) vinculada(s) a veículos do filtro atual`}
        </p>
        {needsCamera && cameras.length > 0 && <div className="hikv-toolbar__camera">
          <Select id="hikv-camera" title="Câmera" label="Câmera" items={cameraItems} value={selectedCode || undefined}
            forceSelection onChange={(value) => value && setSelectedCode(value)} />
        </div>}
      </div>
      <Tabs tabs={TABS} activeTabId={tab} onTabChange={setTab} />
      <div className="hikv-content" role="tabpanel" aria-label={TABS.find((item) => item.id === tab)?.name}>
        {error && <Banner type="error" header="Falha ao carregar dados do MyGeotab" action={{ text: 'Tentar novamente', onClick: () => loadCatalog() }}>
          {error.message || String(error)}
        </Banner>}
        {loading && devices.length === 0 ? <div className="hikv-loading"><Waiting isLoading hideOverlay label="Carregando" /></div>
          : needsCamera && !selected ? <EmptyState description="Vincule uma câmera Hikvision a um veículo na aba Vínculos para ver vídeo e telemetria.">
            Nenhuma câmera vinculada no filtro atual
          </EmptyState>
            : <>
              {tab === 'fleet' && <FleetView />}
              {tab === 'live' && <LiveView key={selected?.deviceCode} />}
              {tab === 'events' && <EventsView key={selected?.deviceCode} />}
              {tab === 'track' && <TrackView key={selected?.deviceCode} />}
              {tab === 'recordings' && <RecordingsView key={selected?.deviceCode} />}
              {tab === 'device' && <DeviceView key={selected?.deviceCode} />}
              {tab === 'pairing' && <PairingView />}
            </>}
      </div>
    </main>
  </AddinContext.Provider>;
}
