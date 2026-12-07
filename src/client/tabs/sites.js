/**
 * Company sites: the warehouses' own web apps. They open in the browser, not in
 * a panel iframe — the colleague is going to work there.
 *
 * REQ-004 moved them from a tab of their own onto the overview: a colleague opens
 * one of these once a day, which is a card, not a page.
 */
import { h } from '../core.js';
import { Card, CardGrid, S, sectionEl } from '../ui.js';

/** REQ-005 will make this list editable in the panel; until then it is the two warehouses. */
const SITES = (t) => [
  { key: 'hf', name: t('siteHefei'), url: 'https://songshu-hf.cangjiyuncang.cn' },
  { key: 'cs', name: t('siteChangsha'), url: 'https://songshu.cangjiyuncang.cn' },
];

export function SiteCards({ t }) {
  return h(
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
  );
}

/** One titled block, so the overview and any future page show the same cards. */
export function SitesSection({ t }) {
  return sectionEl(t('sites'), h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t('sitesHint')), h(SiteCards, { t }));
}
