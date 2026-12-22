import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Banner, Button, IconPlay, IconVideo, TextIconButton, Waiting } from '@geotab/zenith';

// Player HLS. A URL da HAT-Cloud vale 60 s e só pode ser usada uma vez: ela é pedida apenas no
// clique em reproduzir e nunca reutilizada. A reprodução para sozinha após `maxSeconds` para
// economizar o plano de dados do equipamento.
export function HlsPlayer({ label, requestUrl, maxSeconds = 300, live = true, onError, compact = false, active = true, startToken = 0 }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const timerRef = useRef(null);
  const tokenRef = useRef(0);
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const [remaining, setRemaining] = useState(maxSeconds);

  const stop = useCallback((nextStatus = 'idle') => {
    tokenRef.current += 1;
    clearInterval(timerRef.current);
    hlsRef.current?.destroy();
    hlsRef.current = null;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    setStatus(nextStatus);
  }, []);

  useEffect(() => () => stop(), [stop]);
  useEffect(() => { if (!active) stop(); }, [active, stop]);

  const start = useCallback(async () => {
    stop('loading');
    const token = tokenRef.current;
    setMessage('');
    try {
      const url = await requestUrl();
      if (token !== tokenRef.current) return;
      if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new Error('O equipamento não retornou uma URL HLS segura.');
      const video = videoRef.current;
      if (Hls.isSupported()) {
        const hls = new Hls({ lowLatencyMode: live, liveSyncDurationCount: 2, maxBufferLength: live ? 10 : 30, manifestLoadingMaxRetry: 4 });
        hlsRef.current = hls;
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!data.fatal || token !== tokenRef.current) return;
          stop('error');
          const text = data.type === Hls.ErrorTypes.MEDIA_ERROR
            ? 'O navegador não decodificou o vídeo (codec não suportado).'
            : 'O fluxo de vídeo foi interrompido. Solicite novamente.';
          setMessage(text);
          onError?.(text);
        });
        hls.loadSource(url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url;
      } else {
        throw new Error('Este navegador não reproduz HLS.');
      }
      await video.play().catch(() => {});
      if (token !== tokenRef.current) return;
      setStatus('playing');
      setRemaining(maxSeconds);
      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        const left = maxSeconds - Math.floor((Date.now() - startedAt) / 1000);
        setRemaining(left);
        if (left <= 0) stop('stopped');
      }, 1000);
    } catch (error) {
      if (token !== tokenRef.current) return;
      stop('error');
      setMessage(error?.message || 'Não foi possível iniciar o vídeo.');
      onError?.(error?.message);
    }
  }, [live, maxSeconds, onError, requestUrl, stop]);

  // Permite iniciar vários players juntos (ex.: todos os canais de um evento) a partir de um único clique.
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => { if (startToken) startRef.current(); }, [startToken]);

  const playing = status === 'playing';
  return <figure className={`hikv-player${compact ? ' hikv-player--compact' : ''}`} aria-label={label}>
    <div className="hikv-player__stage">
      <video ref={videoRef} className="hikv-player__video" muted playsInline controls={playing} aria-label={`Vídeo ${label}`} />
      {status === 'loading' && <div className="hikv-player__overlay"><Waiting isLoading hideOverlay label="Conectando à câmera" /></div>}
      {(status === 'idle' || status === 'stopped' || status === 'error') && <div className="hikv-player__overlay hikv-player__overlay--idle">
        <IconVideo size="huge" />
        <span>{status === 'stopped' ? 'Reprodução encerrada para economizar dados' : live ? 'Vídeo ao vivo desligado' : 'Selecione e reproduza'}</span>
      </div>}
      {playing && live && <span className="hikv-player__live" aria-live="polite">AO VIVO · {Math.max(remaining, 0)} s</span>}
    </div>
    <figcaption className="hikv-player__bar">
      <strong>{label}</strong>
      {playing || status === 'loading'
        ? <Button type="secondary" onClick={() => stop()}>Parar</Button>
        : <TextIconButton type="primary" icon={IconPlay} onClick={start}>{status === 'stopped' || status === 'error' ? 'Reproduzir novamente' : 'Reproduzir'}</TextIconButton>}
    </figcaption>
    {status === 'error' && message && <Banner type="error" size="S">{message}</Banner>}
  </figure>;
}
