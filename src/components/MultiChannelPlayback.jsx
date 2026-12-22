import React, { useRef, useState } from 'react';
import { IconPlay, TextIconButton } from '@geotab/zenith';
import { HlsPlayer } from './HlsPlayer.jsx';
import { playbackBatches } from '../domain/eventVideo.js';
import { useAddin } from '../hooks.js';

// Reprodução sincronizada de vários canais na mesma janela de tempo (horário do dispositivo), com um
// único pedido de playback multicanal por lote de até 4 canais.
export function MultiChannelPlayback({ window, recordings, maxSeconds = 90, idPrefix = 'multi' }) {
  const { proxy, selected, active } = useAddin();
  const code = selected.deviceCode;
  const pending = useRef(null);
  const [startToken, setStartToken] = useState(0);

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

  if (!recordings.length) return null;
  return <div className="hikv-stack">
    <div className="hikv-inline-actions">
      <TextIconButton type="primary" icon={IconPlay} onClick={playAll}>Reproduzir todos os canais ({recordings.length})</TextIconButton>
    </div>
    <div className="hikv-grid hikv-grid--players">
      {recordings.map((recording) => <HlsPlayer key={`${idPrefix}-${recording.channel.number}`} compact live={false} maxSeconds={maxSeconds} active={active}
        label={`${recording.channel.name} (canal ${recording.channel.number})`} requestUrl={requestUrl(recording)} startToken={startToken} />)}
    </div>
  </div>;
}
