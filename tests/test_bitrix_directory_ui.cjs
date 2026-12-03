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
  let missingDefault = false;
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
      assert.equal(url, "/api/sftp/list", "No command before explicit confirmation");
      if (missingDefault && requests.at(-1).payload.path === "/home/bitrix/www") {
        return { ok: false, json: async () => ({ detail: "Missing default directory" }) };
      }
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

  for (const action of ["restore", "devset", "valkey", "memcached"]) {
    const settings = ["valkey", "memcached"].includes(action);
    context.command = { id: "install_bitrix_" + action, title: action, service: "bitrix-env", action };
    response = { path: "/", parent: "/", entries: [] };
    await vm.runInContext("renderInstallActions([command], 'a').children[0].children[0].children[0].listeners.click()", context);
    assert.equal(runs.length, 0);
    assert.equal(requests.at(-1).payload.one_time_server.host, "first.invalid");
    assert.equal(requests.at(-1).payload.path, "/home/bitrix/www");
    if (settings) {
      await vm.runInContext("confirmSftpDirectory()", context);
      assert.equal(runs.length, 0, "Storage requires a Bitrix site root");
      assert(elements.get("#sftpConfirmDirectoryBtn").disabled);
    }
    response = { path: "/web site", parent: "/", entries: settings ? [
      { name: "bitrix", type: "dir", path: "/web site/bitrix" },
    ] : [] };
    await vm.runInContext("loadSftpDir('/web site')", context);
    assert.equal(elements.get("#sftpSelectionStatus").textContent,
      `Файл назначения: /web site/${settings ? "bitrix/.settings_extra.php" : `${action}.php`}`);
    assert.equal(runs.length, 0);
    await vm.runInContext("confirmSftpDirectory()", context);
    assert.equal(runs.length, 1);
    assert.equal(runs[0][0].action, action);
    assert.equal(runs[0][1].target_dir, "/web site");
    assert.equal(runs[0][3], "a");
    assert(elements.get("#sftpModal").classList.contains("hidden"));
    runs.length = 0;
  }

  context.command = { id: "install_bitrix_devset", title: "Залить devset.php", service: "bitrix-env", action: "devset" };
  const up = elements.get("#sftpUpBtn");
  response = { path: "/home/bitrix/www", parent: "/home/bitrix", entries: [] };
  await vm.runInContext("openSftpBrowser('b', command)", context);
  assert(!up.disabled);
  response = { path: "/home/bitrix", parent: "/home", entries: [] };
  await up.listeners.click();
  assert.equal(requests.at(-1).payload.path, "/home/bitrix");
  assert.equal(requests.at(-1).payload.one_time_server.host, "second.invalid");
  assert.equal(elements.get("#sftpSelectionStatus").textContent, "Файл назначения: /home/bitrix/devset.php");
  missingDefault = true;
  response = { path: "/", parent: "/", entries: [] };
  await vm.runInContext("openSftpBrowser('b', command)", context);
  assert.deepEqual(requests.slice(-2).map(({ payload }) => payload.path), ["/home/bitrix/www", "/"]);
  missingDefault = false;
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
  assert(up.disabled);
  response = { path: "/home", parent: "/", entries: [] };
  await vm.runInContext("loadSftpDir('/home')", context);
  assert(!up.disabled);
  response = { path: "/", parent: "/", entries: [] };
  await up.listeners.click();
  assert.equal(requests.at(-1).payload.path, "/");
  assert.equal(elements.get("#sftpPathInput").value, "/");
  assert(up.disabled);
  const beforeInfo = requests.length;
  context.command = { id: "bitrix_valkey_info", title: "Посмотреть инфу Valkey", service: "bitrix-env", action: "valkey-info" };
  await vm.runInContext("renderInstallActions([command], 'a').children[0].children[0].children[0].listeners.click()", context);
  assert.equal(requests.length, beforeInfo, "Valkey INFO must not request a site path");
  assert.equal(runs.length, 1);
  assert.equal(runs[0][0].id, "bitrix_valkey_info");
  console.log("Bitrix site picker: all four actions, destination preview, fallback, confirmation, cancel and overwrite passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
