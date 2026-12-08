/**
 * Reusable lightweight progress comments thread & Feishu Webhook editor (REQ-025).
 */
import { h, useState } from './core.js';
import { C, Card, S } from './ui.js';

export function CommentsThread({ targetType, targetId, comments = [], t, actions }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const res = await actions.addComment(targetType, targetId, text);
      if (res?.ok) setDraft('');
    } finally {
      setBusy(false);
    }
  };

  return h(
    'div',
    {
      style: {
        marginTop: 6,
        paddingTop: 6,
        borderTop: `1px solid ${C.line}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    h('div', { style: { fontSize: 11, fontWeight: 600, color: C.dim } }, `${t('commentsTitle')} (${comments.length})`),
    comments.length > 0
      ? h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          comments.map((c) =>
            h(
              'div',
              { key: c.id, style: { fontSize: 11.5, color: C.text, display: 'flex', gap: 6, alignItems: 'baseline' } },
              h('span', { style: { ...S.mono, fontWeight: 600, color: C.dim, flexShrink: 0 } }, c.author),
              h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, c.content)
            )
          )
        )
      : null,
    h(
      'div',
      { style: { display: 'flex', gap: 6, alignItems: 'center' } },
      h('input', {
        type: 'text',
        className: 'sd-input',
        value: draft,
        placeholder: t('commentPlaceholder'),
        onChange: (e) => setDraft(e.target.value),
        onKeyDown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault?.();
            void submit();
          }
        },
        style: { ...S.input, flex: 1, padding: '3px 8px', fontSize: 11.5 },
      }),
      h(
        'button',
        {
          type: 'button',
          className: 'sd-btn',
          style: { ...S.btn, padding: '3px 8px', fontSize: 11.5 },
          disabled: busy || !draft.trim(),
          onClick: () => void submit(),
        },
        t('commentSend')
      )
    )
  );
}

export function FeishuWebhookCard({ title, hint, entry, projectId = null, projectName = '', notifyState, t, actions }) {
  const [webhook, setWebhook] = useState('');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(Boolean(entry?.enabled));
  const configured = Boolean(entry?.configured);

  return h(Card, {
    title,
    badge: h('span', { style: S.pill(configured && entry?.enabled ? C.okc : C.dim) }, configured ? `${t('feishuConfigured')}${entry?.maskedUrl ? ` · ${entry.maskedUrl}` : ''}` : t('feishuNotConfigured')),
    description: hint || null,
    children: [
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('input', {
          type: 'text',
          className: 'sd-input',
          value: webhook,
          placeholder: t('feishuWebhookUrl'),
          onChange: (e) => setWebhook(e.target.value),
          style: { ...S.input, flex: '2 1 220px', fontSize: 12 },
        }),
        h('input', {
          type: 'password',
          className: 'sd-input',
          value: secret,
          placeholder: t('feishuSecret'),
          onChange: (e) => setSecret(e.target.value),
          style: { ...S.input, flex: '1 1 140px', fontSize: 12 },
        }),
        h(
          'label',
          { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: C.text, cursor: 'pointer' } },
          h('input', { type: 'checkbox', checked: enabled, onChange: (e) => setEnabled(e.target.checked) }),
          t('feishuEnabled')
        )
      ),
      notifyState?.note
        ? h('div', { style: { fontSize: 12, color: notifyState.note.tone === 'ok' ? C.okc : C.bad } }, notifyState.note.text)
        : null,
    ],
    footer: h(
      'div',
      { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      h(
        'button',
        {
          type: 'button',
          className: 'sd-btn sd-btn-primary',
          style: S.primary,
          disabled: Boolean(notifyState?.busy),
          onClick: async () => {
            const res = await actions.saveNotifyConfig({
              ...(projectId ? { project_id: projectId } : {}),
              ...(webhook.trim() ? { webhook: webhook.trim() } : {}),
              ...(secret.trim() ? { secret: secret.trim() } : {}),
              enabled,
            });
            if (res?.ok) {
              setWebhook('');
              setSecret('');
            }
          },
        },
        t('feishuSave')
      ),
      configured
        ? h(
            'button',
            {
              type: 'button',
              className: 'sd-btn',
              style: S.btn,
              disabled: Boolean(notifyState?.busy),
              onClick: () => void actions.testNotifyWebhook(projectId, projectName),
            },
            t('feishuTest')
          )
        : null,
      configured
        ? h(
            'button',
            {
              type: 'button',
              className: 'sd-btn',
              style: S.btn,
              disabled: Boolean(notifyState?.busy),
              onClick: () => void actions.deleteNotifyConfig(projectId),
            },
            t('feishuClear')
          )
        : null
    ),
  });
}
