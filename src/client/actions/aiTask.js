import { api } from '../core.js';
import { store } from '../state.js';
import { message, post } from './shared.js';
import { actions } from '../actions.js';

export const aiTaskActions = {
  /** REQ-038: silent background AI deploy; the Host creates a hidden Session. */
  async startAiTask(prompt, title, task = "deploy") {
    store.set('ai', { job: null });
    try {
      const res = await post('/spark-dash/api/ai/task', { prompt, title, task });
      if (res?.job) store.set('ai', { job: res.job });
      else store.set('deploy', { note: res?.error ?? '后台任务启动失败' });
    } catch (e) {
      store.set('deploy', { note: message(e) });
    }
  },

  async loadLogs(tail = 200) {
    try {
      const res = await api(`/spark-dash/api/logs?tail=${encodeURIComponent(tail)}`);
      if (res?.ok) store.set('logs', { lines: res.lines ?? [] });
    } catch {
      /* keep the last tail */
    }
  },

  async pollAiTask(job) {
    try {
      const res = await api(`/spark-dash/api/ai/task/status?id=${encodeURIComponent(job.id)}`);
      if (res?.job) {
        if (res.job.state === 'done' && job.state !== 'done') void actions.loadModels();
        store.set('ai', { job: res.job });
      }
    } catch {
      /* keep the last known state */
    }
  },
};
