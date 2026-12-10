import { api } from '../core.js';
import { store } from '../state.js';
import { message, post, resolvedHost } from './shared.js';
import { actions } from '../actions.js';

/**
 * Deploy jobs (REQ-050): the panel starts an independent runner and polls a
 * state file. A DSH restart no longer strands the deploy; the job is resumable.
 */
export const deployJobsActions = {
  async startDeployJob({ url, stopFirst, confirm = {} }) {
    store.set('deploy', { jobBusy: true, note: null });
    try {
      const res = await post('/spark-dash/api/deploy/job', { host: resolvedHost(), url, stopFirst, ...confirm });
      if (res?.job) store.set('deploy', { job: res.job });
      else store.set('deploy', { note: { tone: 'bad', text: res?.error ?? '创建部署作业失败' } });
    } catch (e) {
      store.set('deploy', { note: { tone: 'bad', text: message(e) } });
    } finally {
      store.set('deploy', { jobBusy: false });
    }
  },

  async loadDeployJobs() {
    try {
      const res = await api('/spark-dash/api/deploy/jobs');
      if (res?.ok) store.set('deploy', { jobs: res.jobs ?? [] });
    } catch {
      /* keep the last list */
    }
  },

  async pollDeployJobStatus(id) {
    try {
      const res = await api(`/spark-dash/api/deploy/job?id=${encodeURIComponent(id)}`);
      if (!res?.job) return;
      const finished = res.job.status === 'done' && store.get('deploy').job?.status !== 'done';
      store.set('deploy', { job: res.job });
      if (finished) void actions.loadModels();
    } catch {
      /* keep the last known state */
    }
  },

  async resumeDeployJob(id) {
    try {
      const res = await post('/spark-dash/api/deploy/job', { action: 'resume', id });
      if (res?.job) store.set('deploy', { job: res.job });
    } catch (e) {
      store.set('deploy', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async cancelDeployJob(id) {
    try {
      const res = await post('/spark-dash/api/deploy/job', { action: 'cancel', id });
      if (res?.job) {
        store.set('deploy', { job: res.job });
        void actions.loadDeployJobs();
      }
    } catch {
      /* ignore */
    }
  },

  async cleanDeployJob(id) {
    try {
      const res = await post('/spark-dash/api/deploy/job', { action: 'clean', id });
      if (res?.job) {
        store.set('deploy', { job: res.job });
        void actions.loadDeployJobs();
      }
    } catch (e) {
      store.set('deploy', { note: { tone: 'bad', text: message(e) } });
    }
  },
};
