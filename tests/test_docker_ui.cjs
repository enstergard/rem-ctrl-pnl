const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function main() {
  const requests = [];
  const responses = [];
  const terminals = [];
  let running = false;
  let confirmation = false;
  let confirmations = 0;
  const out = { output: { scrollHeight: 0 }, resultMeta: {} };
  const target = { host: "fixture.invalid", user: "root", port: 22 };
  const context = {
    document: { querySelector: () => null },
    collectOneTimeServer: () => target,
    slotConn: () => ({ oneTimeActive: true }),
    hasRunnableTarget: () => true,
    slotRunning: () => running,
    setSlotRunning: (slot, value) => { running = value; },
    slotEls: () => out,
    renderCommands() {}, setOutputText() {}, appendOutputText() {}, scrollOutputIntoView() {},
    window: { confirm() { confirmations++; return confirmation; } },
    openTerminalSession(...args) { terminals.push(args); },
    async fetch(url, options) {
      requests.push({ url, options, payload: JSON.parse(options.body) });
      assert(responses.length, "Unexpected request; all network responses must be mocked");
      const body = responses.shift();
      return { ok: true, json: async () => body };
    },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../app/static/docker.js"), "utf8"), context);
  const listing = (state) => ({ docker_available: true, daemon_available: true, containers: [{ id: "a".repeat(64), state }] });

  responses.push(listing("running"), listing("exited"));
  await vm.runInContext("loadDockerContainers('a')", context);
  assert.equal(vm.runInContext("dockerViews.a.data.containers[0].state", context), "running");
  await vm.runInContext("loadDockerContainers('a')", context);
  assert.equal(vm.runInContext("dockerViews.a.data.containers[0].state", context), "exited");
  assert.equal(requests.filter((item) => item.url === "/api/docker/list").length, 2);
  assert(vm.runInContext("dockerViews.a.updatedAt", context));

  for (const action of ["networks", "images", "volumes", "disk_usage"]) {
    responses.push({ ok: true, stdout: "result\n" });
    await vm.runInContext(`runDockerSystemCommand('a', dockerSystemActions.find(item => item.action === '${action}'))`, context);
    assert.equal(requests.at(-1).url, "/api/docker/system");
    assert.equal(requests.at(-1).payload.action, action);
    assert.equal(running, false);
  }

  const beforeCancel = requests.length;
  await vm.runInContext("runDockerSystemCommand('a', dockerSystemActions.find(item => item.action === 'prune_volumes'))", context);
  assert.equal(requests.length, beforeCancel, "Cancel must not send a destructive request");
  assert.equal(confirmations, 1);

  confirmation = true;
  responses.push({ ok: true, stdout: "mock cleanup result" }, listing("running"));
  await vm.runInContext("runDockerSystemCommand('a', dockerSystemActions.find(item => item.action === 'prune_volumes'))", context);
  const pruneRequest = requests.find((item) => item.payload.action === "prune_volumes");
  assert.equal(pruneRequest.payload.confirmed, true);
  assert.equal(requests.at(-1).url, "/api/docker/list", "Cleanup must refresh container status");
  assert(requests.every((item) => item.options.cache === "no-store"));
  assert.equal(responses.length, 0);
  context.shellContainer = { id: "b".repeat(64), name: "test-container", state: "running" };
  vm.runInContext("openDockerShell('a', shellContainer)", context);
  assert.equal(terminals.length, 1);
  assert.equal(terminals[0][0], "docker_shell");
  assert.equal(terminals[0][1], "Docker · test-container");
  assert.equal(terminals[0][3].containerId, context.shellContainer.id);
  context.shellContainer.state = "exited";
  vm.runInContext("openDockerShell('a', shellContainer)", context);
  assert.equal(terminals.length, 1, "Stopped container must not open an interactive shell");
  console.log("Docker UI: repeated refresh, four views, cleanup confirmation and post-cleanup refresh passed (mocked network)");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
