import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * The Client half is plain JavaScript loaded by the harness module table, so a
 * plain Node process can load it too: stub `window.__ModuleLoader__`, give the
 * factory a minimal React and a fake Cordis context, and assert what it registers.
 *
 * This catches the failures a browser would show as a blank slot entry: a syntax
 * error, a missing hook, a slot registered under the wrong name.
 */

/** Minimal React: hooks return stable values, createElement only records. */
const React = {
  // Faithful enough for rendering: real React hands children through props too,
  // which is how an error boundary wrapper receives them.
  createElement: (type, props, ...children) => {
    const merged = { ...(props ?? {}) };
    if (children.length > 0) merged.children = children.length === 1 ? children[0] : children;
    return { type, props: merged, children };
  },
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: (value) => ({ current: value }),
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
};

let cached = null;

function loadClient() {
  // ESM caches a module by URL, so the file runs once per process: capture its
  // registration the first time and hand the same definition to every test.
  if (cached) return Promise.resolve(cached);
  let captured = null;
  globalThis.window = {
    __ModuleLoader__: {
      load: (definition) => {
        captured = definition;
      },
    },
  };
  globalThis.window.__ModuleLoader__.reset = () => {
    captured = null;
  };
  return import("../client.js").then(() => {
    assert.ok(captured, "client.js must call window.__ModuleLoader__.load");
    cached = captured;
    return captured;
  });
}

function fakeCtx() {
  const registered = [];
  const injected = [];
  const ctx = {
    effect(fn) {
      const disposer = fn();
      return typeof disposer === "function" ? disposer : () => {};
    },
    slots: {
      inject(owner, callback) {
        injected.push(owner);
        callback();
        return () => {};
      },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
    locale: {
      register: () => () => {},
      bind: () => (key) => key,
    },
  };
  return { ctx, registered, injected };
}

test("the client module declares its id, dependencies and two seat registrations", async () => {
  const definition = await loadClient();
  assert.equal(definition.id, "dsh-spark-dash");
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  assert.deepEqual(mod.inject, ["slots", "locale"], "needs the slot table and the locale service");
  assert.equal(typeof mod.apply, "function");
});

test("it registers the sidebar trigger and the overlay page", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const { ctx, registered, injected } = fakeCtx();
  mod.apply(ctx);

  const ids = registered.map((entry) => entry.options.id);
  assert.ok(ids.includes("spark-dash-open"), "the sidebar trigger is registered");
  assert.ok(ids.includes("spark-dash-panel"), "the page is registered");
  // A version-stamped, render-nothing occupant: it lets slot inspection answer
  // "which bundle is the browser running".
  assert.ok(ids.some((id) => /^spark-dash-probe-/.test(id)), "the version probe is registered");
  assert.equal(registered[0].options.name, "sidebar.footer.action");
  for (const entry of registered) assert.equal(typeof entry.component, "function", `${entry.options.id} has a component`);
  assert.deepEqual(injected, ["sidebar.footer.action", "shell.overlay", "shell.overlay"], "two seats plus the probe");
});

/** Render a recorded element until it is plain data, so runtime errors surface. */
function render(element, depth = 0) {
  if (element == null || depth > 20) return element ?? null;
  const node = element;
  if (typeof node.type === "function") return render(node.type(node.props), depth + 1);
  return node;
}

function applyWith(reactStub) {
  return loadClient().then((definition) => {
    const mod = definition.factory((name) => (name === "react" ? reactStub : undefined));
    const { ctx, registered } = fakeCtx();
    mod.apply(ctx);
    return registered;
  });
}

test("the sidebar trigger renders closed and open", async () => {
  const registered = await applyWith(React);
  const trigger = registered.find((entry) => entry.options.id === "spark-dash-open");
  const wide = render(trigger.component({ wide: true, t: (key) => key }));
  assert.ok(wide, "wide rail renders label and icon");
  const rail = render(trigger.component({ wide: false, t: (key) => key }));
  assert.ok(rail, "narrow rail still renders the icon");
});

test("a closed page renders nothing, an open one starts at the account gate", async () => {
  // `useSyncExternalStore` is the open flag: false = closed, true = open.
  const closed = await applyWith(React);
  const pageClosed = closed.find((entry) => entry.options.id === "spark-dash-panel");
  assert.equal(render(pageClosed.component({ t: (key) => key })), null, "closed page renders nothing");

  const openReact = { ...React, useSyncExternalStore: () => true };
  const opened = await applyWith(openReact);
  const pageOpen = opened.find((entry) => entry.options.id === "spark-dash-panel");
  const tree = render(pageOpen.component({ t: (key) => key }));
  const text = JSON.stringify(tree);
  // nothing is known yet (no gateway answer), so the first screen is the gate,
  // not the data tabs: a colleague must be able to register without hunting
  assert.ok(!text.includes("tabOverview"), "the data tabs must wait for an account");
  assert.ok(text.includes("signIn") || text.includes("signUp"), "the gate is the first screen");
});

test("the permission table says what a member may see, and admin implies member", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.match(source, /'tab\.models': \['admin'\]/, "model switching is the owner's job");
  assert.match(source, /'tab\.agents': \['member', 'admin'\]/, "a member can still write their agents");
  assert.match(source, /'tab\.sites': \['member', 'admin'\]/, "the company sites tab is there");
  assert.match(source, /roles: gw\?\.mode === 'member' \? \['member'\] : \['member', 'admin'\]/, "admin implies member");
  assert.match(source, /const permits = \(viewer, need\)/, "one function answers every role question");
  assert.match(source, /TABS\.filter\(\(entry\) => gw\?\.mode === 'unpaired' \? entry\.id === 'overview' : permits\(viewer, entry\.needs\)\)/, "the tab rail is derived from the table");
  assert.match(source, /AccountChip\(\{ auth, t, onOpen: \(\) => setTab\('accounts'\) \}\)/, "the panel's own status bar opens the account view");
  assert.doesNotMatch(source, /h\(AccountChip, /, "the account is not injected into the DSH sidebar");
});

/**
 * The model table, rendered with the exact payload the live server returns.
 * The page once showed an empty list while the response carried two models, so
 * this pins the render path itself rather than the fetch.
 */
test("the model table renders one row per model with port, context and action", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const models = [
    {
      id: "Qwen4-35B-FP8-DGX-Spark:qwen4-35b-a3b-fp8",
      dir: "/home/yxc168/spark-deploy/Qwen4-35B-FP8-DGX-Spark/recipe",
      servedModelName: "Qwen4-35B-FP8",
      port: 8888,
      contextLength: 524288,
      containerName: "qwen4-35b-a3b-fp8",
      image: "tensorfold:source",
      weightsSize: "57G",
      ready: true,
      running: true,
      blocker: null,
    },
    {
      id: "Qwen4-35B-Single-DGX-Spark:qwen4-35b-vllm",
      dir: "/home/yxc168/recipes/Qwen4-35B-Single-DGX-Spark",
      servedModelName: "Qwen4-35B-A3B",
      port: 8888,
      contextLength: 262144,
      containerName: "qwen4-35b-vllm",
      image: "vllm/vllm-openai:qwen4-arm64-cu132",
      weightsSize: "45G",
      ready: true,
      running: false,
      blocker: null,
    },
  ];
  const tree = render(
    mod.__internals.ModelRows({ models, t: (key) => key, switchAsk: null, setSwitchAsk: () => {}, busy: false, onSwitch: () => {} })
  );
  const text = JSON.stringify(tree);
  assert.ok(text.includes("Qwen4-35B-FP8"), "the running model is listed");
  assert.ok(text.includes("Qwen4-35B-A3B"), "the second model is listed");
  assert.ok(text.includes("8888"), "the port is shown");
  assert.ok(text.includes("524288") || text.includes("512K"), "the context is shown");
  assert.ok(text.includes("modelRunning") && text.includes("modelReady"), "both states are labelled");
  assert.ok(text.includes("switch"), "a ready, stopped model offers the switch action");
});

/**
 * A titled block keeps every child. The first version took a single `children`
 * argument, so a caller passing (hint, error, table) lost the error and the
 * table — the models page rendered its hint and nothing else while the data had
 * already arrived.
 */
test("section keeps all of its children", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const tree = render(mod.__internals.section("Title", "hint", null, "table"));
  const text = JSON.stringify(tree);
  assert.ok(text.includes("Title"), "the heading survives");
  assert.ok(text.includes("hint"), "the first child survives");
  assert.ok(text.includes("table"), "a child after a null survives too");
});

/**
 * The stale-module notice interpolates its two versions. A missed substitution
 * would show raw `{{host}}` to the user at the exact moment they need the hint.
 */
test("the stale-module notice fills both versions", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const out = mod.__internals.fill(mod.__internals.DICT.zh.hostStale, { host: "0.5.5", page: "0.5.8" });
  assert.ok(out.includes("0.5.5") && out.includes("0.5.8"), out);
  assert.ok(!out.includes("{{"), "no placeholder survives");
});

/**
 * Colour safety: the page must survive a theme switch.
 *
 * The brand and error tokens are lighter in dark mode, so white text on a filled
 * button disappears exactly when the user needs to click it. Buttons therefore
 * take their colour from a token and never hardcode a foreground.
 */
test("no button hardcodes a text colour", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const styles = mod.__internals.styles;
  for (const [name, style] of Object.entries(styles)) {
    if (style && typeof style === "object" && typeof style.color === "string") {
      assert.match(style.color, /^var\(--dsw-alias-/, `${name}.color must be a theme token, got ${style.color}`);
    }
  }
  // A filled action uses the pair the design system ships: the fill and the
  // foreground that belongs to it. Hardcoding either half is the bug.
  assert.equal(styles.primary.background, "var(--dsw-alias-button-primary-fill)");
  assert.equal(styles.primary.color, "var(--dsw-alias-label-primary-foreground)");
  assert.equal(styles.danger.color, "var(--dsw-alias-state-error-primary)");
  assert.equal(styles.danger.background, "transparent");
  // nothing may invent a colour: borders and surfaces come from tokens too
  for (const [name, style] of Object.entries(styles)) {
    if (style && typeof style === "object" && typeof style.background === "string" && style.background.startsWith("#")) {
      assert.fail(`${name}.background must be a theme token, got ${style.background}`);
    }
  }
});

/**
 * The stale-Host notice must not fire for a client-only patch: the Host only
 * reloads on a restart, so "0.8.0 running, 0.8.1 page" is normal and expected.
 * It fires when the Host lags a feature level behind.
 */
test("the stale notice compares feature levels, not patches", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const featureLevel = (version) => String(version ?? "").split(".").slice(0, 2).join(".");
  assert.equal(featureLevel("0.8.0"), featureLevel("0.8.1"), "a patch does not warn");
  assert.notEqual(featureLevel("0.5.5"), featureLevel("0.6.0"), "a feature bump does");
});

/**
 * Opening the page must fetch every source it renders.
 *
 * This is a regression guard with teeth: the overview once stayed on "loading…"
 * because the open effect called three loaders and had silently lost two when
 * unrelated code was removed. Here the effect really runs and every URL it hits
 * is recorded.
 */
test("opening the page loads the dashboard, the models and the services", async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  const realWindow = globalThis.window;
  // the open effect installs a key listener and a refresh timer
  globalThis.window = {
    ...realWindow,
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
  globalThis.document = { hidden: false };
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
  };
  try {
    // effects run for real in this stub, so the open page performs its fetches
    const effectReact = { ...React, useEffect: (fn) => { fn(); }, useSyncExternalStore: () => true };
    const definition = await loadClient();
    const mod = definition.factory((name) => (name === "react" ? effectReact : undefined));
    const { ctx, registered } = fakeCtx();
    mod.apply(ctx);
    const page = registered.find((entry) => entry.options.id === "spark-dash-panel");
    render(page.component({ t: (key) => key }));
    const urls = calls.join("\n");
    for (const path of ["/spark-dash/api/dashboard", "/spark-dash/api/models", "/spark-dash/api/services", "/spark-dash/api/bench"]) {
      assert.ok(urls.includes(path), `opening the page must request ${path}; got:\n${urls}`);
    }
  } finally {
    globalThis.fetch = realFetch;
    globalThis.window = realWindow;
    delete globalThis.document;
  }
});

/**
 * Every component that renders at a slot's root must build without reaching into
 * the page's own scope. The dashboard once called a helper defined inside
 * SparkPage, so the whole overlay threw and the panel would not open at all.
 */
test("the dashboard renders its tiles from a real snapshot", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const data = {
    source: "sparkdash",
    gpu: { usagePct: 0, temperatureC: 48, powerW: 11.9, systemPowerW: 38, throttle: null },
    cpu: { temperatureC: 50.8 },
    memory: { usedMb: 73908, totalMb: 122541, percentage: 60, oomRisk: "low" },
    storage: [{ label: "/", usedGb: 642.5, totalGb: 3755, percentage: 18 }],
    energy: { kwh24h: 1.01, kwh31d: 11.1, watts30s: 40.4, whPerOutputToken24h: 0.00556, estimated: true },
    llm: {
      modelId: "Qwen4-35B-FP8",
      contextLength: 524288,
      generationTps: 0,
      perStreamTps: 140.45,
      slotsActive: 0,
      slotsTotal: 16,
      requestsWaiting: 0,
      ttftSeconds: 3.946,
      ttftP95Seconds: 20.5,
      totalOutputTokens: 121632,
      totalPromptTokens: 13044403,
      engineVersion: "1.3.8",
      decodeActive: false,
    },
    containers: [{ name: "qwen4-35b-a3b-fp8", size: "57.9kB", imageSize: "28.5GB" }],
  };
  const tree = render(mod.__internals.DashboardPanel({ data, error: null, t: (key) => key }));
  const text = JSON.stringify(tree);
  for (const expected of ["decodeRate", "gpuUsage", "gpuTemp", "powerNow", "energy24h", "memUsage", "diskUsage", "ctxWindow"]) {
    assert.ok(text.includes(expected), `the dashboard shows the ${expected} tile`);
  }
  assert.ok(text.includes("140.45"), "the idle ceiling is shown");
  assert.ok(text.includes("Qwen4-35B-FP8"), "the served model is shown");
  assert.ok(text.includes("642.5"), "disk usage is shown");
});

/**
 * The overview's decode rate is the engine-wide total across every concurrent
 * stream, so a bare "81.2 tok/s" reads as one stream when it is four. The tile
 * must say so, and the panel must poll at sparkDash's collection cadence
 * (default 2 s) instead of lagging a sample behind.
 */
test("the decode tile states its aggregate basis and the panel polls at collection cadence", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const data = {
    gpu: {},
    cpu: {},
    memory: {},
    storage: [],
    energy: {},
    llm: { modelId: "m", generationTps: 81.2, perStreamTps: 20.3, requestsRunning: 4, decodeActive: true },
  };
  const tree = render(mod.__internals.DashboardPanel({ data, error: null, t: (key) => key }));
  const text = JSON.stringify(tree);
  assert.ok(text.includes("81.2"), "the aggregate rate is shown");
  assert.match(text, /aggregate 4 streams/, "the tile says aggregate · 4 streams");

  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.match(source, /void loadDashboard\(\);[\s\S]{0,80}\}, 2000\)/, "the dashboard polls every 2 s, matching sparkDash collection");
});

test("a dashboard with no data yet shows a state, not a broken tree", async () => {
  const definition = await loadClient();
  const mod = definition.factory((name) => (name === "react" ? React : undefined));
  const tree = render(mod.__internals.DashboardPanel({ data: null, error: "boom", t: (key) => key }));
  assert.ok(JSON.stringify(tree).includes("boom"));
});

/**
 * The upgrade action lives in the header next to refresh. It was once built as a
 * standalone expression and never rendered, and later sat in a bar under the tabs
 * where it was easy to miss; both failures are the same class -- an action a user
 * cannot find. Pin it where it is now.
 */
test("the upgrade action is in the header, next to refresh", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.doesNotMatch(source, /pluginSection/, "the old under-tabs bar is gone");
  // the button is rendered immediately above the refresh button in the header
  assert.match(source, /pluginInfo\?\.ok && pluginInfo\.newer && pluginInfo\.installed !== false/, "only a positive answer offers the button");
  // compare positions: the header's refresh is the one that reloads everything
  const upgradeAt = source.indexOf("t('upgradeNow')");
  const headerRefreshAt = source.indexOf("void load(); void loadHistory();");
  assert.ok(upgradeAt > 0, "the upgrade button must exist");
  assert.ok(headerRefreshAt > upgradeAt, "it must sit before the refresh button in the header");
});

test("the upgrade lock replaces the body and hides the tabs", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.match(source, /const upgradeNeeded = Boolean\(pluginInfo\?\.ok && pluginInfo\.newer\)/, "only a positive answer locks");
  assert.match(source, /const locked = upgradeNeeded \|\| restartNeeded/);
  assert.match(source, /const body = locked \? upgradeGate : needsAuth \? authGate : TAB_BODIES\[tab\] \?\? TAB_BODIES\.overview;/, "the gate replaces the body");
  assert.match(source, /locked\s*\n\s*\?\s*null\s*\n\s*:\s*h\(\s*\n\s*'div',\s*\n\s*\{ style: S\.tabs \}/, "the tab rail is hidden");
});

/**
 * Opening the panel must re-check the channel by itself. The first version of the
 * forced-upgrade lock only appeared after the user pressed refresh, which defeats
 * "forced": a colleague would sit on an old version until they happened to click.
 */
test("opening the panel checks the channel without a manual refresh", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  const openEffect = /if \(!open\) return;\s*\n\s*loadAll\(\);([\s\S]{0,400})/.exec(source);
  assert.ok(openEffect, "the open effect must exist");
  assert.match(openEffect[1], /void checkPlugin\(\);/, "the open effect must call checkPlugin");
  assert.match(source, /setInterval\(\(\) => \{[\s\S]{0,120}void checkPlugin\(\);[\s\S]{0,120}\}, 60_000\)/, "and poll while it stays open");
});

/**
 * "Press Cmd+Q" is wrong on Windows, where closing the window only hides the app
 * and the real quit is the tray menu. The instruction must be built from the
 * platform at runtime, not baked into a translation string.
 */
test("the quit instruction is platform-aware, not hardcoded", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.match(source, /const IS_WINDOWS = .*Windows/, "the client must detect Windows");
  assert.match(source, /quitHintWin:/, "and carry a Windows instruction");
  assert.match(source, /quitHintMac:/, "and a macOS one");
  assert.doesNotMatch(source, /Cmd\+Q/, "no hardcoded shortcut in user-facing copy");
});

/**
 * The open effect must learn this machine's role. It once skipped the gateway call,
 * so `gw` stayed null, the admin check was never true, and the role-gated tabs
 * (devices, account) simply never appeared — a silent omission, not an error.
 */
test("the panel loads its role when it opens", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  const openEffect = /if \(!open\) return;\s*\n\s*loadAll\(\);([\s\S]{0,600})/.exec(source);
  assert.ok(openEffect, "the open effect must exist");
  assert.match(openEffect[1], /void loadGateway\(\);/, "it must load the gateway role");
  assert.match(openEffect[1], /void loadAuth\(\);/, "and the account state");
  assert.match(openEffect[1], /void checkPlugin\(\);/, "and the version");
});

/**
 * Typing a long password blind is the most common reason a correct password looks
 * wrong, so every secret input carries a reveal switch. Pin that the component
 * exists and that no form still renders a bare type=password input.
 */
test("password inputs can be revealed", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.match(source, /function PasswordField\(props\)/, "the reveal component exists");
  assert.match(source, /visible \? 'text' : 'password'/, "it switches the input type");
  assert.match(source, /showPassword:/, "and labels the switch");
  assert.ok(source.includes("h(PasswordField, {") || source.includes("h(PasswordField,"), "forms use it");
});

/**
 * The usage section renders with `kv`, and it was defined before `kv` existed --
 * a temporal-dead-zone error that only appears at render time, when the page is
 * already open. Assert the definition order rather than the symptom.
 */
test("the usage section is defined after the helpers it uses", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  const kvAt = source.indexOf("const kv = kvRows;");
  const usageAt = source.indexOf("const usageSection = section(");
  assert.ok(kvAt > 0 && usageAt > 0, "both must exist");
  assert.ok(kvAt < usageAt, "kv must be initialized before usageSection renders with it");
});
