const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class Element {
  constructor() {
    this.children = [];
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.value = "";
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle(name, force = !classes.has(name)) { if (force) classes.add(name); else classes.delete(name); },
    };
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  setAttribute() {}
  querySelectorAll() { return []; }
}

async function main() {
  const elements = new Map();
  const requests = [];
  const runs = [];
  const targets = { a: { host: "first.invalid", user: "root", port: 22 }, b: { host: "second.invalid", user: "root", port: 22 } };
  let response = { path: "/", parent: "/", entries: [] };
  let ok = true;
  let confirmed = false;
  const context = {
    HTMLElement: Element,
    document: {
      querySelector(selector) { if (!elements.has(selector)) elements.set(selector, new Element()); return elements.get(selector); },
      createElement: () => new Element(),
      querySelectorAll: () => [],
    },
    window: { addEventListener() {}, confirm: () => confirmed },
    async fetch(url, options) {
      requests.push({ url, payload: JSON.parse(options.body) });
      assert.equal(url, "/api/sftp/list", "No download before explicit confirmation");
      return { ok, json: async () => response };
    },
    targets, runs,
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, "../app/static/app.js"), "utf8");
  // Bootstrap is tested in the browser; this harness exercises the actual picker functions.
  vm.runInContext(source.replace("loadState().catch((err) => setError(err.message));", ""), context);
  vm.runInContext(`
    hasRunnableTarget = () => true;
    collectOneTimeServer = ({slot}) => targets[slot];
    setError = () => {};
    runCommand = async (...args) => runs.push(args);
    createDetails = () => document.createElement('details');
  `, context);

  for (const action of ["restore", "devset"]) {
    context.command = { id: "install_bitrix_" + action, title: "Залить " + action + ".php", service: "bitrix-env", action };
    response = { path: "/", parent: "/", entries: [] };
    await vm.runInContext("renderInstallActions([command], 'a').children[0].children[0].children[0].listeners.click()", context);
    assert.equal(runs.length, 0);
    assert.equal(requests.at(-1).payload.one_time_server.host, "first.invalid");
    response = { path: "/web site", parent: "/", entries: [] };
    await vm.runInContext("loadSftpDir('/web site')", context);
    assert.equal(runs.length, 0);
    await vm.runInContext("confirmSftpDirectory()", context);
    assert.equal(runs.length, 1);
    assert.equal(runs[0][0].action, action);
    assert.equal(runs[0][1].target_dir, "/web site");
    assert.equal(runs[0][3], "a");
    assert(elements.get("#sftpModal").classList.contains("hidden"));
    runs.length = 0;
  }

  await vm.runInContext("openSftpBrowser('b', command)", context);
  assert.equal(requests.at(-1).payload.one_time_server.host, "second.invalid");
  elements.get("#sftpPathInput").listeners.input();
  await vm.runInContext("confirmSftpDirectory()", context);
  assert.equal(runs.length, 0, "Typing a path must require opening it before confirmation");
  vm.runInContext("closeSftpBrowser()", context);
  await vm.runInContext("confirmSftpDirectory()", context);
  assert.equal(runs.length, 0, "Cancel must discard the pending operation");

  response = { path: "/web", parent: "/", entries: [{ name: "devset.php", type: "file" }] };
  await vm.runInContext("openSftpBrowser('a', command)", context);
  await vm.runInContext("confirmSftpDirectory()", context);
  assert.equal(runs.length, 0, "Existing file requires replacement approval");
  confirmed = true;
  await vm.runInContext("confirmSftpDirectory()", context);
  assert.equal(runs.length, 1);
  runs.length = 0;

  await vm.runInContext("openSftpBrowser('a', command)", context);
  ok = false;
  response = { detail: "Permission denied" };
  await vm.runInContext("loadSftpDir('/forbidden')", context);
  await vm.runInContext("confirmSftpDirectory()", context);
  assert.equal(runs.length, 0, "Failed navigation must disable confirmation, not use the old directory");
  assert(elements.get("#sftpConfirmDirectoryBtn").disabled);
  vm.runInContext("closeSftpBrowser()", context);
  ok = true;
  response = { path: "/", parent: "/", entries: [] };
  await vm.runInContext("openSftpBrowser('a', command)", context);
  targets.a = { ...targets.a, host: "changed.invalid" };
  await vm.runInContext("confirmSftpDirectory()", context);
  assert.equal(runs.length, 0, "Changed connection must not receive the script");
  assert.match(elements.get("#sftpSelectionStatus").textContent, /Подключение изменилось/);
  vm.runInContext("closeSftpBrowser()", context);
  await vm.runInContext("openSftpBrowser('a')", context);
  assert(!elements.get("#sftpModal").classList.contains("directory-picker"));
  assert(elements.get("#sftpSelectionBar").classList.contains("hidden"));
  console.log("Bitrix directory picker: both buttons, navigation, confirmation, cancel, overwrite, failed navigation, server selection and regular SFTP passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
