import { api } from '../core.js';
import { store } from '../state.js';
import { message, post } from './shared.js';
import { actions } from '../actions.js';

export const aiTaskActions = {
  /** REQ-038: silent background AI deploy; the Host creates a hidden Session. */
  async startAiTask(prompt, title, task = "deploy") {
    store.set('deploy', { aiBusy: true, aiJob: null, note: null });
    try {
      const res = await post('/spark-dash/api/ai/task', { prompt, title, task });
      if (res?.job) store.set('deploy', { aiJob: res.job });
      else store.set('deploy', { note: res?.error ?? '后台部署启动失败' });
    } catch (e) {
      store.set('deploy', { note: message(e) });
    } finally {
      store.set('deploy', { aiBusy: false });
    }
  },

  async pollAiTask(job) {
    try {
      const res = await api(`/spark-dash/api/ai/task/status?id=${encodeURIComponent(job.id)}`);
      if (res?.job) {
        if (res.job.state === 'done' && job.state !== 'done') void actions.loadModels();
        store.set('deploy', { aiJob: res.job });
      }
    } catch {
      /* keep the last known state */
    }
  },
};
