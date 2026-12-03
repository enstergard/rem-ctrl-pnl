const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { setImmediate } = require("node:timers/promises");

async function main() {
  const elements = new Map();
  const writes = [];
  const links = [];
  let closed = false;
  let aborted = false;
  let requested = 0;
  let source;
  let now = 0;
  const window = {
    addEventListener() {},
    setTimeout(callback) { callback(); },
    async showSaveFilePicker({ suggestedName }) {
      assert.equal(suggestedName, "fixture-large.bin");
      assert.equal(requested, 0, "Picker opens before requesting the file");
      return {
        async createWritable() {
          return new WritableStream({
            write(chunk) { writes.push(chunk.length); },
            close() { closed = true; },
            abort() { aborted = true; },
          });
        },
      };
    },
  };
  const context = {
    AbortController, Response, TransformStream, URL,
    performance: { now: () => (now += 150) },
    window,
    document: {
      querySelector(selector) {
        if (!elements.has(selector)) {
          const classes = new Set();
          elements.set(selector, {
            dataset: {}, listeners: {},
            addEventListener(event, listener) { this.listeners[event] = listener; },
            classList: {
              add: (name) => classes.add(name), remove: (name) => classes.delete(name),
              contains: (name) => classes.has(name),
            },
            removeAttribute(name) { delete this[name]; },
          });
        }
        return elements.get(selector);
      },
      querySelectorAll: () => [],
      createElement: () => ({ click() { links.push(this.download); }, remove() {} }),
      body: { append() {} },
    },
    fetch(url, { signal }) {
      assert.equal(url, "/api/sftp/download");
      requested++;
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          source = controller;
          signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      }), { headers: { "Content-Length": "8", "Content-Disposition": "attachment; filename*=UTF-8''saved.bin" } }));
    },
  };
  vm.createContext(context);
  const script = fs.readFileSync(path.join(__dirname, "../app/static/app.js"), "utf8");
  vm.runInContext(script.replace("loadState().catch((err) => setError(err.message));", ""), context);
  const start = () => vm.runInContext("downloadSftpFile({host: 'fixture'}, '/large.bin')", context);
  const status = () => elements.get("#sftpDownloadStatus").textContent;

  const save = start();
  await setImmediate();
  source.enqueue(new Uint8Array(4));
  await setImmediate();
  assert.match(status(), /4 B из 8 B · 50%/);
  assert.deepEqual(writes, [4]);
  assert.equal(closed, false);
  source.enqueue(new Uint8Array(4));
  source.close();
  await save;
  assert(closed);
  assert.match(status(), /Файл сохранён/);

  const directPicker = window.showSaveFilePicker;
  requested = 0;
  const cancel = start();
  await setImmediate();
  elements.get("#sftpDownloadCancel").listeners.click();
  await cancel;
  assert(aborted);
  assert.equal(status(), "Скачивание отменено");

  delete window.showSaveFilePicker;
  const fallback = start();
  await setImmediate();
  source.enqueue(new Uint8Array(4));
  await setImmediate();
  assert.match(status(), /50%/);
  source.enqueue(new Uint8Array(4));
  source.close();
  await fallback;
  assert.deepEqual(links, ["saved.bin"]);

  const incomplete = start();
  await setImmediate();
  source.enqueue(new Uint8Array(4));
  source.close();
  await incomplete;
  assert.match(status(), /Файл получен не полностью/);
  assert.deepEqual(links, ["saved.bin"]);

  window.showSaveFilePicker = async () => { throw new DOMException("Dismissed", "AbortError"); };
  requested = 0;
  await start();
  assert.equal(requested, 0);
  assert.equal(status(), "Скачивание отменено");
  window.showSaveFilePicker = directPicker;
  console.log("SFTP UI: picker before download, chunk progress, cancellation, fallback and truncation passed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
