import React from 'react';
import { createRoot } from 'react-dom/client';
import { LanguageProvider, UserFormatProvider } from '@geotab/zenith';
import './styles.css';
import { App } from './App.jsx';

// O MyGeotab injeta o <link> do CSS sem o "?v=" do index.html; o navegador então reaproveita o
// main.css da versão anterior (cache de ~10 min do GitHub Pages) com o JS novo. Aponta o link para a
// mesma versão do JS, forçando o CSS correspondente.
(function syncStylesheetVersion() {
  const version = typeof __ADDIN_VERSION__ === 'string' ? __ADDIN_VERSION__ : '';
  const script = document.currentScript?.src || [...document.scripts].map((item) => item.src).find((src) => /\/main\.js(\?|$)/.test(src));
  if (!version || !script) return;
  const base = script.replace(/main\.js(\?.*)?$/, '');
  const target = `${base}main.css?v=${version}`;
  const links = [...document.querySelectorAll('link[rel="stylesheet"]')].filter((link) => link.href.startsWith(`${base}main.css`));
  if (links.some((link) => link.href === target)) return;
  if (links.length) links[0].href = target;
  else document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: target }));
}());

// Ponto de entrada do add-in MyGeotab (ciclo initialize → focus → blur).
window.geotab = window.geotab || {};
window.geotab.addin = window.geotab.addin || {};
window.geotab.addin.hikvisionVideotelemetria = function hikvisionVideotelemetria() {
  let root = null;
  let api = null;
  let state = null;
  let update = null;
  let initialized = false;
  return {
    initialize(myApi, myState, callback) {
      api = myApi;
      state = myState;
      callback();
    },
    focus(myApi, myState) {
      api = myApi;
      state = myState;
      if (!initialized) {
        initialized = true;
        root = createRoot(document.getElementById('hikv-root'));
        root.render(<LanguageProvider language="pt-BR">
          <UserFormatProvider dateFormat="dd/MM/yyyy" timeFormat="HH:mm">
            <App initialApi={api} initialState={state} register={(fn) => { update = fn; }} />
          </UserFormatProvider>
        </LanguageProvider>);
        return;
      }
      update?.(api, state, false);
    },
    blur() {
      update?.(api, state, true);
    }
  };
};
