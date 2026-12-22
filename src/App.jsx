import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banner, EmptyState, Header, IconRotateClockwise, Select, Tabs, Waiting } from '@geotab/zenith';
import { createProxyClient, DEFAULT_PROXY_URL } from './api/proxy.js';
import { applyChannelConfigs, loadCameraDevices, loadChannelConfigs, saveChannelConfig } from './api/geotab.js';
import { normalizeChannelConfig } from './domain/channels.js';
import { AddinContext } from './hooks.js';
import { FleetView } from './views/FleetView.jsx';
import { LiveView } from './views/LiveView.jsx';
import { EventsView } from './views/EventsView.jsx';
import { TrackView } from './views/TrackView.jsx';
import { RecordingsView } from './views/RecordingsView.jsx';
import { DeviceView } from './views/DeviceView.jsx';
import { CamerasView } from './views/CamerasView.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';

const TABS = [
  { id: 'fleet', name: 'Frota' },
  { id: 'live', name: 'Ao vivo' },
  { id: 'events', name: 'Eventos' },
  { id: 'track', name: 'Trajeto e telemetria' },
  { id: 'recordings', name: 'Gravações' },
  { id: 'device', name: 'Equipamento e dados' },
  { id: 'cameras', name: 'Câmeras' }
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
  // Só ativos com a propriedade "ID Hikvision" preenchida (isolamento de câmeras por cliente).
  const [cameras, setCameras] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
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
      const cameraList = await loadCameraDevices(nextApi, groupFilter);
      // Falha ao ler a configuração de canais não impede o uso: todos os canais ficam em uso.
      const configs = cameraList.length ? await loadChannelConfigs(nextApi).catch(() => new Map()) : new Map();
      if (request !== loadRef.current) return;
      setCameras(applyChannelConfigs(cameraList, configs));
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

  useEffect(() => {
    if (cameras.length === 0) setSelectedId(null);
    else if (!cameras.some((camera) => camera.id === selectedId)) setSelectedId(cameras[0].id);
  }, [cameras, selectedId]);

  const selected = cameras.find((camera) => camera.id === selectedId) || null;

  const goToVehicle = useCallback((page, deviceId) => {
    if (!deviceId || typeof addinState?.gotoPage !== 'function') return;
    if (page === 'map') addinState.gotoPage('map', { liveVehicleIds: [deviceId] });
    else addinState.gotoPage('tripsHistory', { devices: [deviceId] });
  }, [addinState]);

  const context = useMemo(() => ({
    api, state: addinState, proxy, active, cameras, selected, refreshToken,
    selectCamera: (id, nextTab) => {
      setSelectedId(id);
      if (nextTab) setTab(nextTab);
    },
    reloadCatalog: async () => {
      await loadCatalog();
      await proxy.refreshPairings();
    },
    goToVehicle,
    saveChannels: async (cameraId, channels) => {
      const camera = cameras.find((item) => item.id === cameraId);
      if (!camera) throw new Error('Câmera não encontrada no filtro atual.');
      const id = await saveChannelConfig(api, camera, channels);
      const normalized = normalizeChannelConfig(channels);
      setCameras((list) => list.map((item) => (item.id === cameraId ? { ...item, channels: normalized, channelConfigId: id } : item)));
    },
    userName: null
  }), [api, addinState, proxy, active, cameras, selected, refreshToken, loadCatalog, goToVehicle]);

  const cameraItems = cameras.map((camera) => ({
    id: camera.id,
    title: `${camera.device.name} · ${camera.deviceCode}`,
    children: `${camera.device.name} · ${camera.deviceCode}`
  }));

  const needsCamera = CAMERA_TABS.has(tab);
  return <AddinContext.Provider value={context}>
    <main className="hikv-app">
      <Header>
        <Header.Title pageName="Câmeras Hikvision" />
        <Header.Button id="hikv-refresh" icon={IconRotateClockwise} onClick={async () => {
          // Invalida no proxy o cache de câmeras permitidas (ID Hikvision recém-preenchido) antes de recarregar.
          await proxy.refreshPairings();
          await loadCatalog();
          setRefreshToken((value) => value + 1);
        }}>
          Atualizar
        </Header.Button>
      </Header>
      <div className="hikv-toolbar">
        <p className="hikv-toolbar__summary">
          {loading ? 'Carregando ativos com câmera…' : `${cameras.length} ativo(s) com ID Hikvision no filtro atual`}
        </p>
        {needsCamera && cameras.length > 0 && <div className="hikv-toolbar__camera">
          <Select id="hikv-camera" title="Câmera" label="Câmera" items={cameraItems} value={selectedId || undefined}
            forceSelection onChange={(value) => value && setSelectedId(value)} />
        </div>}
      </div>
      <Tabs tabs={TABS} activeTabId={tab} onTabChange={setTab} />
      <div className="hikv-content" role="tabpanel" aria-label={TABS.find((item) => item.id === tab)?.name}>
        {error && <Banner type="error" header="Falha ao carregar dados do MyGeotab" action={{ text: 'Tentar novamente', onClick: () => loadCatalog() }}>
          {error.message || String(error)}
        </Banner>}
        {loading && cameras.length === 0 ? <div className="hikv-loading"><Waiting isLoading hideOverlay label="Carregando" /></div>
          : needsCamera && !selected ? <EmptyState description="Preencha a propriedade personalizada “ID Hikvision” do ativo com o ID da câmera para ver vídeo e telemetria.">
            Nenhum ativo com ID Hikvision no filtro atual
          </EmptyState>
            : <ErrorBoundary resetKey={`${tab}|${selected?.id}|${refreshToken}`}>
              {tab === 'fleet' && <FleetView />}
              {tab === 'live' && <LiveView key={selected?.id} />}
              {tab === 'events' && <EventsView key={selected?.id} />}
              {tab === 'track' && <TrackView key={selected?.id} />}
              {tab === 'recordings' && <RecordingsView key={selected?.id} />}
              {tab === 'device' && <DeviceView key={selected?.id} />}
              {tab === 'cameras' && <CamerasView />}
            </ErrorBoundary>}
      </div>
    </main>
  </AddinContext.Provider>;
}
