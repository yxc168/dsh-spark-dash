import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-033 (0.53.0): the ConfirmGate component.
 *
 * The server is the guard; this component is the honest prompt in front of it.
 * Two things must hold: an L1 gate is one click, an L2 gate stays disabled until
 * the typed name matches the name it shows, and the payload handed to the action
 * carries what the server will check.
 */

const CLIENT = path.join(import.meta.dirname, "..", "client.js");

const React = {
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
  if (cached) return Promise.resolve(cached);
  let captured = null;
  globalThis.window = {
    __ModuleLoader__: { load: (definition) => (captured = definition), reset: () => (captured = null) },
  };
  return import(CLIENT).then(() => {
    assert.ok(captured, "client.js must register itself");
    cached = captured;
    return captured;
  });
}

const t = (key) => key;

/** Render a recorded element tree to plain data (components expanded). */
function render(element, depth = 0) {
  if (element == null || depth > 60) return element ?? null;
  if (Array.isArray(element)) return element.map((child) => render(child, depth + 1));
  if (typeof element !== "object") return element;
  if (typeof element.type === "function") return render(element.type({ ...element.props, children: element.children }), depth + 1);
  return { type: element.type, props: { ...element.props }, children: render(element.children, depth + 1) };
}

function buttons(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    node.forEach((child) => buttons(child, out));
    return out;
  }
  if (node.type === "button") out.push(node);
  buttons(node.children, out);
  return out;
}

function inputs(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    node.forEach((child) => inputs(child, out));
    return out;
  }
  if (node.type === "input") out.push(node);
  inputs(node.children, out);
  return out;
}

test("an L1 gate explains the action and confirms in one click", async () => {
  const mod = (await loadClient()).factory((name) => (name === "react" ? React : undefined));
  const ConfirmGate = mod.__internals.ConfirmGate;
  let payload = null;
  const tree = render(
    ConfirmGate({
      t,
      kind: "todoDelete",
      detail: "「核 11 月账单」",
      resourceName: "核 11 月账单",
      onConfirm: (value) => (payload = value),
      onCancel: () => {},
    })
  );
  assert.deepEqual(inputs(tree), [], "L1 asks for no typing");
  const [confirm, cancel] = buttons(tree);
  assert.equal(confirm.props.disabled, false, "the confirm button is live immediately");
  confirm.props.onClick();
  assert.deepEqual(payload, { confirm: true }, "the payload is exactly what the gateway checks");
  assert.equal(typeof cancel.props.onClick, "function", "there is always a way out");
});

test("an L2 gate stays disabled until the typed name matches", async () => {
  const mod = (await loadClient()).factory((name) => (name === "react" ? React : undefined));
  const ConfirmGate = mod.__internals.ConfirmGate;
  let payload = null;
  const draw = (value) =>
    render(
      ConfirmGate({
        t,
        kind: "modelSwitch",
        detail: "切换会停掉当前引擎",
        resourceName: "Qwen4-35B-FP8",
        value,
        onConfirm: (next) => (payload = next),
        onCancel: () => {},
      })
    );

  const [input] = inputs(draw(""));
  assert.ok(input, "L2 asks for the name");
  assert.equal(buttons(draw(""))[0].props.disabled, true, "an empty box cannot confirm");
  assert.equal(buttons(draw("qwen"))[0].props.disabled, true, "a partial name cannot confirm");
  assert.equal(buttons(draw("Qwen4-35B-FP8"))[0].props.disabled, false, "the exact name unlocks it");
  buttons(draw("Qwen4-35B-FP8"))[0].props.onClick();
  assert.deepEqual(payload, { confirm: true, confirmName: "Qwen4-35B-FP8" }, "the typed name travels with the request");
});

test("the payload helper matches the level, and the server-side names are derivable on both sides", async () => {
  const mod = (await loadClient()).factory((name) => (name === "react" ? React : undefined));
  const confirm = mod.__internals.confirm;
  assert.deepEqual(confirm.confirmPayload("todoDelete", "ignored"), { confirm: true });
  assert.deepEqual(confirm.confirmPayload("modelDelete", " Qwen3.8 "), { confirm: true, confirmName: "Qwen3.8" });
  assert.equal(confirm.levelOf("projectArchive"), "L1");
  assert.equal(confirm.levelOf("accountDelete"), "L2");
  assert.equal(confirm.nameMatches("modelDelete", "Qwen3.8", "qwen3.8"), false, "a name is not a fuzzy match");
  assert.equal(confirm.repoNameFromUrl("https://github.com/MiaAI-Lab/Qwen3.8-Flash-Next"), "MiaAI-Lab/Qwen3.8-Flash-Next");
  assert.equal(confirm.repoNameFromUrl("git@github.com:yxc168/dsh-spark-dash.git"), "yxc168/dsh-spark-dash");
  assert.equal(confirm.modelDisplayName({ servedModelName: "qwen3.8", containerName: "vllm" }), "qwen3.8");
  assert.equal(confirm.modelDisplayName({ dir: "/home/yxc168/spark-deploy/foo" }), "foo");
});
