import test from 'node:test';
import assert from 'node:assert/strict';
import { describeAlarm, ALARM_TYPES, CATEGORIES } from '../src/domain/alarms.js';
import { describeFields, fieldLabel } from '../src/domain/fields.js';
import {
  formatBytes, normalizePosition, parseHatTime, recordDate, splitWindow, summarizeTrack, toHatDeviceTime, toHatUtc
} from '../src/domain/format.js';

test('datas HAT: UTC, fuso do dispositivo e formatos curtos', () => {
  const date = new Date(Date.UTC(2026, 11, 22, 15, 4, 5));
  assert.equal(toHatUtc(date), '2026-12-22 15:04:05');
  assert.equal(toHatDeviceTime(date, -3), '2026-12-22 12:04:05');
  assert.equal(parseHatTime('2026-12-22 12:04:05', -3).toISOString(), date.toISOString());
  assert.equal(parseHatTime('26-12-22-15-04-05').toISOString(), date.toISOString());
  assert.equal(parseHatTime('261222150405').toISOString(), date.toISOString());
  assert.equal(parseHatTime('inválido'), null);
  // utcTime prevalece sobre o horário local do dispositivo
  assert.equal(recordDate({ utcTime: '2026-12-22 15:04:05', time: '2026-12-22 12:04:05', timeZone: -3 }).toISOString(), date.toISOString());
  assert.equal(recordDate({ collectTime: '2026-12-22 12:04:05', timeZone: -3 }).toISOString(), date.toISOString());
});

test('posição: hemisfério S/W prevalece sobre o sinal (dado real da câmera de teste)', () => {
  assert.deepEqual(normalizePosition({ latitude: 25.39, longitude: 49.24, divisionNS: 'S', divisionEW: 'W' }), { latitude: -25.39, longitude: -49.24 });
  assert.deepEqual(normalizePosition({ latitude: -25.39, longitude: -49.24 }), { latitude: -25.39, longitude: -49.24 });
  assert.equal(normalizePosition({ latitude: 0, longitude: 0 }), null);
  assert.equal(normalizePosition({ latitude: 'x', longitude: 1 }), null);
});

test('janelas respeitam o limite de período da API', () => {
  const from = new Date(Date.UTC(2026, 0, 1));
  const to = new Date(Date.UTC(2026, 0, 20));
  const windows = splitWindow(from, to, 7 * 86_400_000);
  assert.equal(windows.length, 3);
  for (const [start, end] of windows) assert.ok(end - start <= 7 * 86_400_000);
  assert.equal(windows[0][0].getTime(), from.getTime());
  assert.equal(windows.at(-1)[1].getTime(), to.getTime() - 1000);
});

test('resumo de trajeto descarta saltos e calcula velocidades', () => {
  const summary = summarizeTrack([
    { latitude: -25.39, longitude: -49.24, speed: 0, accStatus: 1, totalMileage: 100 },
    { latitude: -25.40, longitude: -49.24, speed: 40, accStatus: 1, totalMileage: 101 },
    { latitude: -20, longitude: -40, speed: 60, accStatus: 0, totalMileage: 102 }
  ]);
  assert.equal(summary.points, 3);
  assert.ok(summary.distanceKm > 1 && summary.distanceKm < 1.2);
  assert.equal(summary.maxSpeed, 60);
  assert.equal(summary.avgMovingSpeed, 50);
  assert.equal(summary.odometerKm, 2);
});

test('alarmes: catálogo traduzido e fallback para tipos desconhecidos', () => {
  assert.equal(describeAlarm({ type: -30, subType: 21 }).label, 'Perda de sinal de vídeo');
  assert.equal(describeAlarm({ type: 100, subType: 21 }).category, 'adas');
  const unknown = describeAlarm({ type: 999, subType: 1 });
  assert.equal(unknown.category, 'other');
  for (const [key, value] of ALARM_TYPES) assert.ok(CATEGORIES[value.category], `categoria inválida em ${key}`);
});

test('campos: rótulos pt-BR, ocultos e desconhecidos preservados', () => {
  const fields = describeFields({ speed: 42, novoCampo: 'x', vazio: '' });
  const keys = fields.map(([, , key]) => key);
  assert.ok(keys.includes('speed'));
  assert.ok(keys.includes('novoCampo'));
  assert.ok(!keys.includes('vazio'));
  assert.notEqual(fieldLabel('speed'), 'speed');
  assert.equal(fieldLabel('novoCampo'), 'novoCampo');
  assert.equal(formatBytes(1536).replace(/\s/g, ' '), '1,5 KB');
});

test('ID Hikvision: lê a propriedade personalizada do ativo', async () => {
  const { hikvisionIdOf, hikvisionDeviceSearch } = await import('../proxy/src/hikvisionId.js');
  const prop = (name, value) => ({ property: { name }, ...(value === undefined ? {} : { value }) });
  assert.equal(hikvisionIdOf({ customProperties: [prop('Veiculo refrigerado', 'true'), prop('ID Hikvision', ' 16173306957 ')] }), '16173306957');
  assert.equal(hikvisionIdOf({ customProperties: [prop('id  hikvision', '16173306957')] }), '16173306957');
  assert.equal(hikvisionIdOf({ customProperties: [prop('ID Hikvision')] }), null);
  assert.equal(hikvisionIdOf({ customProperties: [prop('ID Hikvision', 'abc')] }), null);
  assert.equal(hikvisionIdOf({}), null);
  const search = hikvisionDeviceSearch([{ id: 'g1' }], '2026-12-22T00:00:00.000Z');
  assert.deepEqual(search.search, { fromDate: '2026-12-22T00:00:00.000Z', groups: [{ id: 'g1' }] });
  assert.ok(search.propertySelector.fields.includes('customProperties'));
});

test('vídeo do evento: janela no fuso do dispositivo, canal com codificação e lotes de até 4', async () => {
  const { eventVideoWindow, channelRecording, playbackBatches } = await import('../src/domain/eventVideo.js');
  const when = new Date('2026-12-22T12:30:24Z');
  assert.deepEqual(eventVideoWindow(when, -3, Date.parse('2027-01-01')), { startTime: '2026-12-22 09:30:09', endTime: '2026-12-22 09:30:39' });
  assert.equal(eventVideoWindow(when, -3, Date.parse('2026-12-22T12:30:30Z')).endTime, '2026-12-22 09:30:30');
  const enc = { audioEncoderType: 7, audioNum: 1, audioSamplingRate: 0, audioBitWidth: 1, videoEncoderType: 98 };
  const ch = (number) => ({ number, name: `CH${number}` });
  const rec = channelRecording(ch(1), [{ mediaType: 1 }, { mediaType: 0, streamType: 0, storeType: 1, avEncoding: enc }]);
  assert.deepEqual(rec, { channel: ch(1), streamType: 0, storeType: 1, encoding: { channelNo: 1, ...enc } });
  assert.equal(channelRecording(ch(2), []), null);
  assert.equal(channelRecording(ch(2), [{ mediaType: 2, streamType: 2, storeType: 1 }]).encoding, null);
  const many = [1, 2, 3, 4, 5].map((n) => ({ channel: ch(n), streamType: 0, storeType: 1, encoding: n === 5 ? null : { channelNo: n, ...enc } }));
  const batches = playbackBatches(many);
  assert.deepEqual(batches.map((b) => b.channelNoList), [[1, 2, 3, 4], [5]]);
  assert.equal(batches[0].chEncodingList.length, 4);
  assert.equal(batches[1].chEncodingList, undefined);
});

test('canais: em uso por padrão, nomes, filtro de canais e alarmes de canal fora de uso', async () => {
  const { normalizeChannelConfig, cameraChannels, videoChannels, alarmOnUnusedChannel, channelLabel } = await import('../src/domain/channels.js');
  const detail = { deviceChannelList: [1, 2, 3, 4, 5].map((n) => ({ channelNum: n, channelName: `CH${n}`, channelType: 0 })).concat({ channelNum: 9, channelType: 1 }) };
  assert.deepEqual(videoChannels(detail, { channels: {} }).map((c) => c.number), [1, 2, 3, 4, 5]);
  const config = normalizeChannelConfig({ 1: { name: ' Frontal ', inUse: true }, 2: 'Cabine', 3: { inUse: false }, 4: { inUse: false }, 5: { inUse: false }, 99: { name: 'x' } });
  assert.deepEqual(config[1], { name: 'Frontal', inUse: true });
  assert.deepEqual(config[2], { name: 'Cabine', inUse: true });
  assert.equal(config[99], undefined);
  assert.deepEqual(videoChannels(detail, { channels: config }).map((c) => `${c.number}:${c.name}`), ['1:Frontal', '2:Cabine']);
  assert.equal(cameraChannels(detail, config).length, 5);
  assert.equal(channelLabel(config, 3), 'CH3');
  assert.equal(alarmOnUnusedChannel({ chanNo: 3 }, config), true);
  assert.equal(alarmOnUnusedChannel({ chanNo: 1 }, config), false);
  assert.equal(alarmOnUnusedChannel({ chanNo: 0 }, config), false);
  assert.equal(alarmOnUnusedChannel({}, config), false);
  assert.equal(normalizeChannelConfig({ 1: { name: 'x'.repeat(60) } })[1].name.length, 40);
});

test('gravações em todos os canais: canais com trecho que cruza a janela', async () => {
  const { overlappingRecordings } = await import('../src/domain/eventVideo.js');
  const ch = (number) => ({ number, name: `CH${number}` });
  const seg = (channelNo, startTime, endTime) => ({ channelNo, startTime, endTime, mediaType: 0, streamType: 1, storeType: 1 });
  const segments = [seg(1, '2026-12-22 13:00:41', '2026-12-22 13:15:40'), seg(2, '2026-12-22 12:58:00', '2026-12-22 13:01:00'),
    seg(2, '2026-12-22 13:20:00', '2026-12-22 13:30:00'), seg(3, '2026-12-22 13:15:40', '2026-12-22 13:20:00')];
  const found = overlappingRecordings(segments, [ch(1), ch(2), ch(3)], { startTime: '2026-12-22 13:00:41', endTime: '2026-12-22 13:15:40' });
  assert.deepEqual(found.map((item) => item.channel.number), [1, 2]);
});
