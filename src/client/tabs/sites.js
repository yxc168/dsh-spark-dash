/**
 * Company sites: the warehouses' own web apps. They open in the browser, not in
 * a panel iframe — the colleague is going to work there.
 */
import { h } from '../core.js';
import { Card, CardGrid, S, sectionEl } from '../ui.js';

/** REQ-005 will make this list editable in the panel; until then it is the two warehouses. */
const SITES = (t) => [
  { key: 'hf', name: t('siteHefei'), url: 'https://songshu-hf.cangjiyuncang.cn' },
  { key: 'cs', name: t('siteChangsha'), url: 'https://songshu.cangjiyuncang.cn' },
];

function SitesBody({ ctx }) {
  const { t } = ctx;
  return h(
    'div',
    null,
    sectionEl(
      t('sites'),
      h(
        'div',
        null,
        h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t('sitesHint')),
        h(
          CardGrid,
          null,
          SITES(t).map((site) =>
            h(Card, {
              key: site.key,
              label: site.name,
              value: site.url.replace(/^https?:\/\//, ''),
              sub: '↗',
              onClick: () => window.open(site.url, '_blank', 'noopener,noreferrer'),
            })
          )
        )
      )
    )
  );
}

export const SITES_TAB = {
  id: 'sites',
  needs: 'tab.sites',
  label: (t) => t('sites'),
  render: (ctx) => h(SitesBody, { ctx }),
};
