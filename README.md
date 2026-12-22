# Câmeras Hikvision para MyGeotab

Add-in MyGeotab de videotelemetria e telemetria para câmeras Hikvision conectadas à HAT-Cloud (OpenAPI v2). Interface 100% em componentes [Zenith](https://developers.geotab.com/zenith-storybook/) e integrada à sessão, ao filtro de grupos e à navegação do MyGeotab.

## Funcionalidades

| Aba | Conteúdo | Fonte HAT-Cloud |
| --- | --- | --- |
| Frota | Status das câmeras vinculadas, último GPS, velocidade, ignição, satélites, sinal 4G, comunicação do GO | `device/status`, `gps/latest` |
| Ao vivo | Vídeo HLS por canal (principal/secundário), captura de foto, telemetria em tempo real, mensagem de texto/voz ao motorista | `device/preview`, `device/capture`, `gps/latest`, `device/sendText` |
| Eventos | Alarmes ADAS, DMS, condução (acelerômetro), ponto cego, emergência, cercas, sensores; evidências (foto/vídeo), GPS do evento, mapa | `alarm/list`, `alarm/attach`, `alarm/attach/resend` |
| Trajeto e telemetria | Trajeto GNSS, sobreposição de eventos, gráficos de velocidade/altitude/sinal, exportação CSV de todos os campos | `gps/list`, `alarm/list` |
| Gravações | Linha do tempo do cartão, reprodução HLS, download de trechos | `video/list`, `device/playback`, `video/download/*` |
| Equipamento e dados | Modelo, firmware, canais, fuso, veículo HAT, faces no equipamento, motoristas HAT, consumo de dados móveis | `device/list`, `device/detail`, `car/query`, `queryFaceInfo`, `driver/page`, `queryDayFlow`, `queryMonthFlow`, `flow/detail` |
| Vínculos | Associação câmera ↔ veículo MyGeotab (sugestão por placa) e nomes de canais | `device/list` + `AddInData` |

## Arquitetura e segurança

- **Frontend** (este repositório, GitHub Pages): React 19 + `@geotab/zenith`, hls.js e Leaflet (tiles OpenStreetMap). Não contém credenciais da HAT-Cloud; o build falha se encontrar termos de segredo no bundle.
- **Proxy** (`proxy/`, Cloudflare Workers): assina as chamadas HMAC-SHA1 da HAT-Cloud. AccessKey/AccessSecret ficam apenas em `wrangler secret`.
  - Valida a sessão MyGeotab do usuário (`Get User`) e restringe bases (`ALLOWED_DATABASES`) e origens (`ALLOWED_ORIGINS` + `*.geotab.com`).
  - Operações de uma câmera só são aceitas se ela estiver vinculada (AddInData) a um veículo visível ao usuário.
  - Catálogo fechado de operações; sem endpoints destrutivos (exclusão de dispositivos, firmware, corte de combustível).
  - Limite de requisições: balde de fichas global, janela por usuário, cache com deduplicação, fila no cliente e polling conservador (frota 60 s, ao vivo 15 s).
- **Vínculos** ficam em `AddInData` (`addInId` `akFVAfnO2VVgmW2isej8doA`, `type = "hikPairing"`).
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
