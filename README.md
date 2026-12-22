# Câmeras Hikvision para MyGeotab

Add-in MyGeotab de videotelemetria e telemetria para câmeras Hikvision conectadas à HAT-Cloud (OpenAPI v2). Interface 100% em componentes [Zenith](https://developers.geotab.com/zenith-storybook/) e integrada à sessão, ao filtro de grupos e à navegação do MyGeotab.

## Funcionalidades

| Aba | Conteúdo | Fonte HAT-Cloud |
| --- | --- | --- |
| Frota | Status das câmeras dos ativos com `ID Hikvision`, último GPS, velocidade, ignição, satélites, sinal 4G, comunicação do GO | `device/status`, `gps/latest` |
| Ao vivo | Vídeo HLS por canal (principal/secundário), captura de foto, telemetria em tempo real, mensagem de texto/voz ao motorista | `device/preview`, `device/capture`, `gps/latest`, `device/sendText` |
| Eventos | Alarmes ADAS, DMS, condução (acelerômetro), ponto cego, emergência, cercas, sensores; evidências (foto/vídeo), **vídeo do evento em todos os canais** (gravação do cartão de 15 s antes a 15 s depois, playback multicanal sob demanda), GPS do evento, mapa | `alarm/list`, `alarm/attach`, `alarm/attach/resend`, `device/videoList`, `device/videoReplayBatchChannel` |
| Trajeto e telemetria | Trajeto GNSS, sobreposição de eventos, gráficos de velocidade/altitude/sinal, exportação CSV de todos os campos | `gps/list`, `alarm/list` |
| Gravações | Linha do tempo do cartão, reprodução HLS, download de trechos | `video/list`, `device/playback`, `video/download/*` |
| Equipamento e dados | Modelo, firmware, canais, fuso, veículo HAT, faces no equipamento, consumo de dados móveis | `device/list` (filtrada), `device/detail`, `car/query`, `queryFaceInfo`, `queryDayFlow`, `queryMonthFlow`, `flow/detail` |
| Câmeras | Ativos com `ID Hikvision`, presença na HAT-Cloud, status, modelo e firmware; **configuração de canais por câmera** (canais em uso + nome de cada canal, salva em AddInData `type = hikChannels` com os grupos do ativo). Canais fora de uso somem de Ao vivo, Gravações e Vídeo do evento, e seus alarmes (ex.: perda de sinal de vídeo) ficam ocultos em Eventos | `device/list` (filtrada) + `device/query` + `Device.customProperties` + `AddInData` |

## Isolamento de câmeras por cliente: parâmetro "ID Hikvision" (obrigatório)

A primeira versão do add-in listava todas as câmeras presentes na conta da API Hikvision (HAT-Cloud). Como a conta é compartilhada, clientes sem câmeras próprias conseguiam ver câmeras de outros clientes.

Para mitigar isso existe a propriedade personalizada de ativo **`ID Hikvision`** no MyGeotab, que recebe em texto (string) o ID da câmera (`deviceCode`/`terminalID` da HAT-Cloud, ex.: `16173306957`).

Regras:

1. Sempre que o add-in for carregado (e a cada `focus`/troca de filtro), ler os ativos (`Device`) da base que possuem `ID Hikvision` preenchido.
2. Carregar no add-in **somente** os ativos com ID de câmera Hikvision presente. Ativos sem o parâmetro, e câmeras da HAT-Cloud que não estejam no `ID Hikvision` de algum ativo visível ao usuário, **não devem aparecer** em nenhuma aba (frota, ao vivo, eventos, trajeto, gravações, equipamento, vínculos).
3. A lista completa da conta HAT-Cloud (`/v2/device/list/`) nunca é exibida ao usuário; quando usada, é filtrada pelos IDs dos ativos.
4. O proxy aplica a mesma regra no servidor: operação de câmera só é autorizada se o `deviceCode` estiver no `ID Hikvision` de um ativo visível para a sessão MyGeotab que fez a chamada. Filtrar só no frontend não basta.

Leitura no MyGeotab API:

```json
{"method": "Get", "params": {"typeName": "Device", "search": {"fromDate": "<agora UTC>"},
  "propertySelector": {"fields": ["id", "name", "licensePlate", "groups", "customProperties"]}}}
```

Em cada `Device`, procurar em `customProperties[]` o item cujo `property.name` é `ID Hikvision` (tipo `String`) e usar `value` (com `trim`). Item sem `value` = ativo sem câmera. Na base `logos_interna` a propriedade tem id `aErosOoqkxUWujoTf3KyrwQ` (conjunto `aBNVJBZSv_keV5oRe3KSPSQ`); localize pelo nome, pois o id muda entre bases.

O parâmetro `ID Hikvision` é a fonte de verdade do vínculo câmera ↔ veículo. Desde a v1.1 o add-in não usa mais `AddInData` (aba Vínculos da v1.0 removida), e a listagem de motoristas e grupos da conta HAT-Cloud foi retirada por expor dados de outros clientes.

## Arquitetura e segurança

- **Frontend** (este repositório, GitHub Pages): React 19 + `@geotab/zenith`, hls.js e Leaflet (tiles OpenStreetMap). Não contém credenciais da HAT-Cloud; o build falha se encontrar termos de segredo no bundle.
- **Proxy** (`proxy/`, Cloudflare Workers): assina as chamadas HMAC-SHA1 da HAT-Cloud. AccessKey/AccessSecret ficam apenas em `wrangler secret`.
  - Valida a sessão MyGeotab do usuário (`Get User`) e restringe bases (`ALLOWED_DATABASES`) e origens (`ALLOWED_ORIGINS` + `*.geotab.com`).
  - Operações de uma câmera só são aceitas se o `deviceCode` estiver no `ID Hikvision` de um ativo visível ao usuário (cache de 60 s, invalidado pelo botão Atualizar). A lista de dispositivos da conta é filtrada no servidor pelo mesmo conjunto.
  - Catálogo fechado de operações; sem endpoints destrutivos (exclusão de dispositivos, firmware, corte de combustível).
  - Limite de requisições: balde de fichas global, janela por usuário, cache com deduplicação, fila no cliente e polling conservador (frota 60 s, ao vivo 15 s).
- A regra de leitura do `ID Hikvision` fica em um único módulo ([`proxy/src/hikvisionId.js`](proxy/src/hikvisionId.js)), usado pelo add-in e pelo proxy.
- URLs de vídeo e anexos são temporárias e nunca persistidas.

Limites da HAT-Cloud respeitados pelo add-in: alarmes ≤ 7 dias por consulta (até 31 dias em janelas), GPS ≤ 1 dia por consulta (até 3 dias), consumo mensal ≤ 2 meses, URL ao vivo de uso único (60 s), anexos válidos por 10 min.

## Instalação no MyGeotab

Administração → Sistema → Configurações do sistema → Add-Ins → **Novo add-in** e cole o conteúdo de [`configuration.json`](https://marcofilho433.github.io/hikvision-mygeotab/configuration.json) (URL `https://marcofilho433.github.io/hikvision-mygeotab/index.html`). O menu **Câmeras Hikvision** aparece em Atividade.

## Desenvolvimento

```powershell
npm ci
npm test
npm run build
```

Proxy:

```powershell
npx wrangler secret put HAT_ACCESS_KEY --config proxy/wrangler.toml
npx wrangler secret put HAT_ACCESS_SECRET --config proxy/wrangler.toml
npx wrangler secret put TASK_TOKEN_SECRET --config proxy/wrangler.toml
npm run proxy:deploy
```

Para apontar o frontend para outro proxy: `localStorage.setItem('hikv.proxyUrl', 'https://...')` no console do add-in.
