import React, { useCallback, useState } from 'react';
import { Banner, Button, Card, IconCamera, Pill, Select, TextIconButton, TextInput, Waiting } from '@geotab/zenith';
import { HlsPlayer } from '../components/HlsPlayer.jsx';
import { TrackMap } from '../components/TrackMap.jsx';
import { ErrorBanner, FieldList, Section } from '../components/common.jsx';
import { formatDateTime, formatNumber, recordDate, relativeTime } from '../domain/format.js';
import { useAddin, useAsync, usePolling } from '../hooks.js';

const STREAMS = [
  { id: '1', title: 'Secundário (economiza dados)', children: 'Secundário (economiza dados)' },
  { id: '0', title: 'Principal (alta resolução)', children: 'Principal (alta resolução)' }
];

export function videoChannels(detail, pairing) {
  const list = (detail?.deviceChannelList || []).filter((channel) => Number(channel.channelType) === 0);
  const channels = list.length ? list : [{ channelNum: 1, channelName: 'CH1' }];
  return channels.map((channel) => ({
    number: Number(channel.channelNum),
    name: pairing?.channels?.[channel.channelNum] || channel.channelName || `CH${channel.channelNum}`
  }));
}

export function LiveView() {
  const { proxy, selected, active, goToVehicle } = useAddin();
  const code = selected.deviceCode;
  const [stream, setStream] = useState('1');
  const [captures, setCaptures] = useState([]);
  const [capturing, setCapturing] = useState(null);
  const [captureError, setCaptureError] = useState(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [messageResult, setMessageResult] = useState(null);

  const detail = useAsync(() => proxy.call('device.detail', { deviceCode: code }), [code]);
  const gps = useAsync(() => proxy.call('gps.latest', { deviceCode: code }), [code], { keepData: true });
  usePolling(gps.reload, 15_000, active);

  const channels = videoChannels(detail.data, selected);
  const requestLive = useCallback((channel) => () => proxy.call('live.url', { deviceCode: code, channelNo: channel, streamType: Number(stream) }), [proxy, code, stream]);

  const capture = async (channel) => {
    setCapturing(channel.number);
    setCaptureError(null);
    try {
      const result = await proxy.call('capture', { deviceCode: code, channelNo: channel.number, resolution: 4, quality: 2 });
      setCaptures((current) => [{ id: `${channel.number}-${Date.now()}`, channel: channel.name, url: result?.url, at: new Date(), size: result?.fileSize }, ...current].slice(0, 12));
    } catch (error) {
      setCaptureError(error);
    } finally {
      setCapturing(null);
    }
  };

  const sendMessage = async () => {
    setSending(true);
    setMessageResult(null);
    try {
      await proxy.call('text.send', { deviceCode: code, textMessage: message.trim(), type: 12 });
      setMessageResult({ type: 'success', text: 'Mensagem enviada ao equipamento (exibição e leitura em voz).' });
      setMessage('');
    } catch (error) {
      setMessageResult({ type: 'error', text: error.message });
    } finally {
      setSending(false);
    }
  };

  const point = gps.data;
  const when = recordDate(point);
  const status = detail.data?.deviceStatus;

  return <div className="hikv-live">
    <Section id="hikv-live-video" title={`Vídeo ao vivo · ${selected.device.name}`}
      description="Cada canal pede uma URL de uso único (válida por 60 s). A reprodução encerra sozinha após 5 minutos para economizar o plano de dados."
      actions={<div className="hikv-inline-actions">
        <div className="hikv-select-inline"><Select id="hikv-stream" title="Qualidade" label="Qualidade" items={STREAMS} value={stream} forceSelection onChange={(value) => value && setStream(value)} /></div>
        <Button type="secondary" onClick={() => goToVehicle('map', selected.geotabDeviceId)}>Ver no mapa do MyGeotab</Button>
      </div>}>
      {status === 2 && <Banner type="info" header="Câmera em dormência">O veículo está desligado; o vídeo ao vivo só fica disponível com a ignição ligada.</Banner>}
      {status === 0 && <Banner type="warning" header="Câmera offline">Sem conexão com a HAT-Cloud. O vídeo ao vivo não está disponível.</Banner>}
      <ErrorBanner error={detail.error} onRetry={detail.reload} title="Falha ao ler os canais do equipamento" />
      {detail.loading ? <Waiting isLoading hideOverlay label="Lendo canais" /> : <div className="hikv-grid hikv-grid--players">
        {channels.map((channel) => <div key={`${channel.number}-${stream}`} className="hikv-channel">
          <HlsPlayer label={`${channel.name} (canal ${channel.number})`} requestUrl={requestLive(channel.number)} active={active} />
          <TextIconButton type="tertiary" icon={IconCamera} disabled={capturing !== null} onClick={() => capture(channel)}>
            {capturing === channel.number ? 'Capturando…' : 'Capturar foto'}
          </TextIconButton>
        </div>)}
      </div>}
    </Section>

    <div className="hikv-columns">
      <Card title="Telemetria em tempo real" size="L" fullWidth autoHeight scrollableContent={false}
        secondary={when ? <Pill type="info">{relativeTime(when)}</Pill> : null}>
        <Card.Content>
          <ErrorBanner error={gps.error} onRetry={gps.reload} title="Falha ao ler o GPS" />
          {point && <>
            <div className="hikv-kpis">
              <div><span>Velocidade</span><strong>{formatNumber(point.speed, 'km/h')}</strong></div>
              <div><span>Ignição</span><strong>{String(point.accStatus) === '1' ? 'Ligada' : 'Desligada'}</strong></div>
              <div><span>Satélites</span><strong>{formatNumber(point.satelliteNum)}</strong></div>
              <div><span>Sinal 4G</span><strong>{formatNumber(point.communicateSignal, 'dBm')}</strong></div>
            </div>
            <p className="hikv-muted">Reportado em {formatDateTime(when)} · atualização a cada 15 s.</p>
            <TrackMap current={point} height={260} label="Posição atual da câmera" />
            <details className="hikv-details">
              <summary>Todos os campos do último GPS</summary>
              <FieldList record={point} />
            </details>
          </>}
        </Card.Content>
      </Card>

      <div className="hikv-stack">
        <Card title="Fotos capturadas" size="L" fullWidth autoHeight scrollableContent={false}>
          <Card.Content>
            <ErrorBanner error={captureError} title="Falha ao capturar a foto" />
            {captures.length === 0 ? <p className="hikv-muted">Use “Capturar foto” em um canal. As fotos ficam disponíveis por 10 minutos.</p>
              : <div className="hikv-gallery">
                {captures.map((item) => <figure key={item.id}>
                  <a href={item.url} target="_blank" rel="noopener noreferrer"><img src={item.url} alt={`Foto do ${item.channel} às ${item.at.toLocaleTimeString('pt-BR')}`} loading="lazy" /></a>
                  <figcaption>{item.channel} · {item.at.toLocaleTimeString('pt-BR')}</figcaption>
                </figure>)}
              </div>}
          </Card.Content>
        </Card>

        <Card title="Mensagem para o motorista" size="L" fullWidth autoHeight scrollableContent={false}>
          <Card.Content>
            <form className="hikv-message" onSubmit={(event) => { event.preventDefault(); if (message.trim()) sendMessage(); }}>
              <TextInput id="hikv-message" label="Texto (exibido e lido em voz pelo equipamento)" value={message} maxLength={120}
                onChange={(event) => setMessage(event.target.value)} />
              <Button htmlType="submit" type="primary" disabled={sending || !message.trim()}>{sending ? 'Enviando…' : 'Enviar'}</Button>
            </form>
            {messageResult && <Banner type={messageResult.type} size="S">{messageResult.text}</Banner>}
          </Card.Content>
        </Card>
      </div>
    </div>
  </div>;
}
