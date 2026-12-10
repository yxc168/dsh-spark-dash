import { fill, gb, getReact, h, kb, useState } from './core.js';

export const C = {
  text: 'var(--dsw-alias-label-primary)',
  dim: 'var(--dsw-alias-label-secondary)',
  tertiary: 'var(--dsw-alias-label-tertiary)',
  dimmed: 'var(--dsw-alias-label-dimmed)',
  line: 'var(--dsw-alias-border-l1)',
  line2: 'var(--dsw-alias-border-l2)',
  layer1: 'var(--dsw-alias-bg-layer-1)',
  layer2: 'var(--dsw-alias-bg-layer-2)',
  overlay: 'var(--dsw-alias-bg-overlay)',
  brand: 'var(--dsw-alias-brand-primary)',
  primaryFill: 'var(--dsw-alias-button-primary-fill)',
  onPrimary: 'var(--dsw-alias-label-primary-foreground)',
  hover: 'var(--dsw-alias-interactive-bg-hover)',
  active: 'var(--dsw-alias-interactive-bg-active)',
  mask: 'var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.45))',
  blur: 'var(--dsw-mask-blur, blur(2px))',
  shadow: 'var(--dsw-shadow-lv3, 0 12px 32px rgba(0, 0, 0, 0.4))',
  mono: 'var(--dsw-font-family-mono, ui-monospace, Menlo, monospace)',
  okc: 'var(--dsw-alias-state-success-primary)',
  warn: 'var(--dsw-alias-state-warn-primary)',
  bad: 'var(--dsw-alias-state-error-primary)',
};

/** Hover, focus and disabled cannot be expressed inline; one small sheet does it. */
export const PANEL_CSS = `
  .sd-btn:hover:not(:disabled), .sd-tab:hover { background: var(--dsw-alias-interactive-bg-hover); }
  .sd-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
  .sd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .sd-btn-primary:hover:not(:disabled) { filter: brightness(1.07); }
  .sd-btn:focus-visible, .sd-input:focus-visible, .sd-tab:focus-visible, .sd-card-clickable:focus-visible {
    outline: 2px solid var(--dsw-alias-brand-primary);
    outline-offset: 1px;
  }
  .sd-card {
    transition: border-color 120ms ease, background-color 120ms ease;
  }
  .sd-card-clickable:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover) !important;
    border-color: var(--dsw-alias-label-tertiary) !important;
  }
  .sd-card-clickable:active:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-active) !important;
  }
  .sd-num { font-variant-numeric: tabular-nums; }
`;

export function ensurePanelCss() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function' || !document.head) return;
  const existing = document.getElementById('spark-dash-css');
  if (existing) {
    if (existing.textContent !== PANEL_CSS) existing.textContent = PANEL_CSS;
    return;
  }
  const style = document.createElement('style');
  style.id = 'spark-dash-css';
  style.textContent = PANEL_CSS;
  document.head.appendChild(style);
}

export const S = {
  sheet: {
    position: 'fixed',
    inset: 0,
    zIndex: 200,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: C.mask,
    backdropFilter: C.blur,
    pointerEvents: 'auto',
  },
  card: {
    background: C.overlay,
    color: C.text,
    border: `1px solid ${C.line2}`,
    borderRadius: 12,
    boxShadow: C.shadow,
    width: 'min(960px, calc(100vw - 40px))',
    height: 'min(80vh, 800px)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    fontFamily: 'inherit',
    fontSize: 13,
    lineHeight: 1.6,
  },
  head: { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: `1px solid ${C.line}` },
  tabs: { display: 'flex', flexWrap: 'wrap', gap: 2, padding: '8px 12px 0', borderBottom: `1px solid ${C.line}` },
  tab: (active) => ({
    font: 'inherit',
    padding: '6px 10px',
    borderRadius: '6px 6px 0 0',
    border: 'none',
    borderBottom: active ? `2px solid ${C.brand}` : '2px solid transparent',
    background: 'transparent',
    color: active ? C.text : C.tertiary,
    cursor: 'pointer',
    fontSize: 13,
  }),
  body: { padding: '14px 16px 20px', overflow: 'auto', flex: 1 },
  btn: {
    font: 'inherit',
    fontSize: 12.5,
    padding: '4px 10px',
    borderRadius: 6,
    border: `1px solid ${C.line}`,
    background: 'transparent',
    color: C.dim,
    cursor: 'pointer',
  },
  // A filled action uses the pair the design system ships for exactly this:
  // fill + its matching foreground. The pairing is what makes it readable in
  // both themes — the tokens change together.
  primary: {
    font: 'inherit',
    fontSize: 12.5,
    padding: '5px 12px',
    borderRadius: 6,
    border: '1px solid transparent',
    background: C.primaryFill,
    color: C.onPrimary,
    fontWeight: 500,
    cursor: 'pointer',
  },
  danger: {
    font: 'inherit',
    fontSize: 12.5,
    padding: '5px 12px',
    borderRadius: 6,
    border: `1px solid ${C.bad}`,
    background: 'transparent',
    color: C.bad,
    fontWeight: 500,
    cursor: 'pointer',
  },
  input: {
    font: 'inherit',
    fontSize: 12.5,
    padding: '5px 8px',
    borderRadius: 6,
    border: `1px solid ${C.line}`,
    background: C.layer2,
    color: C.text,
    width: '100%',
    boxSizing: 'border-box',
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 },
  th: { textAlign: 'left', padding: '6px 8px', color: C.tertiary, fontWeight: 500, fontSize: 11.5, borderBottom: `1px solid ${C.line}` },
  td: { padding: '7px 8px', borderBottom: `1px solid ${C.line}`, verticalAlign: 'top' },
  pill: (tone) => ({
    display: 'inline-block',
    padding: '0 6px',
    borderRadius: 99,
    fontSize: 11,
    lineHeight: '17px',
    color: tone ?? C.dim,
    background: C.layer2,
    border: `1px solid ${C.line2}`,
  }),
  dot: (ok) => ({ display: 'inline-block', width: 7, height: 7, borderRadius: 99, background: ok ? C.okc : C.bad }),
  row: { display: 'flex', gap: 10, padding: '3px 0', alignItems: 'baseline' },
  key: { minWidth: 92, flex: 'none', color: C.tertiary, fontSize: 12 },
  mono: { fontFamily: C.mono, fontSize: 12, fontVariantNumeric: 'tabular-nums' },
  dim: { color: C.dim, fontSize: 12 },
  err: { color: C.bad, fontSize: 12 },
  h: { fontWeight: 600, fontSize: 12.5, margin: '0 0 6px', color: C.text },
  field: { display: 'flex', flexDirection: 'column', gap: 3, marginBottom: 10, maxWidth: 620 },
  label: { color: C.tertiary, fontSize: 11.5 },
};

/** A titled block. Every child is kept — a dropped child once hid a whole table. */
export const sectionEl = (title, ...children) =>
  h('section', { style: { marginBottom: 16 } }, h('div', { style: S.h }, title), ...children);

/** Label/value rows. Factory scope on purpose: slot-level components use it. */
export const kvRows = (pairs) =>
  h(
    'div',
    null,
    (pairs ?? [])
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([label, value]) =>
        h('div', { key: label, style: S.row }, h('span', { style: S.key }, label), h('span', { style: S.mono }, String(value)))
      )
  );


/** A labelled text input. One shape for every form in the panel. */
export function Field({ label, value, onChange, type = 'text' }) {
  return h(
    'label',
    { style: S.field },
    h('span', { style: S.label }, label),
    h('input', {
      type,
      value: value ?? '',
      onChange: (event) => onChange(event.target.value),
      className: 'sd-input',
      style: S.input,
      spellCheck: false,
    })
  );
}

/** A job's dot: amber while running, green when done, red when it failed. */
export const jobDot = (state) => ({
  ...S.dot(state !== 'failed'),
  background: state === 'running' ? C.warn : state === 'done' ? C.okc : C.bad,
});

/** A job's stage list: ok/FAIL plus the line the script printed. */
export const stages = (list, max = 160) =>
  (list ?? []).map((stage, index) =>
    h(
      'div',
      { key: `${stage.name}-${index}`, style: S.row },
      h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`),
      h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, max))
    )
  );

/**
 * A crash inside the panel must not make the whole overlay disappear. Without
 * a boundary a thrown render removes the slot entry, and the user only sees
 * "the plugin does not open" — which is exactly how a missing helper looked.
 */
export function PanelBoundary({ children, t }) {
  const Component = getReact()?.Component;
  if (!Component) return children;
  class Boundary extends Component {
    constructor(props) {
      super(props);
      this.state = { error: null };
    }
    static getDerivedStateFromError(error) {
      return { error };
    }
    render() {
      if (this.state.error) {
        return h(
          'div',
          {
            style: {
              position: 'fixed',
              left: 16,
              bottom: 16,
              zIndex: 70,
              maxWidth: 560,
              padding: '10px 12px',
              borderRadius: 10,
              border: `1px solid ${C.bad}`,
              color: C.bad,
              background: C.overlay,
              font: '12px/1.5 ui-monospace, Menlo, monospace',
            },
          },
          `${t ? t('error') : 'Error'}: ${String(this.state.error?.message ?? this.state.error)}`
        );
      }
      return this.props.children;
    }
  }
  return h(Boundary, null, children);
}

/**
 * The one card chrome every page uses (REQ-014):
 *   1. Header: left title (entity 13px/600 primary) or label (metric 11.5px dim),
 *      right badge slot (status pill, dot, external ↗).
 *   2. Body: tabular-nums value + unit, or secondary description (12px dim),
 *      plus custom children (progress bar, sparkline, form).
 *   3. Footer: anchored to the bottom (`marginTop: 'auto'`) for sub-copy and actions.
 *   4. Interactive state: `.sd-card` and `.sd-card-clickable` hover/active/focus.
 */
export const CARD_STYLE = {
  border: `1px solid ${C.line2}`,
  borderRadius: 10,
  padding: '10px 12px',
  background: C.layer1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

export function Card({
  title,
  label,
  badge,
  value,
  unit,
  description,
  sub,
  tone,
  large,
  accent,
  onClick,
  footer,
  children,
  style: extraStyle,
}) {
  const body = [];
  if (title || label || badge) {
    body.push(
      h(
        'div',
        {
          key: 'h',
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            minWidth: 0,
          },
        },
        title
          ? h(
              'div',
              {
                style: {
                  fontSize: 13,
                  fontWeight: 600,
                  lineHeight: 1.35,
                  color: C.text,
                  minWidth: 0,
                  overflowWrap: 'anywhere',
                },
              },
              title
            )
          : label
            ? h(
                'div',
                {
                  style: {
                    fontSize: 11.5,
                    fontWeight: 500,
                    lineHeight: 1.35,
                    color: C.dim,
                    minWidth: 0,
                    overflowWrap: 'anywhere',
                  },
                },
                label
              )
            : h('span', null),
        badge
          ? h('div', { style: { flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 } }, badge)
          : null
      )
    );
  }
  if (value !== undefined && value !== null) {
    body.push(
      h(
        'div',
        {
          key: 'v',
          className: 'sd-num',
          style: {
            fontSize: large ? 20 : 16,
            fontWeight: 600,
            lineHeight: 1.25,
            color: tone ?? C.text,
            fontVariantNumeric: 'tabular-nums',
            wordBreak: 'break-all',
          },
        },
        String(value),
        unit ? h('span', { style: { fontSize: 11, fontWeight: 400, color: C.dim, marginLeft: 4 } }, unit) : null
      )
    );
  }
  if (description) {
    body.push(
      h(
        'div',
        {
          key: 'd',
          style: { fontSize: 12, lineHeight: 1.45, color: C.dim, overflowWrap: 'anywhere' },
        },
        description
      )
    );
  }
  if (children) {
    body.push(h('div', { key: 'c', style: { display: 'flex', flexDirection: 'column', gap: 6 } }, children));
  }
  if (sub || footer) {
    body.push(
      h(
        'div',
        {
          key: 'f',
          style: {
            marginTop: 'auto',
            paddingTop: 2,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          },
        },
        sub ? h('div', { style: { color: C.dim, fontSize: 11, lineHeight: 1.4, overflowWrap: 'anywhere' } }, sub) : null,
        footer ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, footer) : null
      )
    );
  }
  const style = {
    ...CARD_STYLE,
    ...(accent ? { borderColor: accent } : null),
    ...(onClick ? { cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' } : null),
    ...(extraStyle ?? null),
  };
  const className = onClick ? 'sd-card sd-card-clickable' : 'sd-card';
  return onClick
    ? h('button', { type: 'button', className, style, onClick }, body)
    : h('div', { className, style }, body);
}

export const CARD_GRID = { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 };
export const CardGrid = ({ children }) => h('div', { style: CARD_GRID }, children);

/** One dashboard tile: a big number, a unit, and a line of context. */
export function Kpi({ label, value, unit, sub, badge, percentage, tone }) {
  const hasBar = percentage != null && Number.isFinite(Number(percentage));
  return h(Card, {
    label,
    badge,
    value,
    unit,
    sub,
    tone,
    large: true,
    children: hasBar
      ? h(
          'div',
          { style: { height: 4, borderRadius: 99, background: C.layer2, margin: '2px 0', overflow: 'hidden' } },
          h('div', {
            style: {
              width: `${Math.max(0, Math.min(100, Number(percentage)))}%`,
              height: '100%',
              background: tone ?? C.brand,
            },
          })
        )
      : null,
  });
}

/** The overview dashboard: eight live tiles, the serving detail, and the disks. */
export function DashboardPanel({ data, error, t }) {
  if (!data) return h('div', { style: S.dim }, error ? `${t('error')}: ${error}` : t('loading'));
  const gpu = data.gpu ?? {};
  const mem = data.memory ?? {};
  const energy = data.energy ?? {};
  const llm = data.llm ?? {};
  const disk = (data.storage ?? [])[0] ?? {};
  const gb = (mb) => (typeof mb === 'number' ? Math.round((mb / 1024) * 10) / 10 : null);
  const decode = llm.decodeActive ? llm.generationTps : llm.perStreamTps ?? llm.generationTps;
  // The rate is the engine-wide total, so say so and name the concurrency:
  // "80 tok/s" alone reads as one stream when it is four.
  const running = llm.requestsRunning ?? llm.slotsActive;
  const decodeSub = llm.decodeActive
    ? running > 0
      ? `${t('decoding')} · ${t('aggregate')} ${running} ${t('streams')}`
      : t('decoding')
    : t('idleCeiling');
  const tiles = [
    { label: t('decodeRate'), value: decode ?? '—', unit: 'tok/s', sub: decodeSub, tone: llm.decodeActive ? C.okc : undefined },
    { label: t('gpuUsage'), value: gpu.usagePct ?? '—', unit: '%', percentage: gpu.usagePct, sub: gpu.throttle ? `${t('throttleWarn')}: ${gpu.throttle}` : undefined },
    { label: t('gpuTemp'), value: gpu.temperatureC ?? '—', unit: '°C', tone: gpu.temperatureC >= 85 ? C.bad : undefined, sub: data.cpu?.temperatureC != null ? `CPU ${data.cpu.temperatureC} °C` : undefined },
    { label: t('powerNow'), value: gpu.powerW ?? '—', unit: 'W', sub: gpu.systemPowerW != null ? `${t('systemDraw')} ${gpu.systemPowerW} W` : undefined },
    {
      label: t('energy24h'),
      value: energy.kwh24h != null ? energy.kwh24h.toFixed(2) : '—',
      unit: 'kWh',
      sub: [
        energy.watts30s != null ? `${Math.round(energy.watts30s)} W · 30s` : null,
        energy.kwh31d != null ? `${t('energy31d')} ${energy.kwh31d.toFixed(1)} kWh` : null,
        energy.estimated ? t('estimated') : null,
      ].filter(Boolean).join(' · '),
    },
    {
      label: t('memUsage'),
      value: mem.percentage ?? '—',
      unit: '%',
      percentage: mem.percentage,
      sub: `${gb(mem.usedMb) ?? '—'} / ${gb(mem.totalMb) ?? '—'} GB${mem.oomRisk ? ` · ${t('oomRisk')} ${mem.oomRisk}` : ''}`,
    },
    {
      label: t('diskUsage'),
      value: disk.percentage ?? '—',
      unit: '%',
      percentage: disk.percentage,
      sub: `${disk.usedGb ?? '—'} / ${disk.totalGb ?? '—'} GB`,
    },
    {
      label: t('ctxWindow'),
      value: llm.contextLength ? Math.round(llm.contextLength / 1024) : '—',
      unit: 'K',
      sub: llm.modelId ?? '—',
    },
  ];
  return h(
    'div',
    null,
    h(
      CardGrid,
      null,
      tiles.map((tile) => h(Kpi, { key: tile.label, ...tile }))
    ),
    h(
      'div',
      { style: { marginTop: 10 } },
      kvRows([
        [t('queueSlots'), `${llm.slotsActive ?? '—'} / ${llm.slotsTotal ?? '—'}${llm.requestsWaiting != null ? ` · ${llm.queued} ${llm.requestsWaiting}` : ''}`],
        [t('ttft'), llm.ttftSeconds != null ? `${llm.ttftSeconds.toFixed(2)} s` : null],
        [t('ttftP95'), llm.ttftP95Seconds != null ? `${llm.ttftP95Seconds.toFixed(1)} s` : null],
        [t('tokensOut'), llm.totalOutputTokens != null ? llm.totalOutputTokens.toLocaleString() : null],
        [t('tokensIn'), llm.totalPromptTokens != null ? llm.totalPromptTokens.toLocaleString() : null],
        [t('perTokenEnergy'), energy.whPerOutputToken24h != null ? `${(energy.whPerOutputToken24h * 1000).toFixed(2)} mWh/token` : null],
        ['engine', llm.engineVersion ?? null],
      ])
    ),
    (data.containers ?? []).length > 0
      ? h(
          'div',
          { style: { marginTop: 10 } },
          h('div', { style: S.h }, t('perContainer')),
          h(
            'table',
            { style: S.table },
            h('tbody', null,
              data.containers.slice(0, 8).map((container) =>
                h(
                  'tr',
                  { key: container.name },
                  h('td', { style: S.td }, h('span', { style: S.mono }, container.name)),
                  h('td', { style: S.td }, h('span', { style: S.dim }, `${container.size ?? '—'}${container.imageSize ? ` · image ${container.imageSize}` : ''}`))
                )
              )
            )
          )
        )
      : null,
    h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, data.source === 'sparkdash' ? t('sourceSparkdash') : t('sourceHost'))
  );
}

/** Capability badges, straight from the engine's own declaration. */
export function CapBadges({ modalities, t }) {
  if (!modalities) return null;
  const order = [['image', t('capImage')], ['video', t('capVideo')], ['audio', t('capAudio')], ['pdf', t('capPdf')]];
  const on = order.filter(([key]) => modalities[key]);
  return h(
    'span',
    { style: { display: 'inline-flex', gap: 4, marginLeft: 6, flexWrap: 'wrap' } },
    h('span', { style: S.pill(C.dim) }, t('capText')),
    ...on.map(([key, label]) => h('span', { key, style: S.pill(C.brand) }, label))
  );
}

/** The model table. Its own component so a test can render it with fixtures. */
export function ModelRows({ models, t, switchAsk, setSwitchAsk, busy, onSwitch, delAsk, onDelete, capsOf, onUpdate, updateBusy }) {
  return h(
    'table',
    { style: S.table },
    h('thead', null, h('tr', null, [t('model'), t('portHint'), t('context'), t('weights'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
    h(
      'tbody',
      null,
      models.map((model) => {
        const deployJob = model.deployJob ?? null;
        const jobRunning = deployJob?.state === 'running';
        const tone = jobRunning ? C.warn : model.running ? C.okc : model.ready ? C.dim : C.bad;
        const label = jobRunning ? t('deployInProgress') : model.running ? t('modelRunning') : model.ready ? t('modelReady') : t('modelBlocked');
        const caps = capsOf ? capsOf(model) : null;
        return h(
          'tr',
          { key: model.id },
          h(
            'td',
            { style: S.td },
            h('div', { style: S.mono }, model.servedModelName || model.id, caps ? h(CapBadges, { modalities: caps, t }) : null),
            h(
              'div',
              { style: { ...S.dim, fontSize: 11 } },
              `${model.containerName || '—'} · ${model.image || '—'}${model.blocker ? ` · ${model.blocker}` : ''}`
            )
          ),
          h('td', { style: S.td }, h('span', { style: S.mono }, String(model.port ?? '—'))),
          h('td', { style: S.td }, h('span', { style: S.mono }, model.contextLength ? kb(model.contextLength) : '—')),
          h('td', { style: S.td }, h('span', { style: S.mono }, model.weightsSize || '—')),
          h(
            'td',
            { style: { ...S.td, whiteSpace: 'nowrap' } },
            h('span', { style: { ...S.pill(tone), marginRight: 8 } }, label),
            model.ready && !model.running
              ? h(
                  'button',
                  {
                    type: 'button',
                    style: { ...S.btn, marginRight: 6 },
                    disabled: busy,
                    onClick: () => (switchAsk === model.id ? void onSwitch(model) : setSwitchAsk(model.id)),
                  },
                  switchAsk === model.id ? t('switchAsk') : t('switch')
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                style: { ...S.btn, marginRight: 6 },
                disabled: busy || jobRunning,
                onClick: () => void onUpdate(model, false),
              },
              updateBusy === model.id ? t('updateRunning') : t('update')
            ),
            h(
              'button',
              {
                type: 'button',
                style: S.btn,
                disabled: busy || jobRunning,
                onClick: () => void onDelete(model),
              },
              delAsk === model.id ? t('removeAsk') : t('remove')
            )
          )
        );
      })
    )
  );
}


/** A password input with a show/hide switch: typing a long secret blind is the
 *  single most common cause of "the password is right but login fails". */
export function PasswordField(props) {
  const t = props?.t ?? ((key) => key);
  const styles = props?.styles ?? S;
  const [visible, setVisible] = useState(false);
  return h(
    'label',
    { style: styles.field },
    h('span', { style: styles.label }, props.label),
    h(
      'div',
      { style: { display: 'flex', gap: 6, alignItems: 'center' } },
      h('input', {
        type: visible ? 'text' : 'password',
        value: props.value ?? '',
        onChange: (event) => props.onChange(event.target.value),
        className: 'sd-input',
        style: { ...styles.input, flex: 1, minWidth: 0 },
        spellCheck: false,
        autoComplete: 'off',
      }),
      h(
        'button',
        {
          type: 'button',
          style: { ...styles.btn, whiteSpace: 'nowrap', padding: '2px 8px' },
          onClick: (event) => {
            event.preventDefault();
            setVisible(!visible);
          },
          title: visible ? t('hidePassword') : t('showPassword'),
        },
        visible ? t('hidePassword') : t('showPassword')
      )
    )
  );
}

// ── sidebar trigger ─────────────────────────────────────────────────────
/** Account state in this panel's status bar: the name when signed in, sign-in otherwise. */
