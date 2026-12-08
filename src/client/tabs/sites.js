/**
 * Company sites: the warehouses' own web apps. They open in the browser, not in
 * a panel iframe — the colleague is going to work there.
 *
 * Two requirements shaped this file:
 *   REQ-004 moved the cards from a tab of their own onto the overview, where a
 *           colleague opens one once a day;
 *   REQ-005 moved the list itself to the gateway, so the owner adds a card in
 *           the panel instead of editing code and waiting for a release.
 */
import { h, useState } from '../core.js';
import { C, Card, CardGrid, Field, S, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

function SiteCards({ t, rows }) {
  return h(
    CardGrid,
    null,
    rows.map((site) =>
      h(Card, {
        key: site.key,
        title: site.name,
        badge: h('span', { 'aria-hidden': true, style: { color: C.tertiary, fontSize: 12, lineHeight: 1 } }, '↗'),
        description: String(site.url ?? '').replace(/^https?:\/\//, ''),
        onClick: () => window.open(site.url, '_blank', 'noopener,noreferrer'),
      })
    )
  );
}

/** Owner only: the list is data now, so it is edited here rather than in code. */
function SitesAdmin({ t, sites, actions }) {
  const [askDelete, setAskDelete] = useState(null);
  const form = sites.form;
  const saving = Boolean(sites.busy);

  return h(
    'div',
    { style: { marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.line}` } },
    h('div', { style: S.h }, t('sitesAdmin')),
    sites.rows.length === 0
      ? null
      : h(
          'table',
          { style: S.table },
          h(
            'tbody',
            null,
            sites.rows.map((site) =>
              h(
                'tr',
                { key: site.key },
                h('td', { style: S.td }, h('span', { style: S.mono }, site.name)),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, overflowWrap: 'anywhere' } }, site.url)),
                h(
                  'td',
                  { style: { ...S.td, whiteSpace: 'nowrap' } },
                  h(
                    'button',
                    { type: 'button', style: { ...S.btn, marginRight: 6 }, onClick: () => actions.editSite(site) },
                    t('siteEdit')
                  ),
                  // One click deletes a link a colleague uses daily, so the first
                  // click only arms the button.
                  h(
                    'button',
                    {
                      type: 'button',
                      style: askDelete === site.key ? S.danger : S.btn,
                      disabled: saving,
                      onClick: () => {
                        if (askDelete === site.key) {
                          setAskDelete(null);
                          void actions.deleteSite(site.key);
                        } else setAskDelete(site.key);
                      },
                    },
                    askDelete === site.key ? t('removeConfirm') : t('deleteSite')
                  )
                )
              )
            )
          )
        ),
    h(
      'div',
      { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 8 } },
      h(Field, { label: t('siteName'), value: form.name, onChange: (value) => actions.setSiteForm({ name: value }) }),
      h(Field, { label: t('siteUrl'), value: form.url, onChange: (value) => actions.setSiteForm({ url: value }) }),
      h(
        'button',
        { type: 'button', style: { ...S.primary, marginBottom: 10 }, disabled: saving, onClick: () => void actions.saveSite() },
        form.key ? t('siteSave') : t('siteAdd')
      ),
      form.key
        ? h(
            'button',
            {
              type: 'button',
              style: { ...S.btn, marginBottom: 10 },
              onClick: () => actions.setSiteForm({ key: '', name: '', url: '' }),
            },
            t('cancel')
          )
        : null
    ),
    sites.note ? h('div', { style: { fontSize: 11, color: sites.note.tone === 'ok' ? C.okc : C.bad } }, sites.note.text) : null
  );
}

/** One titled block, so the overview and any future page show the same cards. */
export function SitesSection({ ctx }) {
  const { t, viewer, actions } = ctx;
  const sites = useSlice('sites');
  return sectionEl(
    t('sites'),
    h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t('sitesHint')),
    sites.error ? h('div', { style: S.err }, `${t('error')}: ${sites.error}`) : null,
    sites.rows.length === 0
      ? h('div', { style: S.dim }, t('sitesEmpty'))
      : h(SiteCards, { t, rows: sites.rows }),
    viewer.admin ? h(SitesAdmin, { t, sites, actions }) : null
  );
}
