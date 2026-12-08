import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const pluginActions = {
  async checkPlugin() {
    try {
      const res = await api('/spark-dash/api/plugin');
      store.set('plugin', { info: res });
    } catch (e) {
      store.set('plugin', { info: { ok: false, error: message(e) } });
    }
  },

  async applyPluginUpdate() {
    store.set('plugin', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/plugin/apply');
      if (res.ok) {
        store.set('plugin', {
          busy: false,
          note: { tone: 'ok', text: `${translate('updateDone')} · ${res.from} → ${res.to}` },
        });
        await actions.checkPlugin();
      } else {
        store.set('plugin', { busy: false, note: { tone: 'bad', text: `${translate('error')}: ${res.error}` } });
      }
    } catch (e) {
      store.set('plugin', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async rollbackPlugin() {
    store.set('plugin', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/plugin/rollback');
      store.set('plugin', {
        busy: false,
        note: res.ok ? { tone: 'ok', text: `${translate('rollbackDone')} → v${res.restored}` } : { tone: 'bad', text: res.error ?? '' },
      });
      await actions.checkPlugin();
    } catch (e) {
      store.set('plugin', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async restartApp(force) {
    store.set('ui', { restartNote: null });
    try {
      const res = await post('/spark-dash/api/restart', { confirm: true, force: Boolean(force) });
      if (res.ok) store.set('ui', { restartOpen: false, restartNote: { tone: 'ok', text: translate('restarting') } });
      else if (res.running) {
        store.set('ui', { restartRunning: res.running, restartNote: { tone: 'bad', text: `${res.running} ${translate('restartRunning')}` } });
      } else store.set('ui', { restartNote: { tone: 'bad', text: res.error ?? 'failed' } });
    } catch (e) {
      store.set('ui', { restartNote: { tone: 'bad', text: message(e) } });
    }
  },
};
