/**
 * Services: the small recipes (OCR engines and the like) with start / stop /
 * remove, and the same deploy form with `kind=small`.
 */
import { h, useEffect, useState } from '../core.js';
import { buildDeployAiPrompt, buildUpdateAiPrompt } from '../handoff.js';
import { C, Field, ModelRows, S, jobDot, sectionEl, stages } from '../ui.js';
import { useSlice } from '../state.js';
import { ConfirmGate, modelDisplayName, repoNameFromUrl } from '../confirm.js';

function ServicesBody({ ctx }) {
  const { t, actions } = ctx;
  const services = useSlice('services');
  const models = useSlice('models');
  const deploy = useSlice('deploy');
  const ai = useSlice('ai');
  const section = sectionEl;
  const setDeploy = (patch) => ctx.store.set('deploy', patch);
  // 0.53.0: the small recipes get the same L2 gate as the large ones.
  const [deployAsk, setDeployAsk] = useState(false);
  const [deployName, setDeployName] = useState('');
  const [stopFirstAsk, setStopFirstAsk] = useState(true);
  const [switchName, setSwitchName] = useState('');
  const [serviceAsk, setServiceAsk] = useState(null);
  const [serviceName, setServiceName] = useState('');
  const small = models.rows.filter((model) => model.kind === 'small');
  const switchTarget = models.switchAsk ? small.find((model) => model.id === models.switchAsk) ?? null : null;
  const deployRepo = repoNameFromUrl(deploy.url);

  useEffect(() => {
    const job = deploy.job;
    if (!job || job.status !== 'running') return undefined;
    const timer = window.setInterval(() => void actions.pollDeployJobStatus(job.id), 5000);
    return () => window.clearInterval(timer);
  }, [deploy.job]);

  useEffect(() => {
    const job = ai.job;
    if (!job || job.state !== 'running') return undefined;
    const timer = window.setInterval(() => void actions.pollAiTask(job), 3000);
    return () => window.clearInterval(timer);
  }, [ai.job]);

  return h(
    'div',
    null,
    section(
      t('addSmallRecipe'),
      h('div', { style: { ...S.dim, marginBottom: 8 } }, t('addRecipeHint')),
      h(Field, { label: t('deployURL'), value: deploy.url, onChange: (url) => setDeploy({ url }) }),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h(
          'button',
          { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.checkPlan('small'), disabled: deploy.planBusy || !deploy.url.trim() },
          deploy.planBusy ? t('deployChecking') : t('check')
        ),
        h(
          'button',
          { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: async () => {
              setStopFirstAsk(true);
              if (!deploy.plan?.ok || deploy.plan?.url !== deploy.url) await actions.checkPlan('small');
              setDeployAsk(true);
            }, disabled: deploy.jobBusy || !deploy.url.trim() },
          deploy.jobBusy ? t('deployRunning') : t('deploy')
        )
      ),
      deployAsk
        ? h(ConfirmGate, {
            t,
            kind: 'modelDeploy',
            detail: `${deployRepo || deploy.url} · 部署会拉镜像与权重。`,
            resourceName: deployRepo,
            value: deployName,
            onChange: setDeployName,
            extra: (() => {
              const pre = deploy.plan?.preflight ?? null;
              const stopper = pre?.stopper ?? null;
              const memoryBlocked = Boolean(pre && !pre.ok && (pre.blockers ?? []).some((blocker) => blocker.includes('内存')));
              return memoryBlocked && stopper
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
                : null;
            })(),
            onConfirm: (payload) => {
              const pre = deploy.plan?.preflight ?? null;
              const stopper = pre?.stopper ?? null;
              const memoryBlocked = Boolean(pre && !pre.ok && (pre.blockers ?? []).some((blocker) => blocker.includes('内存')));
              setDeployAsk(false);
              setDeployName('');
              void actions.startDeployJob({
                url: deploy.url,
                stopFirst: Boolean(memoryBlocked && stopper && stopFirstAsk),
                confirm: payload,
              });
            },
            onCancel: () => setDeployAsk(false),
            busy: deploy.jobBusy,
          })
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
              : stages(deploy.job.stages ?? [], 140),
            deploy.job.status === 'running'
              ? h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.cancelDeployJob(deploy.job.id) }, '取消部署')
              : null,
            deploy.job.status === 'interrupted' || deploy.job.status === 'failed'
              ? h(
                  'button',
                  { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void actions.resumeDeployJob(deploy.job.id) },
                  '继续部署'
                )
              : null
          )
        : null,
      ai.job
        ? h(
            'div',
            { style: { marginTop: 8, fontSize: 11.5, color: ai.job.state === 'failed' || ai.job.state === 'interrupted' ? C.bad : C.dim } },
            `后台任务：${ai.job.task ?? 'deploy'} · ${ai.job.state}${ai.job.error ? ` · ${ai.job.error}` : ''} · 会话 ${ai.job.sessionId} · ${ai.job.state === 'interrupted' ? '已中断（宿主重启），重新部署' : '长时间无进展点「查看会话」'}`,
            h(
              'button',
              { type: 'button', className: 'sd-btn', style: { ...S.btn, marginLeft: 8, padding: '2px 8px', fontSize: 11 }, onClick: () => ctx.uiWorkspace?.openSession?.(ai.job.sessionId) },
              '查看会话'
            )
          )
        : null
    ),
    serviceAsk
      ? section(
          '',
          h(ConfirmGate, {
            t,
            kind: 'modelDelete',
            detail: `删除小配方「${serviceAsk.name ?? serviceAsk.containerName ?? serviceAsk.id}」会移除它的容器与配方目录，权重按删除计划保留或清理。`,
            resourceName: String(serviceAsk.name ?? serviceAsk.containerName ?? serviceAsk.id ?? ''),
            value: serviceName,
            onChange: setServiceName,
            onConfirm: (payload) => {
              const target = serviceAsk;
              setServiceAsk(null);
              setServiceName('');
              void actions.serviceAct(target, 'delete', payload);
            },
            onCancel: () => {
              setServiceAsk(null);
              setServiceName('');
            },
            busy: services.busy != null,
          })
        )
      : null,
    switchTarget
      ? section(
          '',
          h(ConfirmGate, {
            t,
            kind: 'modelSwitch',
            detail: `正在运行的小模型会被停止，然后启动「${modelDisplayName(switchTarget)}」。`,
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
        )
      : null,
    small.length > 0
      ? section(
          t('models'),
          h(ModelRows, {
            models: small,
            t,
            switchAsk: models.switchAsk,
            setSwitchAsk: (id) => ctx.store.set('models', { switchAsk: id }),
            busy: models.switchJob?.state === 'running' || models.updateJob?.state === 'running' || models.delJob?.state === 'running',
            onSwitch: (model) => actions.switchModel(model),
            delAsk: models.delAsk,
            onDelete: (model) => actions.askDelete(model),
            onUpdate: (model, restart) =>
              void actions.startAiTask(buildUpdateAiPrompt(model, { restart, kind: 'small' }), `更新 ${model.servedModelName ?? model.id}`, 'update'),
            updateBusy: models.updateJob?.state === 'running' ? models.updateJob.modelId : null,
            capsOf: () => null,
          })
        )
      : null,
    section(
      t('tabServices'),
      h('div', { style: { ...S.dim, marginBottom: 10 } }, t('servicesHint')),
      services.error ? h('div', { style: S.err }, `${t('error')}: ${services.error}`) : null,
      // A service action answers with what it did and what it deliberately kept
      // (a volume, a token). The old code stored a string and rendered fields of
      // it, so the line read "undefined: done"; the note is an object now.
      services.note
        ? h(
            'div',
            { style: { ...S.mono, marginBottom: 10, fontSize: 11, color: C.dim } },
            `${services.note.action}: ${services.note.detail ?? 'done'}`,
            services.note.kept?.length ? ` · kept: ${services.note.kept.join(' · ')}` : ''
          )
        : null,
      services.rows.length === 0
        ? h('div', { style: S.dim }, t('servicesEmpty'))
        : h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, [t('model'), t('portHint'), 'image', ''].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              services.rows.map((service) =>
                h(
                  'tr',
                  { key: service.id },
                  h(
                    'td',
                    { style: S.td },
                    h('div', { style: S.mono }, service.name),
                    h('div', { style: { ...S.dim, fontSize: 11 } }, service.dir || service.containerName || '')
                  ),
                  h('td', { style: S.td }, h('span', { style: S.mono }, service.ports || '—')),
                  h('td', { style: S.td }, h('span', { style: S.dim }, service.image || '—')),
                  h(
                    'td',
                    { style: { ...S.td, whiteSpace: 'nowrap' } },
                    h('span', { style: { ...S.pill(service.running ? C.okc : C.dim), marginRight: 8 } }, service.running ? t('runningState') : t('stopped')),
                    h(
                      'button',
                      {
                        type: 'button',
                        style: { ...S.btn, marginRight: 6 },
                        disabled: services.busy != null,
                        onClick: () => void actions.serviceAct(service, service.running ? 'stop' : 'start'),
                      },
                      service.running ? t('stop') : t('start')
                    ),
                    h(
                      'button',
                      { type: 'button', className: 'sd-btn', style: S.danger, disabled: services.busy != null, onClick: () => setServiceAsk(service) },
                      t('remove')
                    )
                  )
                )
              )
            )
          )
    )
  );
}

export const SERVICES = {
  id: 'services',
  needs: 'tab.services',
  label: (t) => t('tabServices'),
  enter: (ctx) => ctx.actions.loadServices(),
  render: (ctx) => h(ServicesBody, { ctx }),
};
