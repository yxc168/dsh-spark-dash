/**
 * React access and the tiny shared store. The client half is evaluated with
 * `new Function`, so the framework arrives through setReact() before any
 * component renders; everything else imports the wrappers below.
 */
let React = null;
export function setReact(value) { React = value; }
export const getReact = () => React;
export const h = (...args) => React.createElement(...args);
export const useCallback = (...args) => React.useCallback(...args);
export const useEffect = (...args) => React.useEffect(...args);
export const useRef = (...args) => React.useRef(...args);
export const useState = (...args) => React.useState(...args);
export const useSyncExternalStore = (...args) => React.useSyncExternalStore(...args);


// Injected by scripts/build-client.mjs from package.json; the literal is only a
// fallback for running the sources unbundled.
export const BUNDLE = typeof __BUNDLE_VERSION__ === 'string' ? __BUNDLE_VERSION__ : '0.0.0-dev';

export const fill = (text, vars) => String(text).replace(/\{\{(\w+)\}\}/g, (_, key) => (vars[key] ?? ''));
export const IS_WINDOWS = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '');
export const quitHint = (t) => (IS_WINDOWS ? t('quitHintWin') : t('quitHintMac'));

export let isOpen = false;
export const listeners = new Set();
export const notify = () => listeners.forEach((fn) => fn());
export const setOpen = (value) => {
  isOpen = value;
  notify();
};
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const useIsOpen = () => useSyncExternalStore(subscribe, () => isOpen, () => isOpen);

/**
 * A breadcrumb for "the page opened and then the window stopped responding".
 *
 * The host appends it to <state>/open-trace.log, so after a force quit the last
 * line on disk still names the step the renderer reached. Fire-and-forget: a
 * breadcrumb must never be the reason a click fails.
 */
/** A value key for an array-shaped dependency: identity changes must not re-run effects. */
export const listKey = (value) => (Array.isArray(value) ? value.join(',') : '');

export const traceStep = (event, detail = null) => {
  try {
    if (typeof fetch !== 'function') return;
    void fetch('/spark-dash/api/trace', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event, detail, at: Date.now() }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* ignore */
  }
};

// ── style tokens ────────────────────────────────────────────────────────
export const featureLevel = (version) => String(version ?? "").split(".").slice(0, 2).join(".");

export const tps = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '—');
export const secs = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : '—');
export const gb = (mb) => (typeof mb === 'number' && Number.isFinite(mb) ? `${(mb / 1024).toFixed(1)} GB` : '—');
export const kb = (n) => (typeof n === 'number' ? `${Math.round(n / 1024)}K` : '—');

/** 35067170 → 3507 万, so a token counter stays readable. */
export const bigNumber = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)} 亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(0)} 万`;
  return String(Math.round(n));
};

/**
 * Read an optional Cordis service from a slot callback.
 *
 * The client context is a strict proxy: a property the plugin did not declare in
 * `inject` THROWS (`cannot get property "x" without inject`) instead of reading as
 * undefined. A bare `ctx.uiWorkspace` inside a slot render therefore takes the
 * whole panel down, so an optional service is always probed behind try/catch.
 */
export function optionalService(ctx, name) {
  try {
    return ctx?.[name] ?? null;
  } catch {
    return null;
  }
}

export async function api(path, options) {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, ...(options ?? {}) });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error(`unexpected answer from ${path}`);
  return json;
}

/**
 * The host's own design tokens. These are the names dsh-context (the panel
 * that looks native) uses: the mask for the scrim, shadow-lv3 for elevation,
 * button-primary-fill + label-primary-foreground for a filled action, the
 * mono family for numbers. Inventing colours is what made this panel look
 * foreign; there is a token for nearly everything.
 */
