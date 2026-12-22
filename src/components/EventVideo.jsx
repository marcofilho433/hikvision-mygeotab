import React, { useMemo, useRef, useState } from 'react';
import { Banner, IconPlay, TextIconButton, Waiting } from '@geotab/zenith';
import { HlsPlayer } from './HlsPlayer.jsx';
import { ErrorBanner } from './common.jsx';
import { EVENT_POST_SECONDS, EVENT_PRE_SECONDS, channelRecording, eventVideoWindow, playbackBatches } from '../domain/eventVideo.js';
import { runSequential, useAddin, useAsync } from '../hooks.js';
import { videoChannels } from '../domain/channels.js';
import { videoItems } from '../views/RecordingsView.jsx';

// Compilado do evento: procura a gravação de cada canal na janela do evento (uma consulta por canal,
// em sequência) e reproduz todos os canais juntos com um único pedido de playback multicanal.
export function EventVideo({ date }) {
  const { proxy, selected, active } = useAddin();
  const code = selected.deviceCode;
  const pending = useRef(null);
  const [startToken, setStartToken] = useState(0);
  const detail = useAsync(() => proxy.call('device.detail', { deviceCode: code }), [code]);
  const timeZone = Number(detail.data?.timeZone ?? -3);
  const window = useMemo(() => (date && detail.data ? eventVideoWindow(date, timeZone) : null), [date?.getTime(), detail.data, timeZone]);

  const search = useAsync(async () => {
    const channels = videoChannels(detail.data, selected);
    const results = await runSequential(channels, (channel) => proxy.call('video.list', {
      deviceCode: code, ...window, channelNo: channel.number, streamType: 1, storeType: 0
    }));
    return results.map(({ item, value, error }) => (error ? { channel: item, error } : channelRecording(item, videoItems(value)) || { channel: item, empty: true }));
  }, [code, window?.startTime, window?.endTime, selected.channels], { enabled: Boolean(window) });

  const results = search.data || [];
  const recordings = results.filter((result) => result.streamType !== undefined);
  const empty = results.filter((result) => result.empty);
  const failed = results.filter((result) => result.error);

  const fetchUrls = (items) => Promise.all(playbackBatches(items).map((batch) => proxy.call('playback.batch', { deviceCode: code, ...window, ...batch })))
    .then((maps) => Object.assign({}, ...maps.map((map) => map || {})));

  const playAll = () => {
    const promise = fetchUrls(recordings);
    promise.catch(() => {});
    pending.current = { promise, unused: new Set(recordings.map((recording) => recording.channel.number)) };
    setStartToken((value) => value + 1);
  };

  // URL de playback é de uso único: o lote do "Reproduzir todos" serve cada canal uma vez; depois, pedido individual.
  const requestUrl = (recording) => () => {
    const number = recording.channel.number;
    const batch = pending.current;
    const source = batch && batch.unused.delete(number) ? batch.promise : fetchUrls([recording]);
    return source.then((map) => map[String(number)]);
  };

  if (!date) return <p className="hikv-muted">Evento sem horário: não é possível localizar a gravação.</p>;
  if (detail.error) return <ErrorBanner error={detail.error} onRetry={detail.reload} title="Falha ao ler os canais do equipamento" />;
  if (detail.loading || search.loading) return <Waiting isLoading hideOverlay label="Procurando gravações do evento nos canais" />;

  return <div className="hikv-stack">
    <p className="hikv-muted">
      Gravação do cartão do equipamento de {EVENT_PRE_SECONDS} s antes a {EVENT_POST_SECONDS} s depois do evento
      ({window.startTime.slice(11)} a {window.endTime.slice(11)}, horário do dispositivo), em todos os canais com vídeo. Exige a câmera online.
    </p>
    {recordings.length > 0 && <>
      <div className="hikv-inline-actions">
        <TextIconButton type="primary" icon={IconPlay} onClick={playAll}>Reproduzir todos os canais ({recordings.length})</TextIconButton>
      </div>
      <div className="hikv-grid hikv-grid--players">
        {recordings.map((recording) => <HlsPlayer key={recording.channel.number} compact live={false} maxSeconds={90} active={active}
          label={`${recording.channel.name} (canal ${recording.channel.number})`} requestUrl={requestUrl(recording)} startToken={startToken} />)}
      </div>
    </>}
    {recordings.length === 0 && failed.length === 0 && <Banner type="info" header="Sem vídeo para este evento">
      Não há gravação no cartão do equipamento no horário do evento (gravação sobrescrita, cartão ausente ou canal sem câmera).
    </Banner>}
    {recordings.length > 0 && empty.length > 0 && <p className="hikv-muted">Sem gravação neste horário: {empty.map((result) => result.channel.name).join(', ')}.</p>}
    <p className="hikv-muted">Canais exibidos conforme a configuração da aba Câmeras (canais fora de uso não são consultados).</p>
    {failed.length > 0 && <ErrorBanner error={failed[0].error} onRetry={search.reload}
      title={`Falha ao consultar gravações (${failed.map((result) => result.channel.name).join(', ')})`} />}
  </div>;
}
