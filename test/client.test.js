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
  createElement: (type, props, ...children) => ({ type, props, children }),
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

test("the page renders nothing while closed and its tabs while open", async () => {
  // `useSyncExternalStore` is the open flag: false = closed, true = open.
  const closed = await applyWith(React);
  const pageClosed = closed.find((entry) => entry.options.id === "spark-dash-panel");
  assert.equal(render(pageClosed.component({ t: (key) => key })), null, "closed page renders nothing");

  const openReact = { ...React, useSyncExternalStore: () => true };
  const opened = await applyWith(openReact);
  const pageOpen = opened.find((entry) => entry.options.id === "spark-dash-panel");
  const tree = render(pageOpen.component({ t: (key) => key }));
  assert.ok(tree, "open page renders a sheet");
  const text = JSON.stringify(tree);
  for (const key of ["tabOverview", "tabModels", "tabAgents", "tabBench", "tabDeploy"]) {
    assert.ok(text.includes(key), `open page shows the ${key} tab`);
  }
});
