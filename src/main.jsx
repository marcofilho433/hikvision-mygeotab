import React from 'react';
import { createRoot } from 'react-dom/client';
import { LanguageProvider, UserFormatProvider } from '@geotab/zenith';
import './styles.css';
import { App } from './App.jsx';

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
