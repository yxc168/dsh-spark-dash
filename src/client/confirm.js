/**
 * ConfirmGate (REQ-033, 0.53.0) — the one place that asks "did you mean to?".
 *
 * A permission answers "may you"; this answers "did you confirm". Two levels:
 *
 *   L1  待办删除 / 改派他人任务 / 项目归档  — one dialog, then `confirm: true`
 *   L2  模型切换/部署/删除、删除账号        — the user types the resource name;
 *       the SERVER compares it with a name it read itself (a client-side match is
 *       only a convenience, never the guard).
 *
 * Rules that keep this from becoming wallpaper:
 *   • the dialog names the thing it will destroy (no "are you sure?" alone);
 *   • only the actions in LEVELS ask anything;
 *   • no page writes its own `window.confirm`; it renders this component.
 */
import { h } from './core.js';
import { C, S } from './ui.js';

export const LEVELS = Object.freeze({
  todoDelete: 'L1',
  todoReassign: 'L1',
  projectArchive: 'L1',
  projectDelete: 'L2',
  accountDelete: 'L2',
  modelSwitch: 'L2',
  modelDeploy: 'L2',
  modelDelete: 'L2',
});

export const levelOf = (kind) => LEVELS[kind] ?? null;
export const needsTypedName = (kind) => levelOf(kind) === 'L2';

export const normalizeName = (value) => String(value ?? '').trim();

export const nameMatches = (kind, expected, typed) =>
  !needsTypedName(kind) || normalizeName(typed) === normalizeName(expected);

/** What to attach to the request once the gate is passed. */
export function confirmPayload(kind, typed) {
  return needsTypedName(kind) ? { confirm: true, confirmName: normalizeName(typed) } : { confirm: true };
}

/** The name a person would recognise: served name, then container, then dir. */
export function modelDisplayName(model) {
  if (!model) return '';
  const served = String(model.servedModelName ?? '').trim();
  if (served) return served;
  const container = String(model.containerName ?? '').trim();
  if (container) return container;
  const dir = String(model.dir ?? '').trim();
  return dir ? dir.split('/').filter(Boolean).pop() ?? '' : '';
}

/** `owner/repo` out of a GitHub link, the same string the host verifies. */
export function repoNameFromUrl(url) {
  const match = String(url ?? '').trim().match(/github\.com[/:]([^/]+)\/([^/#?]+)/i);
  return match ? `${match[1]}/${match[2].replace(/\.git$/i, '')}` : '';
}

export function ConfirmGate({ t, kind, detail, resourceName = '', value = '', onChange = () => {}, onConfirm, onCancel, busy = false, extra = null }) {
  const level = levelOf(kind) ?? 'L1';
  const typed = needsTypedName(kind);
  const ready = nameMatches(kind, resourceName, value);
  return h(
    'div',
    {
      style: {
        border: `1px solid ${C.bad}`,
        borderRadius: 8,
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        background: C.layer1,
      },
    },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      h('span', { style: S.pill(C.bad) }, level),
      h('span', { style: { fontWeight: 600, fontSize: 12.5 } }, t('confirmTitle'))
    ),
    detail ? h('div', { style: { ...S.dim, fontSize: 11.5 } }, detail) : null,
    extra,
    typed
      ? h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          h('div', { style: { ...S.dim, fontSize: 11.5 } }, `${t('confirmTypeName')}: ${resourceName}`),
          h('input', {
            type: 'text',
            className: 'sd-input',
            value,
            placeholder: resourceName,
            onChange: (event) => onChange(event.target.value),
            style: { ...S.input, width: '100%', fontFamily: 'ui-monospace, monospace' },
          })
        )
      : null,
    h(
      'div',
      { style: { display: 'flex', gap: 8, alignItems: 'center' } },
      h(
        'button',
        {
          type: 'button',
          className: 'sd-btn',
          style: { ...S.danger, opacity: ready && !busy ? 1 : 0.5 },
          disabled: !ready || busy,
          onClick: () => onConfirm(confirmPayload(kind, value)),
        },
        busy ? t('confirmWorking') : t('confirmYes')
      ),
      h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: onCancel }, t('cancel'))
    )
  );
}
