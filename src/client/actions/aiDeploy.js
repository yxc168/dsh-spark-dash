import { api } from '../core.js';
import { store } from '../state.js';
import { message, post } from './shared.js';
import { actions } from '../actions.js';

export const aiDeployActions = {
  /** REQ-038: silent background AI deploy; the Host creates a hidden Session. */
  async startAiDeploy(prompt, title) {
    store.set('deploy', { aiBusy: true, aiJob: null, note: null });
    try {
      const res = await post('/spark-dash/api/deploy/ai', { prompt, title });
      if (res?.job) store.set('deploy', { aiJob: res.job });
      else store.set('deploy', { note: res?.error ?? '后台部署启动失败' });
    } catch (e) {
      store.set('deploy', { note: message(e) });
    } finally {
      store.set('deploy', { aiBusy: false });
    }
  },

  async pollAiDeploy(job) {
    try {
      const res = await api(`/spark-dash/api/deploy/ai/status?id=${encodeURIComponent(job.id)}`);
      if (res?.job) {
        if (res.job.state === 'done' && job.state !== 'done') void actions.loadModels();
        store.set('deploy', { aiJob: res.job });
      }
    } catch {
      /* keep the last known state */
    }
  },
};
