import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { normalizePosition } from '../domain/format.js';

// Mapa do trajeto da câmera (Leaflet empacotado no add-in; mosaico OpenStreetMap).
// Usa apenas marcadores vetoriais, sem imagens externas.
export function TrackMap({ points = [], events = [], current = null, height = 380, label = 'Mapa do trajeto' }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);

  useEffect(() => {
    const map = L.map(containerRef.current, { zoomControl: true, attributionControl: true, preferCanvas: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; colaboradores do OpenStreetMap'
    }).addTo(map);
    map.setView([-15.78, -47.93], 4);
    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const path = points.map(normalizePosition).filter(Boolean).map((position) => [position.latitude, position.longitude]);
    const bounds = [];
    if (path.length > 1) {
      L.polyline(path, { color: '#0078d3', weight: 4, opacity: 0.85 }).addTo(layer);
      L.circleMarker(path[0], { radius: 6, color: '#1b7f3b', fillColor: '#1b7f3b', fillOpacity: 1 }).bindTooltip('Início').addTo(layer);
      L.circleMarker(path[path.length - 1], { radius: 6, color: '#25477b', fillColor: '#25477b', fillOpacity: 1 }).bindTooltip('Fim').addTo(layer);
      bounds.push(...path);
    }
    events.forEach((event) => {
      const position = normalizePosition(event.position || event);
      if (!position) return;
      const marker = L.circleMarker([position.latitude, position.longitude], {
        radius: 7, color: '#ffffff', weight: 2, fillColor: event.color || '#d6331f', fillOpacity: 1
      }).addTo(layer);
      if (event.label) marker.bindTooltip(event.label);
      bounds.push([position.latitude, position.longitude]);
    });
    const now = normalizePosition(current);
    if (now) {
      L.circleMarker([now.latitude, now.longitude], { radius: 9, color: '#ffffff', weight: 3, fillColor: '#0078d3', fillOpacity: 1 })
        .bindTooltip('Posição atual da câmera').addTo(layer);
      bounds.push([now.latitude, now.longitude]);
    }
    if (bounds.length === 1) map.setView(bounds[0], 15);
    else if (bounds.length > 1) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 16 });
  }, [points, events, current]);

  return <div className="hikv-map" ref={containerRef} style={{ height }} role="region" aria-label={label} />;
}
