/**
 * Services: the small recipes (OCR engines and the like) with start / stop /
 * remove, and the same deploy form with `kind=small`.
 */
import { h } from '../core.js';
import { C, Field, ModelRows, S, jobDot, sectionEl, stages } from '../ui.js';
import { useSlice } from '../state.js';

function ServicesBody({ ctx }) {
  const { t, actions } = ctx;
  const services = useSlice('services');
  const models = useSlice('models');
  const deploy = useSlice('deploy');
  const section = sectionEl;
  const setDeploy = (patch) => ctx.store.set('deploy', patch);
  const small = models.rows.filter((model) => model.kind === 'small');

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
          { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void actions.startDeploy('small'), disabled: deploy.jobBusy || !deploy.url.trim() },
          deploy.jobBusy ? t('deployRunning') : t('deploy')
        )
      ),
      deploy.job
        ? h('div', { style: { marginTop: 10 } }, stages(deploy.job.stages, 140))
        : null
    ),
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
            onUpdate: (model, restart) => actions.updateModel(model, restart),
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
                      { type: 'button', className: 'sd-btn', style: S.btn, disabled: services.busy != null, onClick: () => void actions.serviceAct(service, 'delete') },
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
