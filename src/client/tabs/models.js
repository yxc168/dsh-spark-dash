/**
 * Models: the recipe list, and the three jobs that act on one — switch to it,
 * update it from its recipe, remove it. Also the deploy form: a GitHub link in,
 * a plan and a running job out.
 */
import { h, useEffect, useState } from '../core.js';
import { C, Field, ModelRows, S, jobDot, kvRows, sectionEl, stages } from '../ui.js';
import { useSlice } from '../state.js';
import { ConfirmGate, modelDisplayName, repoNameFromUrl } from '../confirm.js';
import { buildDeployAiPrompt, buildUpdateAiPrompt } from '../handoff.js';
import { SERVICES } from './services.js';

function ModelsBody({ ctx }) {
  const { t, actions } = ctx;
  const models = useSlice('models');
  const deploy = useSlice('deploy');
  const ai = useSlice('ai');
  const status = useSlice('status').row;
  const section = sectionEl;
  const kv = kvRows;
  const setDeploy = (patch) => ctx.store.set('deploy', patch);
  // 0.53.0: switching and deploying a model are L2 -- type the name to confirm.
  const [deployAsk, setDeployAsk] = useState(false);
  const [deployName, setDeployName] = useState('');
  const [stopFirstAsk, setStopFirstAsk] = useState(true);
  const [delName, setDelName] = useState('');
  const [switchName, setSwitchName] = useState('');

  // Poll the deploy job's state file until it settles.
  useEffect(() => {
    const job = deploy.job;
    if (!job || job.status !== 'running') return undefined;
    const timer = window.setInterval(() => void actions.pollDeployJobStatus(job.id), 5000);
    return () => window.clearInterval(timer);
  }, [deploy.job]);

  // Keep the silent AI deploy's state fresh until it settles.
  useEffect(() => {
    const job = ai.job;
    if (!job || job.state !== 'running') return undefined;
    const timer = window.setInterval(() => void actions.pollAiTask(job), 3000);
    return () => window.clearInterval(timer);
  }, [ai.job]);

  useEffect(() => {
    void actions.loadDeployJobs();
  }, []);

  const llm = models.rows.filter((model) => model.kind !== 'small');
  const switchTarget = models.switchAsk ? llm.find((model) => model.id === models.switchAsk) ?? null : null;
  const deployRepo = repoNameFromUrl(deploy.url);

  return h(
    'div',
    null,
    section(
      t('addRecipe'),
      h('div', { style: { ...S.dim, marginBottom: 8 } }, t('addRecipeHint')),
      deploy.note ? h('div', { style: { ...S.err, marginBottom: 6 } }, deploy.note) : null,
      h(Field, { label: t('deployURL'), value: deploy.url, onChange: (url) => setDeploy({ url }) }),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h(
          'button',
          { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.checkPlan(), disabled: deploy.planBusy || !deploy.url.trim() },
          deploy.planBusy ? t('deployChecking') : t('check')
        ),
        h(
          'button',
          { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => setDeployAsk(true), disabled: deploy.jobBusy || !deploy.url.trim() },
          deploy.jobBusy ? t('deployRunning') : t('deploy')
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            disabled: !deploy.url.trim(),
            onClick: async () => {
              setStopFirstAsk(true);
              // Confirm only against a real preflight of THIS link: clone the
              // recipe, read MIN_AVAIL_GIB, measure the Spark. A stale or missing
              // plan is re-checked instead of showing a generic warning.
              if (!deploy.plan?.ok || deploy.plan?.url !== deploy.url) await actions.checkPlan('llm');
              setDeployAsk(true);
            },
          },
          t('aiDeploy')
        )
      ),
      ai.job
        ? h(
            'div',
            { style: { marginTop: 6, fontSize: 11.5, color: ai.job.state === 'failed' || ai.job.state === 'interrupted' ? C.bad : C.dim } },
            `后台任务：${ai.job.task ?? 'deploy'} · ${ai.job.state}${ai.job.error ? ` · ${ai.job.error}` : ''} · 会话 ${ai.job.sessionId} · ${ai.job.state === 'interrupted' ? '已中断（宿主重启），重新部署' : '长时间无进展点「查看会话」'}`,
            h(
              'button',
              { type: 'button', className: 'sd-btn', style: { ...S.btn, marginLeft: 8, padding: '2px 8px', fontSize: 11 }, onClick: () => ctx.uiWorkspace?.openSession?.(ai.job.sessionId) },
              '查看会话'
            )
          )
        : null,
      deployAsk
        ? (() => {
            const pre = deploy.plan?.preflight ?? null;
            const stopper = pre?.stopper ?? null;
            const memoryBlocked = Boolean(pre && !pre.ok && (pre.blockers ?? []).some((blocker) => blocker.includes('内存')));
            return h(ConfirmGate, {
              t,
              kind: 'modelDeploy',
              detail: memoryBlocked && stopper
                ? `${deployRepo || deploy.url} · 内存不足：确认后将先停掉「${stopper.model}」再部署新配方，期间模型不可用。`
                : `${deployRepo || deploy.url} · 部署会拉镜像与权重并停掉同端口的旧配方。`,
              resourceName: deployRepo,
              value: deployName,
              onChange: setDeployName,
              extra: memoryBlocked && stopper
                ? h(
                    'label',
                    { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
                    h('input', {
                      type: 'checkbox',
                      checked: stopFirstAsk,
                      onChange: (event) => setStopFirstAsk(event.target.checked),
                    }),
                    `停掉「${stopper.model || stopper.container}」后部署（期间模型不可用）`
                  )
                : null,
              onConfirm: (payload) => {
                setDeployAsk(false);
                setDeployName('');
                void actions.startDeployJob({
                  url: deploy.url,
                  stopFirst: Boolean(memoryBlocked && stopper && stopFirstAsk),
                  confirm: payload,
                });
              },
              onCancel: () => setDeployAsk(false),
              busy: ai.job?.state === 'running',
            });
          })()
        : null,
      deploy.plan
        ? h(
            'div',
            { style: { marginTop: 10 } },
            deploy.plan.ok
              ? kv([
                  [t('model'), deploy.plan.plan?.model],
                  [t('image'), deploy.plan.plan?.image],
                  ['served', deploy.plan.plan?.servedModelName],
                  [t('portHint'), deploy.plan.plan?.port ? String(deploy.plan.plan.port) : null],
                ])
              : h('div', { style: S.err }, deploy.plan.error ?? t('error')),
            deploy.plan.preflight
              ? h(
                  'div',
                  { style: { marginTop: 6, fontSize: 11.5, color: deploy.plan.preflight.ok ? C.dim : C.bad } },
                  [
                    deploy.plan.preflight.ok ? t('preflightOk') : t('preflightBlocked'),
                    ...(deploy.plan.preflight.blockers ?? []),
                    ...(deploy.plan.preflight.warnings ?? []).map((warning) => `⚠ ${warning}`),
                  ].join(' · ')
                )
              : null
          )
        : null,
      deploy.job
        ? h(
            'div',
            { style: { marginTop: 10 } },
            h(
              'div',
              { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 } },
              h('span', { style: jobDot(deploy.job.state ?? deploy.job.status) }),
              h(
                'span',
                { style: S.mono },
                `${deploy.job.state ?? deploy.job.status ?? ''}${deploy.job.error ? ` · ${deploy.job.error}` : ''}${deploy.job.phase ? ` · ${deploy.job.phase}` : ''}`
              )
            ),
            (deploy.job.phases ?? []).length > 0
              ? h(
                  'div',
                  { style: { marginBottom: 6 } },
                  (deploy.job.phases ?? []).map((phase) =>
                    h(
                      'div',
                      {
                        key: phase.name,
                        style: {
                          fontSize: 11.5,
                          color:
                            phase.state === 'failed'
                              ? C.bad
                              : phase.state === 'done'
                                ? C.okc
                                : phase.state === 'running'
                                  ? C.brand
                                  : C.dim,
                        },
                      },
                      `${phase.name}: ${phase.state}${phase.detail ? ` · ${phase.detail}` : ''}`
                    )
                  )
                )
              : stages(deploy.job.stages ?? [])
          )
        : null,
    ),
    section(
      t('deployJobs'),
      (deploy.jobs ?? []).length === 0
        ? h('div', { style: S.dim }, '暂无部署作业')
        : h(
            'div',
            null,
            (deploy.jobs ?? []).slice(0, 5).map((job) =>
              h(
                'div',
                { key: job.id, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '4px 0', fontSize: 11.5 } },
                h('span', { style: S.pill(job.state === 'done' ? C.okc : job.state === 'failed' ? C.bad : C.warn) }, job.state),
                h('span', { style: S.mono }, `${job.id}`),
                h('span', { style: S.dim }, `${job.phase ?? ''}${job.error ? ` · ${job.error}` : ''}`),
                job.state === 'running'
                  ? h(
                      'button',
                      { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 8px', fontSize: 11 }, onClick: () => void actions.cancelDeployJob(job.id) },
                      '强制停止'
                    )
                  : null,
                job.state === 'failed' || job.state === 'interrupted'
                  ? h(
                      'button',
                      { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 8px', fontSize: 11 }, onClick: () => void actions.resumeDeployJob(job.id) },
                      '继续'
                    )
                  : null,
                job.state === 'failed' || job.state === 'interrupted' || job.state === 'cancelled'
                  ? h(
                      'button',
                      { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 8px', fontSize: 11 }, onClick: () => void actions.cleanDeployJob(job.id) },
                      '清理残留'
                    )
                  : null
              )
            )
          )
    ),
    section(
      t('tabModels'),
      h('div', { style: { ...S.dim, marginBottom: 10 } }, t('modelsHint')),
      models.error ? h('div', { style: S.err }, `${t('error')}: ${models.error}`) : null,
      switchTarget
        ? h(ConfirmGate, {
            t,
            kind: 'modelSwitch',
            detail: `正在运行的引擎会被停止，然后启动「${modelDisplayName(switchTarget)}」，期间模型不可用。`,
            resourceName: modelDisplayName(switchTarget),
            value: switchName,
            onChange: setSwitchName,
            onConfirm: (payload) => {
              setSwitchName('');
              ctx.store.set('models', { switchAsk: null });
              void actions.switchModel(switchTarget, payload);
            },
            onCancel: () => {
              setSwitchName('');
              ctx.store.set('models', { switchAsk: null });
            },
            busy: models.switchJob?.state === 'running',
          })
        : null,
      models.busy && models.rows.length === 0
        ? h('div', { style: S.dim }, t('loading'))
        : models.rows.length === 0
          ? h(
              'div',
              null,
              h('div', { style: S.dim }, `${t('modelsEmpty')}${status?.host?.alias ? ` (${t('host')}: ${status.host.alias})` : ''}`),
              h(
                'div',
                { style: { marginTop: 8 } },
                h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.loadModels(), disabled: models.busy }, t('refresh'))
              )
            )
          : h(ModelRows, {
              models: llm.map((model) => {
                const slug = String(model.dir ?? '').split('/').filter(Boolean).slice(-2)[0] ?? '';
                return { ...model, deployJob: (deploy.jobs ?? []).find((job) => job.slug === slug) ?? null };
              }),
              t,
              switchAsk: models.switchAsk,
              setSwitchAsk: (id) => ctx.store.set('models', { switchAsk: id }),
              busy: models.switchJob?.state === 'running' || models.delJob?.state === 'running',
              onSwitch: (model) => actions.switchModel(model),
              delAsk: models.delAsk,
              onDelete: (model) => actions.askDelete(model),
              onUpdate: (model, restart) =>
                void actions.startAiTask(
                  buildUpdateAiPrompt(model, { restart }),
                  `更新 ${model.servedModelName ?? model.id}`, 'update'
                ),
              updateBusy: models.updateJob?.state === 'running' ? models.updateJob.modelId : null,
              capsOf: (model) =>
                status?.capabilities && status?.endpoint?.model === model.servedModelName ? status.capabilities.modalities : null,
            })
    ),
    models.updateJob
      ? section(
          t('update'),
          h(
            'div',
            { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 } },
            h('span', { style: jobDot(models.updateJob.state) }),
            h(
              'span',
              { style: S.mono },
              models.updateJob.state === 'running' ? t('updateRunning') : `${models.updateJob.state}${models.updateJob.error ? ` · ${models.updateJob.error}` : ''}`
            )
          ),
          stages(models.updateJob.stages, 200),
          models.updateJob.result?.needsRestart && models.updateJob.state === 'done'
            ? h(
                'div',
                { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
                h('span', { style: { color: C.warn } }, 'start.sh / compose changed — restart to take effect'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: S.primary,
                    onClick: () => {
                      const model = models.rows.find((row) => row.id === models.updateJob.modelId);
                      if (model) void actions.updateModel(model, true);
                    },
                  },
                  t('updateRestart')
                )
              )
            : null
        )
      : null,
    models.delPlan && models.delPlan.ok
      ? section(
          t('removePlanTitle'),
          h('div', { style: { ...S.dim, marginBottom: 6 } }, `${models.delPlan.model?.servedModelName ?? models.delPlan.model?.id ?? ''} · ${models.delPlan.model?.dir ?? ''}`),
          h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, ['', 'target', t('result')].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              (models.delPlan.targets ?? []).map((target) =>
                h(
                  'tr',
                  { key: target.kind },
                  h('td', { style: S.td }, h('span', { style: { ...S.pill(target.removes ? C.bad : C.dim) } }, target.removes ? t('remove') : t('kept'))),
                  h('td', { style: S.td }, h('div', { style: S.mono }, target.label), h('div', { style: { ...S.dim, fontSize: 11 } }, target.kind)),
                  h('td', { style: S.td }, h('span', { style: S.dim }, target.detail))
                )
              )
            )
          ),
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 } },
            h('div', { style: { ...S.dim, fontSize: 11.5 } }, `${t('confirmTypeName')}: ${modelDisplayName(models.delPlan.model)}`),
            h('input', {
              type: 'text',
              className: 'sd-input',
              value: delName,
              placeholder: modelDisplayName(models.delPlan.model),
              onChange: (event) => setDelName(event.target.value),
              style: { ...S.input, fontFamily: 'ui-monospace, monospace' },
            }),
            h(
              'div',
              { style: { display: 'flex', gap: 8 } },
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.danger,
                disabled:
                  models.delJob?.state === 'running' ||
                  delName.trim() !== modelDisplayName(models.delPlan.model),
                onClick: () => {
                  const target = models.rows.find((row) => row.id === models.delAsk) ?? {};
                  setDelName('');
                  void actions.deleteModel(target, { confirm: true, confirmName: delName.trim() });
                },
              },
              models.delJob?.state === 'running' ? t('removing') : t('removeConfirm')
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                onClick: () => { setDelName(''); ctx.store.set('models', { delPlan: null, delAsk: null, delJob: null }); },
              },
              t('close')
            )
            )
          ),
          models.delJob
            ? h(
                'div',
                { style: { marginTop: 8 } },
                h('div', { style: S.mono }, `${models.delJob.state}${models.delJob.error ? ` · ${models.delJob.error}` : ''}`),
                stages(models.delJob.stages, 200)
              )
            : null
        )
      : null,
    models.debug
      ? h('div', { style: { ...S.mono, color: C.dim, marginTop: 10, fontSize: 11, overflowWrap: 'anywhere' } }, models.debug)
      : null,
    models.switchJob
      ? section(
          t('result'),
          h(
            'div',
            { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 } },
            h('span', { style: S.dot(models.switchJob.state !== 'failed') }),
            h(
              'span',
              { style: S.mono },
              models.switchJob.state === 'running' ? t('switching') : `${models.switchJob.state}${models.switchJob.error ? ` · ${models.switchJob.error}` : ''}`
            )
          ),
          stages(models.switchJob.stages)
        )
      : null
  );
}

export const MODELS = {
  id: 'models',
  needs: 'menu.models',
  label: (t) => t('tabModels'),
  /** The list is live: re-read it on entry instead of showing the last visit. */
  enter: (ctx) => {
    void ctx.actions.loadModels();
    void ctx.actions.loadServices();
  },
  // 0.50.0: large and small models are one menu; the small-model list (formerly
  // the services tab) is appended below the recipes.
  render: (ctx) => h('div', null, h(ModelsBody, { ctx }), h('div', { style: { marginTop: 14 } }, SERVICES.render(ctx))),
};
