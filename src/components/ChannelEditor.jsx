import React, { useEffect, useState } from 'react';
import { Banner, Button, Card, Checkbox, TextInput, Waiting } from '@geotab/zenith';
import { ErrorBanner } from './common.jsx';
import { MAX_CHANNEL_NAME, cameraChannels } from '../domain/channels.js';
import { useAddin, useAsync } from '../hooks.js';

// Edição dos canais de uma câmera: marca quais têm câmera física (os demais somem das telas e
// seus alarmes de canal são ocultados) e dá um nome a cada canal.
export function ChannelEditor({ camera, onClose }) {
  const { proxy, saveChannels } = useAddin();
  const detail = useAsync(() => proxy.call('device.detail', { deviceCode: camera.deviceCode }), [camera.deviceCode]);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!detail.data) return;
    setDraft(cameraChannels(detail.data, camera.channels).map((channel) => ({
      number: channel.number, defaultName: channel.defaultName, name: camera.channels?.[channel.number]?.name || '', inUse: channel.inUse
    })));
  }, [detail.data, camera.channels]);

  const update = (number, patch) => setDraft((list) => list.map((item) => (item.number === number ? { ...item, ...patch } : item)));
  const inUse = (draft || []).filter((item) => item.inUse).length;

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      await saveChannels(camera.id, Object.fromEntries(draft.map((item) => [item.number, { name: item.name.trim(), inUse: item.inUse }])));
      setResult({ type: 'success', text: 'Canais salvos. As telas Ao vivo, Eventos e Gravações já usam a nova configuração.' });
    } catch (error) {
      setResult({ type: 'error', text: `Não foi possível salvar: ${error.message}. É preciso permissão para editar dados de add-ins no MyGeotab.` });
    } finally {
      setSaving(false);
    }
  };

  return <Card title={`Canais · ${camera.device.name} · ${camera.deviceCode}`} size="XL" fullWidth autoHeight scrollableContent={false}
    secondary={<Button type="tertiary" onClick={onClose}>Fechar</Button>}>
    <Card.Content>
      <p className="hikv-muted">Desmarque os canais sem câmera conectada: eles deixam de aparecer no vídeo ao vivo, nas gravações e no vídeo do evento, e os alarmes desses canais (como perda de sinal de vídeo) são ocultados. O nome vale para todos os usuários que veem este ativo.</p>
      <ErrorBanner error={detail.error} onRetry={detail.reload} title="Falha ao ler os canais do equipamento" />
      {detail.loading && <Waiting isLoading hideOverlay label="Lendo canais do equipamento" />}
      {draft && <form className="hikv-stack" onSubmit={(event) => { event.preventDefault(); save(); }}>
        <table className="hikv-channel-table">
          <thead><tr><th scope="col">Canal</th><th scope="col">Em uso</th><th scope="col">Nome do canal</th></tr></thead>
          <tbody>
            {draft.map((item) => <tr key={item.number}>
              <td>{item.defaultName} (canal {item.number})</td>
              <td><Checkbox id={`hikv-ch-use-${item.number}`} checked={item.inUse} ariaLabel={`Canal ${item.number} em uso`}
                onChange={(event) => update(item.number, { inUse: event.target.checked })}>{item.inUse ? 'Sim' : 'Não'}</Checkbox></td>
              <td><TextInput id={`hikv-ch-name-${item.number}`} label={`Nome do canal ${item.number}`} placeholder={item.defaultName}
                value={item.name} maxLength={MAX_CHANNEL_NAME} disabled={!item.inUse}
                onChange={(event) => update(item.number, { name: event.target.value })} /></td>
            </tr>)}
          </tbody>
        </table>
        {inUse === 0 && <Banner type="warning" size="S">Marque ao menos um canal em uso.</Banner>}
        {result && <Banner type={result.type} size="S">{result.text}</Banner>}
        <div className="hikv-inline-actions">
          <Button htmlType="submit" type="primary" disabled={saving || inUse === 0}>{saving ? 'Salvando…' : 'Salvar canais'}</Button>
          <Button type="secondary" onClick={onClose}>Cancelar</Button>
        </div>
      </form>}
    </Card.Content>
  </Card>;
}
