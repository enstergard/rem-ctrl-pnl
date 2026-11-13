const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

class Element {
  constructor() { this.children = []; this.dataset = {}; this.listeners = {}; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  setAttribute() {}
}

async function main() {
  const running = { a: false, b: false };
  const requests = [];
  let password = true;
  let fail = false;
  const target = { host: "fixture.invalid", user: "root", port: 22 };
  const context = {
    document: { createElement: () => new Element() },
    createDetails: (key, title) => Object.assign(new Element(), { key, title }),
    renderCommandCard: () => new Element(),
    collectOneTimeServer: () => target,
    slotConn: () => ({ oneTimeActive: true }), hasRunnableTarget: () => true,
    slotRunning: (slot) => running[slot],
    setSlotRunning: (slot, value) => { running[slot] = value; },
    slotEls: () => ({ resultMeta: {} }),
    setError() {}, setOutputText() {}, appendOutputText() {}, scrollOutputIntoView() {}, renderCommands() {},
    async fetch(url, options) {
      const payload = JSON.parse(options.body);
      requests.push({ url, payload });
      if (url.endsWith("/password")) password = payload.enabled;
      return { ok: !fail, json: async () => fail ? { detail: "test failure" } : {
        password_enabled: password, password_authentication: password,
        keyboard_interactive: false, pubkey_authentication: true, notes: [], summary: "status",
      } };
    },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../app/static/ssh-auth.js"), "utf8"), context);
  const buttons = (slot = "a") => {
    context.slot = slot;
    return vm.runInContext("renderSshActions([], slot).children[1].children[0].children.at(-1).children", context);
  };
  assert.deepEqual(buttons().map((item) => item.disabled), [false, true, true]);
  await vm.runInContext("runSshAuthAction('a', 'check')", context);
  assert.deepEqual(buttons().map((item) => item.disabled), [false, false, true]);
  await vm.runInContext("runSshAuthAction('a', 'disable')", context);
  assert.equal(requests.at(-1).payload.enabled, false);
  assert.deepEqual(buttons().map((item) => item.disabled), [false, true, false]);
  const count = requests.length;
  await vm.runInContext("runSshAuthAction('a', 'disable')", context);
  assert.equal(requests.length, count, "Inactive action must not send a request");
  await vm.runInContext("runSshAuthAction('a', 'enable')", context);
  assert.equal(requests.at(-1).payload.enabled, true);
  assert.deepEqual(buttons().map((item) => item.disabled), [false, false, true]);
  assert.deepEqual(buttons("b").map((item) => item.disabled), [false, true, true]);
  fail = true;
  await vm.runInContext("runSshAuthAction('a', 'check')", context);
  assert.deepEqual(buttons().map((item) => item.disabled), [false, true, true]);
  assert.equal(running.a, false);
  console.log("SSH auth UI: initial state, check, both toggles, inactive actions, server isolation and errors passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
