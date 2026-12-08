/**
 * Account (REQ-024): minimalist personal center, identical for members and admins.
 * Holds only personal identity / sign-in / sign-out, personal token usage,
 * change own password, and personal MCP access token setup.
 * All admin governance lives in the top-level Users tab (`tabs/users.js`),
 * and org/project maintenance lives in the Projects tab (`tabs/projects.js`).
 */
import { bigNumber, h, useState } from '../core.js';
import { C, Card, Field, PasswordField, S, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

const noteLine = (note, style) => (note ? h('div', { style: { ...(style ?? {}), color: note.tone === 'ok' ? C.okc : C.bad } }, note.text) : null);

/** The two secret inputs and the button for changing one's own password. */
function PasswordFields({ t, accounts, actions }) {
  return h(
    'div',
    { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
    h(PasswordField, {
      label: t('currentPassword'),
      value: accounts.pwForm.current,
      onChange: (value) => actions.setPwForm({ current: value }),
      t,
      styles: S,
    }),
    h(PasswordField, {
      label: t('newPassword'),
      value: accounts.pwForm.next,
      onChange: (value) => actions.setPwForm({ next: value }),
      t,
      styles: S,
    }),
    h('button', { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void actions.changeMyPassword() }, t('changePassword'))
  );
}

/** Personal remote MCP token & setup accordion (REQ-018), available to both members and admins. */
function McpAccessSection({ t, actions }) {
  const mcp = useSlice('mcp');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState('');
  const url = mcp.url || 'https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp';
  const sample = JSON.stringify(
    {
      mcpServers: {
        'spark-team': {
          url,
          headers: { Authorization: 'Bearer <YOUR_MCP_TOKEN>' },
        },
      },
    },
    null,
    2
  );
  const copyText = (tag, value) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(value);
      }
      setCopied(tag);
    } catch {
      /* ignore */
    }
  };

  return h(
    Card,
    {
      title: t('mcpAccess'),
      badge: h(
        'span',
        { style: S.pill(mcp.active ? C.okc : C.dim) },
        mcp.active ? `${t('mcpTokenActive')}${mcp.prefix ? ` · ${mcp.prefix}` : ''}` : t('mcpTokenNone')
      ),
      description: t('mcpAccessHint'),
      style: { marginTop: 12, marginBottom: 14 },
      children: open
        ? [
            h(
              'div',
              { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              h('span', { style: S.key }, t('mcpEndpoint')),
              h('code', { style: { ...S.mono, background: C.layer2, padding: '2px 6px', borderRadius: 4 } }, url)
            ),
            h(
              'div',
              { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn sd-btn-primary',
                  style: S.primary,
                  disabled: Boolean(mcp.busy),
                  onClick: () => void actions.rotateMcpToken(),
                },
                mcp.active ? t('mcpTokenRotate') : t('mcpTokenGenerate')
              ),
              mcp.active
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'sd-btn',
                      style: S.danger,
                      disabled: Boolean(mcp.busy),
                      onClick: () => void actions.revokeMcpToken(),
                    },
                    t('mcpTokenRevoke')
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn',
                  style: S.btn,
                  onClick: () => copyText('cfg', sample),
                },
                copied === 'cfg' ? t('mcpCopied') : t('mcpCopyConfig')
              )
            ),
            mcp.revealedToken
              ? h(
                  'div',
                  {
                    style: {
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${C.warn}`,
                      background: C.layer2,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    },
                  },
                  h('div', { style: { fontSize: 11.5, color: C.warn, fontWeight: 600 } }, t('mcpTokenOnceWarn')),
                  h(
                    'div',
                    { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                    h('code', { style: { ...S.mono, wordBreak: 'break-all', flex: 1 } }, mcp.revealedToken),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'sd-btn',
                        style: S.btn,
                        onClick: () => copyText('tok', mcp.revealedToken),
                      },
                      copied === 'tok' ? t('mcpCopied') : t('mcpCopyToken')
                    )
                  )
                )
              : null,
            noteLine(mcp.note, { fontSize: 12 }),
            h('div', { style: { ...S.label, marginTop: 4 } }, t('mcpConfigSample')),
            h(
              'pre',
              {
                style: {
                  ...S.mono,
                  margin: 0,
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: C.layer2,
                  overflowX: 'auto',
                  fontSize: 11.5,
                  lineHeight: 1.5,
                },
              },
              sample
            ),
          ]
        : null,
      footer: h(
        'button',
        {
          type: 'button',
          className: 'sd-btn',
          style: S.btn,
          onClick: () => setOpen(!open),
        },
        open ? t('mcpCollapse') : t('mcpExpand')
      ),
    }
  );
}

function SignInSection({ t, auth, actions }) {
  return sectionEl(
    t('signIn'),
    h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, '这台机器已有管理员令牌，可以直接管理；登录后改用你的账号身份（会话 30 天）。'),
    h(Field, { label: t('username'), value: auth.form.username, onChange: (value) => actions.setAuthForm({ username: value }) }),
    h(PasswordField, {
      label: t('password'),
      value: auth.form.password,
      onChange: (value) => actions.setAuthForm({ password: value }),
      t,
      styles: S,
    }),
    auth.error ? h('div', { style: { ...S.err, marginBottom: 8 } }, auth.error) : null,
    auth.note ? h('div', { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, auth.note) : null,
    h(
      'div',
      { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
      h('button', { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, disabled: auth.busy, onClick: () => void actions.submitAuth() }, auth.mode === 'login' ? t('signIn') : t('signUp')),
      h(
        'button',
        { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => actions.setAuthMode(auth.mode === 'login' ? 'register' : 'login') },
        auth.mode === 'login' ? t('signUp') : t('signIn')
      )
    )
  );
}

function AccountBody({ ctx }) {
  const { t, actions, viewer } = ctx;
  const auth = useSlice('auth');
  const accounts = useSlice('accounts');
  const usage = useSlice('usage').data;
  const signedIn = Boolean(auth.session?.ok);
  const username = auth.session?.session?.username ?? '—';
  const role = auth.session?.session?.role ?? (viewer?.admin ? 'admin' : 'member');
  const myUsage = usage?.account?.usage;

  return h(
    'div',
    null,
    h('button', { type: 'button', className: 'sd-btn', style: { ...S.btn, marginBottom: 10 }, onClick: () => actions.openTab('overview') }, t('back')),
    signedIn
      ? h(Card, {
          title: username !== '—' ? username : t('account'),
          badge: h('span', { style: S.pill(C.dim) }, role),
          description: `${t('signedInAs')}：${username}（${role}）`,
          children: [
            h(
              'div',
              { style: { ...S.mono, fontSize: 12 } },
              `${t('tokensMine')}：prompt ${bigNumber(myUsage?.prompt)} · ${t('genTokens')} ${bigNumber(myUsage?.completion)} · ${t('requests')} ${myUsage?.requests ?? 0}`
            ),
            h('div', { style: { ...S.h, margin: '8px 0 4px' } }, t('changePassword')),
            h(PasswordFields, { t, accounts, actions }),
            noteLine(accounts.pwNote, { marginTop: 4 }),
          ],
          footer: h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.signOut() }, t('signOut')),
        })
      : h(
          'div',
          null,
          myUsage
            ? h(Card, {
                title: t('tokensMine'),
                badge: h('span', { style: S.pill(C.dim) }, role),
                children: [
                  h(
                    'div',
                    { style: { ...S.mono, fontSize: 12 } },
                    `${t('tokensMine')}：prompt ${bigNumber(myUsage.prompt)} · ${t('genTokens')} ${bigNumber(myUsage.completion)} · ${t('requests')} ${myUsage.requests ?? 0}`
                  ),
                ],
                style: { marginBottom: 12 },
              })
            : null,
          h(SignInSection, { t, auth, actions })
        ),
    h(McpAccessSection, { t, actions }),
    viewer?.member ? h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t('memberAccountHint')) : null
  );
}

export const ACCOUNT = {
  id: 'accounts',
  // Reached from the account chip, never from the tab rail.
  needs: null,
  label: (t) => t('account'),
  enter: (ctx) => {
    void ctx.actions.loadMcpToken();
    void ctx.actions.loadUsage();
  },
  render: (ctx) => h(AccountBody, { ctx }),
};
