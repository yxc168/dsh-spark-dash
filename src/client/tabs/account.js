/**
 * Account: for a member, their own identity, password and sign-out; for the
 * owner, the same plus pending approvals, the account list, signed-in devices,
 * the feedback inbox and creating another admin.
 */
import { bigNumber, h } from '../core.js';
import { C, Card, Field, PasswordField, S, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

const noteLine = (note, style) => (note ? h('div', { style: { ...(style ?? {}), color: note.tone === 'ok' ? C.okc : C.bad } }, note.text) : null);

function SessionsSection({ t, accounts, actions }) {
  return sectionEl(
    t('signedInDevices'),
    accounts.sessions.length === 0
      ? h('div', { style: S.dim }, t('noSessions'))
      : h(
          'table',
          { style: S.table },
          h('thead', null, h('tr', null, [t('account'), t('deviceName'), t('expires'), t('lastSeen'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
          h(
            'tbody',
            null,
            accounts.sessions.map((row, index) =>
              h(
                'tr',
                { key: `${row.account ?? 'x'}-${index}` },
                h('td', { style: S.td }, h('span', { style: S.mono }, row.account ?? '—')),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, fontSize: 11 } }, row.deviceId ?? '—')),
                h('td', { style: S.td }, h('span', { style: S.mono }, row.expiresAt ? new Date(row.expiresAt * 1000).toLocaleDateString() : '—')),
                h('td', { style: S.td }, h('span', { style: S.dim }, row.lastSeen ? new Date(row.lastSeen * 1000).toLocaleString() : '—')),
                h(
                  'td',
                  { style: S.td },
                  h(
                    'button',
                    { type: 'button', style: S.btn, onClick: () => void actions.accountAct('sessions', { action: 'revoke', username: row.account }) },
                    t('kickOff')
                  )
                )
              )
            )
          )
        )
  );
}

/** The two secret inputs and the button: shared by the member card and the admin page. */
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
    h('button', { type: 'button', style: S.primary, onClick: () => void actions.changeMyPassword() }, t('changePassword'))
  );
}

function PasswordSection({ t, accounts, actions, session }) {
  if (!session?.ok) return null;
  return sectionEl(t('changePassword'), h(PasswordFields, { t, accounts, actions }), noteLine(accounts.pwNote, { marginTop: 6 }));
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
      h('button', { type: 'button', style: S.primary, disabled: auth.busy, onClick: () => void actions.submitAuth() }, auth.mode === 'login' ? t('signIn') : t('signUp')),
      h(
        'button',
        { type: 'button', style: S.btn, onClick: () => actions.setAuthMode(auth.mode === 'login' ? 'register' : 'login') },
        auth.mode === 'login' ? t('signUp') : t('signIn')
      )
    )
  );
}

function MemberAccountBody({ ctx }) {
  const { t, actions } = ctx;
  const auth = useSlice('auth');
  const accounts = useSlice('accounts');
  const usage = useSlice('usage').data;

  // REQ-008: one card holds everything a member came here for — the bill, the
  // password, and the way out. It used to be three loose blocks in a section.
  return h(
    'div',
    null,
    h('button', { type: 'button', style: { ...S.btn, marginBottom: 10 }, onClick: () => actions.openTab('overview') }, t('back')),
    h(Card, {
      label: t('account'),
      sub: `${t('signedInAs')}：${auth.session?.session?.username ?? '—'}（${auth.session?.session?.role ?? 'member'}）`,
      children: [
        h(
          'div',
          { style: { ...S.mono, fontSize: 12 } },
          `${t('tokensMine')}：prompt ${bigNumber(usage?.account?.usage?.prompt)} · ${t('genTokens')} ${bigNumber(usage?.account?.usage?.completion)} · ${t('requests')} ${usage?.account?.usage?.requests ?? 0}`
        ),
        h('div', { style: { ...S.h, margin: '8px 0 4px' } }, t('changePassword')),
        h(PasswordFields, { t, accounts, actions }),
        noteLine(accounts.pwNote, { marginTop: 4 }),
        // This button used to post a *login* with empty credentials: it passed a
        // "logout" argument to an action that took none. Signing out is its own
        // action now.
        h('button', { type: 'button', style: { ...S.btn, marginTop: 8, alignSelf: 'flex-start' }, onClick: () => void actions.signOut() }, t('signOut')),
      ],
    }),
    h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t('memberAccountHint'))
  );
}

function AdminAccountBody({ ctx }) {
  const { t, actions } = ctx;
  const auth = useSlice('auth');
  const accounts = useSlice('accounts');
  const feedback = useSlice('feedback');
  const section = sectionEl;
  const pending = (accounts.rows ?? []).filter((row) => row.status === 'pending');

  return h(
    'div',
    null,
    h('button', { type: 'button', style: { ...S.btn, marginBottom: 10 }, onClick: () => actions.openTab('overview') }, t('back')),
    auth.session?.ok
      ? h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, `${t('signedInAs')}：${auth.session.session.username}（${auth.session.session.role}）`)
      : h(SignInSection, { t, auth, actions }),
    section(
      t('pendingList'),
      pending.length === 0
        ? h('div', { style: S.dim }, t('noPending'))
        : h(
            'div',
            null,
            pending.map((row) =>
              h(
                'div',
                { key: row.username, style: { display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0' } },
                h('span', { style: S.mono }, row.username),
                h('span', { style: { ...S.dim, fontSize: 11 } }, row.createdAt ? new Date(row.createdAt * 1000).toLocaleString() : ''),
                h('span', { style: { flex: 1 } }),
                h(
                  'button',
                  { type: 'button', style: { ...S.primary, padding: '2px 10px' }, onClick: () => void actions.accountAct('accounts', { action: 'approve', username: row.username }) },
                  t('approve')
                ),
                h(
                  'button',
                  { type: 'button', style: { ...S.btn, padding: '2px 10px' }, onClick: () => void actions.accountAct('accounts', { action: 'reject', username: row.username }) },
                  t('reject')
                )
              )
            )
          )
    ),
    section(
      t('accounts'),
      h(
        'table',
        { style: S.table },
        h('thead', null, h('tr', null, [t('username'), t('role'), t('status'), t('tokensMine'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
        h(
          'tbody',
          null,
          (accounts.rows ?? [])
            .filter((row) => row.status !== 'pending')
            .map((row) =>
              h(
                'tr',
                { key: row.username },
                h('td', { style: S.td }, h('span', { style: S.mono }, row.username)),
                h('td', { style: S.td }, h('span', { style: S.dim }, row.role)),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, color: row.status === 'active' ? C.okc : C.bad } }, row.status)),
                h('td', { style: S.td }, h('span', { style: S.mono }, `${bigNumber(row.usage?.prompt)} / ${bigNumber(row.usage?.completion)} · ${row.usage?.requests ?? 0}`)),
                h(
                  'td',
                  { style: { ...S.td, whiteSpace: 'nowrap' } },
                  row.role === 'admin'
                    ? h('span', { style: S.dim }, '—')
                    : h(
                        'button',
                        {
                          type: 'button',
                          style: { ...S.btn, marginRight: 6 },
                          onClick: () => void actions.accountAct('accounts', { action: row.status === 'active' ? 'disable' : 'enable', username: row.username }),
                        },
                        row.status === 'active' ? t('disable') : t('enable')
                      ),
                  row.role === 'admin'
                    ? null
                    : h(
                        'button',
                        { type: 'button', style: { ...S.btn }, onClick: () => void actions.accountAct('accounts', { action: 'delete', username: row.username }) },
                        t('deleteAccount')
                      )
                )
              )
            )
        )
      )
    ),
    h(SessionsSection, { t, accounts, actions }),
    section(
      t('feedbackList'),
      (feedback.list ?? []).length === 0
        ? h('div', { style: S.dim }, t('noFeedback'))
        : h(
            'div',
            null,
            feedback.list.map((row) =>
              h(
                'div',
                { key: row.id, style: { marginBottom: 8, padding: '6px 8px', borderRadius: 6, background: 'rgba(0,0,0,0.03)', fontSize: 11 } },
                h('div', { style: S.mono }, `${row.at} · ${row.account ?? '未登录'} · ${row.id}`),
                h('div', { style: S.dim }, `${(row.payload?.summary ?? '').slice(0, 80)}${row.payload?.error ? ` — ${String(row.payload.error).slice(0, 120)}` : ''}`)
              )
            )
          )
    ),
    section(
      t('createAdmin'),
      h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('createAdminHint')),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h(Field, { label: t('username'), value: accounts.form.username, onChange: (value) => actions.setAdminForm({ username: value }) }),
        h(PasswordField, {
          label: t('password'),
          value: accounts.form.password,
          onChange: (value) => actions.setAdminForm({ password: value }),
          t,
          styles: S,
        }),
        h(
          'button',
          {
            type: 'button',
            style: S.primary,
            onClick: async () => {
              await actions.accountAct('accounts', { action: 'create-admin', username: accounts.form.username, password: accounts.form.password });
              actions.setAdminForm({ username: '', password: '' });
            },
          },
          t('createAdmin')
        )
      ),
      noteLine(accounts.note, { marginTop: 6 })
    ),
    h(PasswordSection, { t, accounts, actions, session: auth.session })
  );
}

function AccountBody({ ctx }) {
  // A member sees only their own identity; the admin sections would 403 for them
  // and read as breakage.
  return ctx.viewer.member ? h(MemberAccountBody, { ctx }) : h(AdminAccountBody, { ctx });
}

export const ACCOUNT = {
  id: 'accounts',
  // Reached from the account chip, never from the tab rail.
  needs: null,
  label: (t) => t('account'),
  enter: (ctx) => {
    void ctx.actions.loadAccounts();
    void ctx.actions.loadFeedback();
  },
  render: (ctx) => h(AccountBody, { ctx }),
};
