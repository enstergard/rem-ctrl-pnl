const state = {
  commands: [],
  oneTimeActive: false,
  connectionFailed: false,
  passwordEnabled: false,
  connecting: false,
  running: false,
  abortController: null,
  openDetails: new Set(),
  nvmInputs: { a: {}, b: {} },
  sftpPath: "/",
  sftpParent: "/",
  sftpSelectedPath: "",
  sftpBusy: false,
  sftpDownloadController: null,
  sftpDirectorySelection: null,
  sftpDirectoryReady: false,
  sftpGeneration: 0,
  sftpEntries: [],
  dualMode: false,
  connB: {
    oneTimeActive: false,
    connectionFailed: false,
    passwordEnabled: false,
    connecting: false,
  },
  runningB: false,
  abortControllerB: null,
  outputSlot: "a",
  terminalCleanup: null,
  dualSftp: {
    a: { path: "/", parent: "/", entries: [] },
    b: { path: "/", parent: "/", entries: [] },
    busy: false,
    fileBusy: false,
    targetKey: "",
    editor: null,
  },
};

function slotConn(slot) {
  return slot === "b" ? state.connB : {
    oneTimeActive: state.oneTimeActive,
    connectionFailed: state.connectionFailed,
    passwordEnabled: state.passwordEnabled,
    connecting: state.connecting,
  };
}

function setSlotConn(slot, patch) {
  const target = slot === "b" ? state.connB : state;
  Object.assign(target, patch);
}

const els = {
  commands: document.querySelector("#commands"),
  output: document.querySelector("#output"),
  outputPanel: document.querySelector(".output-panel"),
  resultMeta: document.querySelector("#resultMeta"),
  activeServer: document.querySelector("#activeServer"),
  errorBox: document.querySelector("#errorBox"),
  clearBtn: document.querySelector("#clearBtn"),
  stopBtn: document.querySelector("#stopBtn"),
  cancelConnectionBtn: document.querySelector("#cancelConnectionBtn"),
  disconnectBtn: document.querySelector("#disconnectBtn"),
  terminalModal: document.querySelector("#terminalModal"),
  terminalTitle: document.querySelector("#terminalTitle"),
  terminalMeta: document.querySelector("#terminalMeta"),
  terminalMaxBtn: document.querySelector("#terminalMaxBtn"),
  terminalCloseBtn: document.querySelector("#terminalCloseBtn"),
  xtermHost: document.querySelector("#xtermHost"),
  sftpModal: document.querySelector("#sftpModal"),
  sftpTitle: document.querySelector("#sftpTitle"),
  sftpSelectionBar: document.querySelector("#sftpSelectionBar"),
  sftpSelectionStatus: document.querySelector("#sftpSelectionStatus"),
  sftpConfirmDirectoryBtn: document.querySelector("#sftpConfirmDirectoryBtn"),
  sftpCancelDirectoryBtn: document.querySelector("#sftpCancelDirectoryBtn"),
  sftpMeta: document.querySelector("#sftpMeta"),
  sftpCloseBtn: document.querySelector("#sftpCloseBtn"),
  sftpMinimizeBtn: document.querySelector("#sftpMinimizeBtn"),
  sftpMinimizedBanner: document.querySelector("#sftpMinimizedBanner"),
  sftpMinimizedInfo: document.querySelector("#sftpMinimizedInfo"),
  sftpUpBtn: document.querySelector("#sftpUpBtn"),
  sftpPathInput: document.querySelector("#sftpPathInput"),
  sftpGoBtn: document.querySelector("#sftpGoBtn"),
  sftpList: document.querySelector("#sftpList"),
  sftpFileTitle: document.querySelector("#sftpFileTitle"),
  sftpFileMeta: document.querySelector("#sftpFileMeta"),
  sftpDownloadBtn: document.querySelector("#sftpDownloadBtn"),
  sftpDownloadProgress: document.querySelector("#sftpDownloadProgress"),
  sftpDownloadName: document.querySelector("#sftpDownloadName"),
  sftpDownloadBar: document.querySelector("#sftpDownloadBar"),
  sftpDownloadStatus: document.querySelector("#sftpDownloadStatus"),
  sftpDownloadCancel: document.querySelector("#sftpDownloadCancel"),
  sftpDownloadDismiss: document.querySelector("#sftpDownloadDismiss"),
  sftpSaveBtn: document.querySelector("#sftpSaveBtn"),
  sftpCloseFileBtn: document.querySelector("#sftpCloseFileBtn"),
  sftpEditor: document.querySelector("#sftpEditor"),
  sftpResizeHandle: document.querySelector("#sftpResizeHandle"),
  connectionPanel: document.querySelector(".connection-panel"),
  oneTimeForm: document.querySelector("#oneTimeForm"),
  useOneTimeBtn: document.querySelector("#useOneTimeBtn"),
  oneTimeUser: document.querySelector("#oneTimeUser"),
  oneTimeHost: document.querySelector("#oneTimeHost"),
  oneTimePort: document.querySelector("#oneTimePort"),
  oneTimePassword: document.querySelector("#oneTimePassword"),
  // slot B (Сервер 2)
  slotB: document.querySelector('[data-slot="b"]'),
  layout: document.querySelector("#layout"),
  toggleSecondServerBtn: document.querySelector("#toggleSecondServerBtn"),
  dualBridge: document.querySelector("#dualBridge"),
  dualSftpBtn: document.querySelector("#dualSftpBtn"),
  dualBridgeInfo: document.querySelector("#dualBridgeInfo"),
  activeServerB: document.querySelector("#activeServerB"),
  cancelConnectionBtnB: document.querySelector("#cancelConnectionBtnB"),
  disconnectBtnB: document.querySelector("#disconnectBtnB"),
  oneTimeFormB: document.querySelector("#oneTimeFormB"),
  useOneTimeBtnB: document.querySelector("#useOneTimeBtnB"),
  oneTimeUserB: document.querySelector("#oneTimeUserB"),
  oneTimeHostB: document.querySelector("#oneTimeHostB"),
  oneTimePortB: document.querySelector("#oneTimePortB"),
  oneTimePasswordB: document.querySelector("#oneTimePasswordB"),
  commandsB: document.querySelector("#commandsB"),
  outputB: document.querySelector("#outputB"),
  resultMetaB: document.querySelector("#resultMetaB"),
  stopBtnB: document.querySelector("#stopBtnB"),
  clearBtnB: document.querySelector("#clearBtnB"),
  // dual sftp
  dualSftpModal: document.querySelector("#dualSftpModal"),
  dualSftpMeta: document.querySelector("#dualSftpMeta"),
  dualSftpCloseBtn: document.querySelector("#dualSftpCloseBtn"),
  dualOverwrite: document.querySelector("#dualOverwrite"),
  dualSideAName: document.querySelector("#dualSideAName"),
  dualSideBName: document.querySelector("#dualSideBName"),
  dualSendABtn: document.querySelector("#dualSendABtn"),
  dualSendBBtn: document.querySelector("#dualSendBBtn"),
  dualSftpLog: document.querySelector("#dualSftpLog"),
  dualTransferStatus: document.querySelector("#dualTransferStatus"),
  dualSftpMinimizeBtn: document.querySelector("#dualSftpMinimizeBtn"),
  dualSftpMinimizedBanner: document.querySelector("#dualSftpMinimizedBanner"),
  dualSftpMinimizedInfo: document.querySelector("#dualSftpMinimizedInfo"),
  dualEditorPanel: document.querySelector("#dualEditorPanel"),
  dualEditorTitle: document.querySelector("#dualEditorTitle"),
  dualEditorMeta: document.querySelector("#dualEditorMeta"),
  dualEditor: document.querySelector("#dualEditor"),
  dualEditorSaveBtn: document.querySelector("#dualEditorSaveBtn"),
  dualEditorDownloadBtn: document.querySelector("#dualEditorDownloadBtn"),
  dualEditorCloseBtn: document.querySelector("#dualEditorCloseBtn"),
};

const categoryOrder = [
  ["system", "Системные команды"],
  ["restarts", "Службы"],
  ["logs", "Логи"],
  ["ssh", "SSH"],
  ["install", "Установка"],
  ["other", "Другое"],
];

const actionOrder = ["status", "start", "restart", "stop"];
const actionLabels = {
  status: "Статус",
  start: "Запустить",
  restart: "Перезапустить",
  stop: "Остановить",
};
const serviceLabels = {
  httpd: "apache",
};
const logTypeOrder = ["error", "access", "search"];
const logTypeLabels = {
  error: "error",
  access: "access",
  search: "поиск",
};

function setError(message) {
  els.errorBox.textContent = message || "";
  els.errorBox.classList.toggle("hidden", !message);
}

function slotEls(slot) {
  return slot === "b"
    ? { output: els.outputB, resultMeta: els.resultMetaB, stopBtn: els.stopBtnB, clearBtn: els.clearBtnB }
    : { output: els.output, resultMeta: els.resultMeta, stopBtn: els.stopBtn, clearBtn: els.clearBtn };
}

function setOutputText(text, slot = "a") {
  slotEls(slot).output.innerHTML = ansiToHtml(text || "");
}

function appendOutputText(text, slot = "a") {
  slotEls(slot).output.insertAdjacentHTML("beforeend", ansiToHtml(text || ""));
}

function ansiToHtml(input) {
  const text = String(input);
  const colorMap = {
    30: "ansi-black",
    31: "ansi-red",
    32: "ansi-green",
    33: "ansi-yellow",
    34: "ansi-blue",
    35: "ansi-magenta",
    36: "ansi-cyan",
    37: "ansi-white",
    90: "ansi-bright-black",
    91: "ansi-red",
    92: "ansi-green",
    93: "ansi-yellow",
    94: "ansi-blue",
    95: "ansi-magenta",
    96: "ansi-cyan",
    97: "ansi-white",
  };
  let html = "";
  let index = 0;
  let classes = [];
  const pattern = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]/g;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    html += wrapAnsiText(escapeHtml(text.slice(index, match.index)), classes);
    if (match[0].endsWith("m")) {
      const codeText = match[0].slice(2, -1);
      const codes = (codeText || "0").split(";").filter(Boolean).map(Number);
      if (!codes.length) codes.push(0);
      for (const code of codes) {
        if (code === 0) {
          classes = [];
        } else if (code === 39) {
          classes = classes.filter((item) => item === "ansi-bold");
        } else if (code === 1) {
          if (!classes.includes("ansi-bold")) classes.push("ansi-bold");
        } else if (code === 22) {
          classes = classes.filter((item) => item !== "ansi-bold");
        } else if (colorMap[code]) {
          classes = classes.filter((item) => item === "ansi-bold");
          classes.push(colorMap[code]);
        }
      }
    }
    index = pattern.lastIndex;
  }

  html += wrapAnsiText(escapeHtml(text.slice(index)), classes);
  return html;
}

function wrapAnsiText(text, classes) {
  if (!text) return "";
  return classes.length ? `<span class="${classes.join(" ")}">${text}</span>` : text;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function loadState() {
  setError("");
  const res = await fetch("/api/state");
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Config load failed: ${res.status}`);
  }

  const data = await res.json();
  state.commands = data.commands;
  render();
}

function render() {
  renderConnection();
  renderCommands();
}

function renderConnection() {
  renderSlotConnection("a");
  if (state.dualMode) {
    renderSlotConnection("b");
    renderDualBridge();
  }
}

function renderSlotConnection(slot) {
  const conn = slotConn(slot);
  const isB = slot === "b";
  const form = isB ? els.oneTimeFormB : els.oneTimeForm;
  const panel = form.closest(".connection-panel");
  const label = isB ? els.activeServerB : els.activeServer;
  const cancelBtn = isB ? els.cancelConnectionBtnB : els.cancelConnectionBtn;
  const disconnectBtn = isB ? els.disconnectBtnB : els.disconnectBtn;
  const passwordInput = isB ? els.oneTimePasswordB : els.oneTimePassword;

  form.classList.toggle("active", conn.oneTimeActive);
  panel.classList.toggle("connected", conn.oneTimeActive);
  panel.classList.toggle("failed", conn.connectionFailed);
  passwordInput.disabled = !conn.passwordEnabled;

  if (conn.connectionFailed) {
    label.textContent = conn.passwordEnabled ? "Нужен пароль SSH" : "Подключение не удалось";
    cancelBtn.classList.remove("hidden");
    disconnectBtn.classList.add("hidden");
    return;
  }

  if (!conn.oneTimeActive) {
    label.textContent = conn.connecting ? "Проверка подключения..." : "Введите сервер";
    cancelBtn.classList.add("hidden");
    disconnectBtn.classList.add("hidden");
    return;
  }

  const target = collectOneTimeServer({ silent: true, slot });
  label.textContent = target ? `Подключено: ${target.user}@${target.host}:${target.port}` : "Введите сервер";
  cancelBtn.classList.add("hidden");
  disconnectBtn.classList.toggle("hidden", !target);
}

function renderDualBridge() {
  const a = collectOneTimeServer({ silent: true, slot: "a" });
  const b = collectOneTimeServer({ silent: true, slot: "b" });
  const bothReady = state.oneTimeActive && state.connB.oneTimeActive && a && b;
  els.dualBridge.classList.toggle("hidden", !state.dualMode);
  els.dualSftpBtn.disabled = !bothReady;
  els.dualSftpBtn.title = bothReady
    ? "Общий SFTP двух серверов"
    : "Подключитесь к обоим серверам, чтобы открыть общий SFTP";
  els.dualBridgeInfo.textContent = bothReady
    ? `${a.user}@${a.host} ⇄ ${b.user}@${b.host}`
    : "Подключитесь к обоим серверам";
}

function renderCommands() {
  renderCommandsInto(els.commands, "a");
  if (state.dualMode) {
    renderCommandsInto(els.commandsB, "b");
  }
}

function renderCommandsInto(container, slot) {
  container.replaceChildren();

  const grouped = groupCommands(state.commands);
  for (const [categoryId, categoryTitle] of categoryOrder) {
    const commands = grouped.get(categoryId) || [];
    if (!commands.length) continue;

    const details = createDetails(`category:${categoryId}`, categoryTitle, "command-group", slot);

    if (categoryId === "restarts") {
      details.append(renderServiceActions(commands, slot));
    } else if (categoryId === "logs") {
      details.append(renderLogActions(commands, slot));
    } else if (categoryId === "system") {
      details.append(renderSystemActions(commands, slot));
    } else if (categoryId === "install") {
      details.append(renderInstallActions(commands, slot));
    } else if (categoryId === "ssh") {
      details.append(renderSshActions(commands, slot));
    } else {
      const grid = document.createElement("div");
      grid.className = "command-grid";
      for (const command of commands) {
        grid.append(renderCommandCard(command, slot));
      }
      details.append(grid);
    }

    container.append(details);
  }

  container.append(renderDockerMenu(slot));
  const transferDetails = createDetails("category:transfer", "Перенос сайтов", "command-group", slot);
  transferDetails.append(renderTransferActions(slot));
  container.append(transferDetails);
}

function createDetails(key, title, className, slot = "a") {
  key = `${slot}:${key}`;
  const details = document.createElement("details");
  details.className = className;
  details.open = state.openDetails.has(key);

  const summary = document.createElement("summary");
  summary.textContent = title;
  details.append(summary);

  details.addEventListener("toggle", () => {
    if (!details.isConnected) return;
    if (details.open) {
      state.openDetails.add(key);
    } else {
      state.openDetails.delete(key);
    }
  });

  return details;
}

function groupCommands(commands) {
  const grouped = new Map();
  for (const command of commands) {
    const category = categoryOrder.some(([id]) => id === command.category) ? command.category : "other";
    if (!grouped.has(category)) grouped.set(category, []);
    grouped.get(category).push(command);
  }
  return grouped;
}

function serviceLabel(service) {
  return serviceLabels[service] || service;
}

function serviceChoices(commands) {
  for (const command of commands) {
    const choices = command.params?.service?.choices;
    if (Array.isArray(choices) && choices.length) return choices;
  }
  return [...new Set(commands.map((command) => command.service).filter(Boolean))];
}

function renderSystemActions(commands, slot) {
  const wrap = document.createElement("div");
  wrap.className = "system-actions";

  for (const command of commands) {
    wrap.append(renderSystemActionRow({
      title: command.title,
      description: command.description || "",
      buttonText: command.action === "htop" ? "Запустить" : "Запросить",
      buttonClass: `system-btn system-${command.action || "run"}`,
      disabled: slotRunning(slot),
      onClick: (button) => {
        if (command.action === "htop") {
          openHtopTerminal(slot);
        } else {
          runCommand(command, {}, button, slot);
        }
      },
    }));
  }

  wrap.append(renderSystemActionRow({
    title: "Запустить в отдельном терминале",
    description: "Открывает интерактивную SSH shell-сессию в отдельном окне панели.",
    buttonText: "Запустить",
    buttonClass: "system-btn system-terminal",
    disabled: false,
    onClick: () => openSshTerminal(slot),
  }));

  wrap.append(renderSystemActionRow({
    title: "Запуск SFTP",
    description: "Открывает файловый браузер сервера: просмотр, редактирование и скачивание файлов.",
    buttonText: "Открыть",
    buttonClass: "system-btn system-sftp",
    disabled: false,
    onClick: () => openSftpBrowser(slot),
  }));

  return wrap;
}

function slotRunning(slot) {
  return slot === "b" ? state.runningB : state.running;
}

function setSlotRunning(slot, value) {
  if (slot === "b") state.runningB = value;
  else state.running = value;
}

function slotAbortController(slot) {
  return slot === "b" ? state.abortControllerB : state.abortController;
}

function setSlotAbortController(slot, value) {
  if (slot === "b") state.abortControllerB = value;
  else state.abortController = value;
}

function renderSystemActionRow({ title, description, buttonText, buttonClass, disabled, onClick }) {
  const row = document.createElement("div");
  row.className = "system-action-row";

  const button = document.createElement("button");
  button.type = "button";
  button.className = buttonClass;
  button.textContent = buttonText;
  button.disabled = disabled;
  button.addEventListener("click", () => onClick(button));

  const text = document.createElement("div");
  text.className = "system-action-text";

  const heading = document.createElement("strong");
  heading.textContent = title;

  const body = document.createElement("span");
  body.textContent = description;

  text.append(heading, body);
  row.append(button, text);
  return row;
}

function openSshTerminal(slot = "a") {
  if (!hasRunnableTarget(slot)) return;

  const target = collectOneTimeServer({ silent: true, slot });
  openTerminalSession("shell", "SSH терминал", target);
}

function openHtopTerminal(slot = "a") {
  if (!hasRunnableTarget(slot)) return;
  const target = collectOneTimeServer({ silent: true, slot });
  openTerminalSession("htop", "htop", target);
}

function minimizeSftp() {
  els.sftpModal.classList.add("hidden");
  els.sftpMinimizedInfo.textContent = `${state.sftpMeta || ""} · ${state.sftpPath}`;
  els.sftpMinimizedBanner.classList.remove("hidden");
}

function restoreSftp() {
  els.sftpMinimizedBanner.classList.add("hidden");
  els.sftpModal.classList.remove("hidden");
}

const bitrixSiteTargets = new Map([
  ["restore", { file: "restore.php", button: "Загрузить сюда" }],
  ["devset", { file: "devset.php", button: "Загрузить сюда" }],
  ["valkey", { file: "bitrix/.settings_extra.php", button: "Настроить Valkey", settings: true }],
  ["memcached", { file: "bitrix/.settings_extra.php", button: "Включить Memcached", settings: true }],
]);

async function openSftpBrowser(slot = "a", directoryCommand = null) {
  if (state.sftpBusy) return;
  if (!hasRunnableTarget(slot)) return;

  const target = collectOneTimeServer({ silent: true, slot });
  const destination = directoryCommand ? bitrixSiteTargets.get(directoryCommand.action) : null;
  state.sftpGeneration++;
  state.sftpDirectorySelection = destination ? { command: directoryCommand, destination, slot, target } : null;
  state.sftpDirectoryReady = false;
  state.sftpEntries = [];
  els.sftpModal.classList.toggle("directory-picker", Boolean(destination));
  els.sftpSelectionBar.classList.toggle("hidden", !destination);
  els.sftpTitle.textContent = destination ? "Корень сайта" : "SFTP";
  els.sftpConfirmDirectoryBtn.textContent = destination?.button || "Выбрать";
  els.sftpConfirmDirectoryBtn.disabled = true;
  els.sftpSelectionStatus.textContent = "";
  setError("");
  state.sftpMeta = `${target.user}@${target.host}:${target.port}`;
  state.sftpPath = destination ? "/home/bitrix/www" : "/";
  state.sftpParent = "/";
  state.sftpSlot = slot;
  clearSftpEditor("Выберите файл для просмотра или скачивания");
  els.sftpMeta.textContent = state.sftpMeta;
  els.sftpPathInput.value = state.sftpPath;
  els.sftpMinimizedBanner.classList.add("hidden");
  els.sftpModal.classList.remove("hidden");
  await loadSftpDir(state.sftpPath, destination ? "/" : null);
}

function closeSftpBrowser() {
  state.sftpGeneration++;
  state.sftpDirectorySelection = null;
  state.sftpDirectoryReady = false;
  state.sftpBusy = false;
  els.sftpModal.classList.add("hidden");
  els.sftpMinimizedBanner.classList.add("hidden");
  clearSftpEditor("Выберите файл для просмотра или скачивания");
  els.sftpList.replaceChildren();
}

async function confirmSftpDirectory() {
  const selection = state.sftpDirectorySelection;
  if (!selection || state.sftpBusy || !state.sftpDirectoryReady || slotRunning(selection.slot)) return;
  if (!hasRunnableTarget(selection.slot)
      || JSON.stringify(selection.target) !== JSON.stringify(collectOneTimeServer({ silent: true, slot: selection.slot }))) {
    els.sftpSelectionStatus.textContent = "Подключение изменилось. Откройте выбор корня сайта заново.";
    return;
  }
  const { file, settings } = selection.destination;
  const path = state.sftpPath;
  if (!settings && state.sftpEntries.some((entry) => entry.name === file)
      && !window.confirm(`Заменить существующий файл ${path.replace(/\/$/, "")}/${file}?`)) return;
  const button = els.sftpConfirmDirectoryBtn;
  closeSftpBrowser();
  await runCommand(selection.command, { target_dir: path }, button, selection.slot);
}

function openTerminalSession(command, title, target, options = {}) {
  if (!target) return;
  if (!window.Terminal || !window.FitAddon) {
    setError("xterm.js не загрузился. Проверьте доступ к CDN или обновите страницу.");
    return;
  }

  if (state.terminalCleanup) state.terminalCleanup();
  let disposed = false;

  els.terminalModal.classList.remove("hidden");
  els.terminalModal.classList.remove("maximized");
  els.terminalMaxBtn.textContent = "□";
  els.terminalTitle.textContent = title;
  els.terminalMeta.textContent = `${target.user}@${target.host}:${target.port}`;
  els.xtermHost.replaceChildren();

  const term = new window.Terminal({
    cursorBlink: true,
    convertEol: true,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: 13,
    theme: {
      background: "#070a0d",
      foreground: "#dfe7ef",
    },
  });
  const fitAddon = new window.FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.open(els.xtermHost);
  fitAddon.fit();
  term.focus();

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams({
    user: target.user,
    host: target.host,
    port: String(target.port),
    command,
  });
  if (target.password) {
    params.set("password", target.password);
  }
  if (options.containerId) params.set("container_id", options.containerId);
  const socket = new WebSocket(`${protocol}//${window.location.host}/ws/ssh-terminal?${params.toString()}`);

  const sendResize = () => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
    }
  };

  socket.addEventListener("open", () => {
    sendResize();
  });
  socket.addEventListener("message", (event) => {
    if (!disposed) term.write(event.data);
  });
  socket.addEventListener("close", () => {
    if (!disposed) term.write("\r\n[ssh session closed]\r\n");
  });
  socket.addEventListener("error", () => {
    if (!disposed) term.write("\r\n[websocket error]\r\n");
  });

  term.onData((data) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "input", data }));
    }
  });

  const resizeHandler = () => {
    if (disposed) return;
    fitAddon.fit();
    sendResize();
  };
  const refitTerminal = () => {
    requestAnimationFrame(() => {
      resizeHandler();
      requestAnimationFrame(resizeHandler);
    });
  };
  window.addEventListener("resize", resizeHandler);

  els.terminalMaxBtn.onclick = () => {
    els.terminalModal.classList.toggle("maximized");
    els.terminalMaxBtn.textContent = els.terminalModal.classList.contains("maximized") ? "↙" : "□";
    refitTerminal();
    term.focus();
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    socket.close();
    window.removeEventListener("resize", resizeHandler);
    term.dispose();
    if (state.terminalCleanup === cleanup) state.terminalCleanup = null;
  };
  state.terminalCleanup = cleanup;
  els.terminalCloseBtn.onclick = () => {
    cleanup();
    els.terminalModal.classList.add("hidden");
  };
}

function renderServiceActions(commands, slot) {
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";

  const byAction = new Map(commands.map((command) => [command.action || command.id, command]));
  for (const service of serviceChoices(commands)) {
    const details = createDetails(`service:${service}`, serviceLabel(service), "sub-command-group", slot);
    const grid = document.createElement("div");
    grid.className = "action-grid";

    for (const action of actionOrder) {
      const command = byAction.get(action);
      if (!command) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `action-btn action-${action}`;
      button.textContent = actionLabels[action] || command.title;
      button.disabled = slotRunning(slot);
      button.addEventListener("click", () => runCommand(command, { service }, button, slot));
      grid.append(button);
    }

    details.append(grid);
    wrap.append(details);
  }

  return wrap;
}

function renderInstallActions(commands, slot) {
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";

  const byService = new Map();
  for (const command of commands) {
    const service = command.service || "install";
    if (!byService.has(service)) byService.set(service, []);
    byService.get(service).push(command);
  }

  for (const service of installServiceOrder(byService)) {
    const serviceCommands = byService.get(service) || [];
    const details = createDetails(`install:${service}`, installServiceLabel(service), "sub-command-group", slot);
    if (service === "nvm") {
      details.classList.add("nvm-group");
      details.append(renderNvmActions(serviceCommands, slot));
      wrap.append(details);
      continue;
    }
    const grid = document.createElement("div");
    grid.className = "install-action-grid";

    for (const command of serviceCommands) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `install-btn install-${command.service || "generic"}-${command.action || "run"}`;
      button.textContent = command.title;
      button.disabled = slotRunning(slot);
      button.addEventListener("click", () => {
        if (command.service === "bitrix-env" && bitrixSiteTargets.has(command.action)) {
          return openSftpBrowser(slot, command);
        } else {
          runCommand(command, {}, button, slot);
        }
      });
      grid.append(button);
    }

    details.append(grid);
    wrap.append(details);
  }

  return wrap;
}

function renderNvmActions(commands, slot) {
  const grid = document.createElement("div");
  grid.className = "install-action-grid nvm-actions";
  const draft = state.nvmInputs[slot];

  function addField(container, name, schema, placeholder) {
    const field = renderParam(name, { ...schema, default: draft[name] });
    const input = field.querySelector("input");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = placeholder;
    input.required = true;
    input.disabled = slotRunning(slot);
    input.addEventListener("input", () => { draft[name] = input.value; });
    container.append(field);
    return input;
  }

  const userRow = document.createElement("div");
  userRow.className = "nvm-target";
  const user = addField(userRow, "target_user", commands[0].params.target_user, "Например, bitrix");
  grid.append(userRow);
  for (const command of commands) {
    let container = grid;
    let version = null;
    if (command.params.version) {
      container = document.createElement("div");
      container.className = "nvm-version";
      version = addField(container, "version", command.params.version, "Например, 22 или lts/*");
      grid.append(container);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = `install-btn ${command.action === "versions" ? "action-status" : "action-start"}`;
    button.textContent = command.title;
    button.disabled = slotRunning(slot);
    button.addEventListener("click", () => {
      if (!hasRunnableTarget(slot)) return;
      if (!user.value.trim()) {
        user.value = "";
        user.reportValidity();
        return;
      }
      if (version && !version.value.trim()) {
        version.value = "";
        version.reportValidity();
        return;
      }
      const params = { target_user: user.value.trim() };
      if (version) params.version = version.value.trim();
      return runCommand(command, params, button, slot);
    });
    container.append(button);
  }
  return grid;
}

function installServiceOrder(byService) {
  const preferred = ["docker", "bitrix-env", "git", "nvm"];
  const present = [...byService.keys()];
  return [
    ...preferred.filter((service) => byService.has(service)),
    ...present.filter((service) => !preferred.includes(service)).sort(),
  ];
}

function installServiceLabel(service) {
  if (service === "docker") return "Docker";
  if (service === "bitrix-env") return "Битрикс-окружение";
  if (service === "git") return "Git";
  if (service === "nvm") return "NVM";
  return service;
}

function renderTransferActions(slot) {
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";

  const details = createDetails("transfer:modx", "ModX", "sub-command-group", slot);
  const form = document.createElement("form");
  form.className = "transfer-form";

  form.append(
    renderTransferSection("Сайт", [
      ["source_domain", "Prod домен", "site.ru", "text"],
      ["target_domain", "Dev домен", "dev.site.ru", "text"],
      ["source_path", "Путь сайта на prod", "/home/bitrix/ext_www/site.ru", "text"],
      ["target_path", "Путь сайта на dev", "/home/bitrix/ext_www/dev.site.ru", "text"],
    ]),
    renderTransferSection("Prod SSH", [
      ["prod.user", "SSH user", "root", "text"],
      ["prod.host", "Prod host/IP", "prod.example.com", "text"],
      ["prod.port", "Port", "22", "number"],
      ["prod.password", "SSH password", "", "password"],
    ]),
    renderTransferSection("Prod БД", [
      ["prod_db.host", "DB host", "localhost", "text"],
      ["prod_db.name", "DB name", "", "text"],
      ["prod_db.user", "DB user", "", "text"],
      ["prod_db.password", "DB password", "", "password"],
    ]),
    renderTransferSection("Dev SSH", [
      ["dev.user", "SSH user", "root", "text"],
      ["dev.host", "Dev host/IP", "dev.example.com", "text"],
      ["dev.port", "Port", "22", "number"],
      ["dev.password", "SSH password", "", "password"],
    ]),
    renderTransferSection("Dev БД", [
      ["dev_db.host", "DB host", "localhost", "text"],
      ["dev_db.name", "DB name", "", "text"],
      ["dev_db.user", "DB user", "", "text"],
      ["dev_db.password", "DB password", "", "password"],
    ]),
  );

  const actions = document.createElement("div");
  actions.className = "transfer-actions";
  const button = document.createElement("button");
  button.type = "submit";
  button.className = "run-btn";
  button.textContent = "Перенести ModX";
  button.disabled = slotRunning(slot);
  actions.append(button);
  form.append(actions);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await runModxTransfer(form, button);
  });

  details.append(form);
  wrap.append(details);
  return wrap;
}

function renderTransferSection(title, fields) {
  const section = document.createElement("section");
  section.className = "transfer-section";

  const heading = document.createElement("h3");
  heading.textContent = title;
  section.append(heading);

  for (const [name, label, placeholder, type] of fields) {
    const field = document.createElement("label");
    field.className = "field";
    const caption = document.createElement("span");
    caption.textContent = label;
    const input = document.createElement("input");
    input.name = name;
    input.type = type;
    input.placeholder = placeholder;
    if (placeholder && ["root", "22", "localhost"].includes(placeholder)) {
      input.value = placeholder;
    }
    if (!name.endsWith(".password")) {
      input.required = true;
    }
    field.append(caption, input);
    section.append(field);
  }

  return section;
}

function renderLogActions(commands, slot) {
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";

  const byService = new Map();
  for (const command of commands) {
    const service = command.service || "logs";
    if (!byService.has(service)) byService.set(service, []);
    byService.get(service).push(command);
  }

  for (const service of serviceChoicesForLogs(byService)) {
    const serviceCommands = byService.get(service) || [];
    const details = createDetails(`logs:${service}`, serviceLabel(service), "sub-command-group", slot);
    const grid = document.createElement("div");
    grid.className = "log-action-grid";

    serviceCommands
      .sort(compareLogCommands)
      .forEach((command) => {
        if (Object.keys(command.params || {}).length) {
          grid.append(renderLogParamCommand(command, slot));
          return;
        }

        const button = document.createElement("button");
        button.type = "button";
        button.className = `log-btn log-${command.log_type || "default"}${command.stream ? " stream" : ""}`;
        button.textContent = logButtonLabel(command);
        button.disabled = slotRunning(slot);
        button.addEventListener("click", () => runCommand(command, {}, button, slot));
        grid.append(button);

        if (command.downloadable && !command.stream) {
          const downloadBtn = document.createElement("button");
          downloadBtn.type = "button";
          downloadBtn.className = `log-btn download log-${command.log_type || "default"}`;
          downloadBtn.textContent = `Скачать ${logTypeLabels[command.log_type] || command.log_type || "log"}`;
          downloadBtn.disabled = slotRunning(slot);
          downloadBtn.addEventListener("click", () => downloadCommand(command, downloadBtn, slot));
          grid.append(downloadBtn);
        }
      });

    details.append(grid);
    wrap.append(details);
  }

  return wrap;
}

function renderLogParamCommand(command, slot) {
  const form = document.createElement("div");
  form.className = "log-param-row";

  const params = document.createElement("div");
  params.className = "log-param-fields";
  for (const [name, schema] of Object.entries(command.params || {})) {
    params.append(renderParam(name, schema));
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = `log-btn log-${command.log_type || "default"}`;
  button.textContent = command.action === "search" ? "Искать" : command.title;
  button.disabled = slotRunning(slot);
  button.addEventListener("click", () => runCommand(command, params, button, slot));

  form.append(params, button);
  return form;
}

function serviceChoicesForLogs(byService) {
  const preferred = ["nginx", "httpd", "mysql"];
  const present = [...byService.keys()];
  return [
    ...preferred.filter((service) => byService.has(service)),
    ...present.filter((service) => !preferred.includes(service)).sort(),
  ];
}

function compareLogCommands(left, right) {
  const leftType = logTypeOrder.indexOf(left.log_type);
  const rightType = logTypeOrder.indexOf(right.log_type);
  const typeCompare = (leftType === -1 ? 99 : leftType) - (rightType === -1 ? 99 : rightType);
  if (typeCompare !== 0) return typeCompare;
  return Number(left.stream) - Number(right.stream);
}

function logButtonLabel(command) {
  const type = logTypeLabels[command.log_type] || command.log_type || "log";
  return command.stream ? `Мониторить ${type}` : `Показать ${type}`;
}

function renderCommandCard(command, slot) {
  const card = document.createElement("article");
  card.className = "command-card";

  const title = document.createElement("h3");
  title.textContent = command.title;

  const description = document.createElement("p");
  description.textContent = command.description || "Преднастроенная SSH-команда";

  const params = document.createElement("div");
  params.className = "params";
  params.dataset.commandId = command.id;

  for (const [name, schema] of Object.entries(command.params || {})) {
    params.append(renderParam(name, schema));
  }

  const runBtn = document.createElement("button");
  runBtn.type = "button";
  runBtn.className = "run-btn";
  runBtn.textContent = command.id === "add_ssh_key" ? "Добавить" : (command.stream ? "Мониторить" : "Запустить");
  runBtn.disabled = slotRunning(slot);
  runBtn.addEventListener("click", () => runCommand(command, params, runBtn, slot));

  card.append(title, description, params, runBtn);
  return card;
}

function renderParam(name, schema) {
  const label = document.createElement("label");
  label.className = "field";

  const caption = document.createElement("span");
  caption.textContent = schema.label || name;
  label.append(caption);

  let input;
  if (schema.type === "choice") {
    input = document.createElement("select");
    for (const choice of schema.choices || []) {
      const option = document.createElement("option");
      option.value = choice;
      option.textContent = choice;
      input.append(option);
    }
  } else if (schema.multiline) {
    input = document.createElement("textarea");
  } else {
    input = document.createElement("input");
    input.type = schema.type === "int" ? "number" : "text";
    if (schema.min !== undefined) input.min = schema.min;
    if (schema.max !== undefined) input.max = schema.max;
  }

  input.name = name;
  if (schema.default !== undefined) input.value = schema.default;
  label.append(input);
  return label;
}

function collectParams(source) {
  if (!(source instanceof HTMLElement)) return { ...source };

  const values = {};
  for (const field of source.querySelectorAll("input, textarea, select")) {
    values[field.name] = field.value;
  }
  return values;
}

async function runCommand(command, paramsSource, button, slot = "a") {
  if (slotRunning(slot)) return;
  if (!hasRunnableTarget(slot)) return;

  if (command.stream) {
    await runStreamingCommand(command, paramsSource, button, slot);
    return;
  }

  const out = slotEls(slot);
  setSlotRunning(slot, true);
  setError("");
  button.disabled = true;
  button.textContent = "Выполняется...";
  out.resultMeta.textContent = `${command.title} запущена`;
  setOutputText("", slot);
  scrollOutputIntoView(slot);

  try {
    const res = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        one_time_server: collectOneTimeServer({ silent: false, slot }),
        command_id: command.id,
        params: collectParams(paramsSource),
      }),
    });

    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Run failed: ${res.status}`);

    const chunks = [];
    chunks.push(`$ ${body.command}`);
    chunks.push("");
    if (body.stdout) chunks.push(body.stdout.trimEnd());
    if (body.stderr) chunks.push("\n[stderr]\n" + body.stderr.trimEnd());
    if (!body.stdout && !body.stderr) chunks.push("(no output)");
    setOutputText(chunks.join("\n"), slot);
    out.output.scrollTop = out.output.scrollHeight;
    out.resultMeta.textContent = `exit ${body.exited} · ${body.duration}s · ${body.ok ? "ok" : "failed"}`;
  } catch (err) {
    setError(err.message);
    setOutputText(err.stack || err.message, slot);
    out.output.scrollTop = out.output.scrollHeight;
    scrollOutputIntoView(slot);
    out.resultMeta.textContent = "Ошибка выполнения";
  } finally {
    setSlotRunning(slot, false);
    renderCommands();
  }
}

async function downloadCommand(command, button, slot = "a") {
  if (slotRunning(slot)) return;
  if (!hasRunnableTarget(slot)) return;

  const out = slotEls(slot);
  setSlotRunning(slot, true);
  setError("");
  button.disabled = true;
  button.textContent = "Скачивание...";
  out.resultMeta.textContent = `${command.title}: скачивание`;

  try {
    const res = await fetch("/api/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        one_time_server: collectOneTimeServer({ silent: false, slot }),
        command_id: command.id,
        params: {},
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Download failed: ${res.status}`);
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filenameFromDisposition(res.headers.get("Content-Disposition")) || `${command.id}.log`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    out.resultMeta.textContent = `${command.title}: файл скачан`;
  } catch (err) {
    setError(err.message);
    out.resultMeta.textContent = "Ошибка скачивания";
  } finally {
    setSlotRunning(slot, false);
    renderCommands();
  }
}

async function runModxTransfer(form, button, slot = "a") {
  if (slotRunning(slot)) return;

  const out = slotEls(slot);
  setSlotRunning(slot, true);
  const controller = new AbortController();
  setSlotAbortController(slot, controller);
  setError("");
  button.disabled = true;
  button.textContent = "Перенос...";
  out.stopBtn.classList.remove("hidden");
  out.resultMeta.textContent = "Перенос ModX запущен";
  setOutputText("", slot);
  scrollOutputIntoView(slot);

  try {
    const res = await fetch("/api/transfer/modx", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(collectModxTransferPayload(form)),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Transfer failed: ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      appendOutputText(decoder.decode(value, { stream: true }), slot);
      out.output.scrollTop = out.output.scrollHeight;
    }

    out.resultMeta.textContent = "Перенос ModX завершен";
  } catch (err) {
    if (err.name === "AbortError") {
      appendOutputText("\n[transfer stopped]\n", slot);
      out.resultMeta.textContent = "Перенос остановлен";
    } else {
      setError(err.message);
      appendOutputText(`\n[error] ${err.message}\n`, slot);
      out.resultMeta.textContent = "Ошибка переноса";
    }
  } finally {
    setSlotRunning(slot, false);
    setSlotAbortController(slot, null);
    out.stopBtn.classList.add("hidden");
    renderCommands();
  }
}

function collectModxTransferPayload(form) {
  const value = (name) => form.elements[name].value.trim();
  return {
    source_domain: value("source_domain"),
    target_domain: value("target_domain"),
    source_path: value("source_path"),
    target_path: value("target_path"),
    prod: {
      user: value("prod.user"),
      host: value("prod.host"),
      port: Number.parseInt(value("prod.port") || "22", 10),
      password: value("prod.password") || null,
    },
    dev: {
      user: value("dev.user"),
      host: value("dev.host"),
      port: Number.parseInt(value("dev.port") || "22", 10),
      password: value("dev.password") || null,
    },
    prod_db: {
      host: value("prod_db.host"),
      name: value("prod_db.name"),
      user: value("prod_db.user"),
      password: value("prod_db.password"),
    },
    dev_db: {
      host: value("dev_db.host"),
      name: value("dev_db.name"),
      user: value("dev_db.user"),
      password: value("dev_db.password"),
    },
  };
}

function filenameFromDisposition(header) {
  if (!header) return "";

  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded) return decodeURIComponent(encoded[1]);

  const plain = header.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : "";
}

async function loadSftpDir(path, fallbackPath = null) {
  if (state.sftpBusy) return;
  const generation = state.sftpGeneration;
  state.sftpBusy = true;
  state.sftpDirectoryReady = false;
  els.sftpPathInput.disabled = true;
  els.sftpGoBtn.disabled = true;
  els.sftpUpBtn.disabled = true;
  els.sftpConfirmDirectoryBtn.disabled = true;
  els.sftpSelectionStatus.textContent = "Загрузка директории...";
  renderSftpLoading("Загрузка...");

  try {
    const data = await sftpJson("/api/sftp/list", { path }).catch((error) => {
      if (!fallbackPath || generation !== state.sftpGeneration) throw error;
      return sftpJson("/api/sftp/list", { path: fallbackPath });
    });
    if (generation !== state.sftpGeneration) return;
    state.sftpPath = data.path;
    state.sftpParent = data.parent;
    els.sftpPathInput.value = data.path;
    state.sftpEntries = data.entries || [];
    const destination = state.sftpDirectorySelection?.destination;
    state.sftpDirectoryReady = !destination?.settings || state.sftpEntries.some(
      (entry) => entry.name === "bitrix" && (entry.type === "dir" || entry.type === "link"),
    );
    if (destination) {
      const filePath = `${data.path.replace(/\/$/, "")}/${destination.file}`;
      els.sftpSelectionStatus.textContent = state.sftpDirectoryReady
        ? `Файл назначения: ${filePath}`
        : "Выберите корень сайта, в котором есть каталог bitrix.";
    }
    renderSftpEntries(state.sftpEntries);
  } catch (err) {
    if (generation !== state.sftpGeneration) return;
    els.sftpSelectionStatus.textContent = err.message;
    setError(err.message);
    renderSftpLoading("Не удалось открыть директорию");
  } finally {
    if (generation === state.sftpGeneration) {
      state.sftpBusy = false;
      els.sftpPathInput.disabled = false;
      els.sftpGoBtn.disabled = false;
      els.sftpUpBtn.disabled = state.sftpPath === "/";
      els.sftpConfirmDirectoryBtn.disabled = !state.sftpDirectoryReady;
    }
  }
}

function renderSftpLoading(message) {
  const row = document.createElement("div");
  row.className = "sftp-row";
  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = message;
  row.append(name);
  els.sftpList.replaceChildren(row);
}

function renderSftpEntries(entries) {
  const rows = [];
  if (state.sftpPath !== "/") {
    rows.push(renderSftpParentRow());
  }

  for (const entry of entries) {
    if (state.sftpDirectorySelection && !["dir", "link"].includes(entry.type)) continue;
    rows.push(renderSftpEntry(entry));
  }

  if (!rows.length) {
    renderSftpLoading("Директория пустая");
    return;
  }

  els.sftpList.replaceChildren(...rows);
}

function openSftpParent() {
  if (state.sftpPath !== "/") return loadSftpDir(state.sftpParent || "/");
}

function renderSftpParentRow() {
  const row = document.createElement("div");
  row.className = "sftp-row";
  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = "../";

  const openBtn = sftpSmallButton("Открыть", "sftp-open");
  openBtn.addEventListener("click", openSftpParent);
  row.addEventListener("dblclick", openSftpParent);

  row.append(name, document.createElement("span"), document.createElement("span"), document.createElement("span"), openBtn);
  return row;
}

function formatMtime(timestamp) {
  if (!timestamp) return "";
  const date = new Date(timestamp * 1000);
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderSftpEntry(entry) {
  const row = document.createElement("div");
  row.className = "sftp-row";

  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = `${entry.type === "dir" ? "[DIR] " : entry.type === "link" ? "[LINK] " : ""}${entry.name}`;
  name.title = entry.path;

  const size = document.createElement("span");
  size.className = "sftp-meta";
  size.textContent = entry.type === "dir" ? "" : formatBytes(entry.size || 0);

  const mtime = document.createElement("span");
  mtime.className = "sftp-meta";
  mtime.textContent = formatMtime(entry.mtime);

  const mode = document.createElement("span");
  mode.className = "sftp-meta";
  mode.textContent = entry.mode || "";

  if (state.sftpDirectorySelection) {
    const openBtn = sftpSmallButton("Открыть", "sftp-open");
    openBtn.addEventListener("click", () => loadSftpDir(entry.path));
    row.addEventListener("dblclick", () => loadSftpDir(entry.path));
    row.append(name, size, mtime, mode, openBtn);
    return row;
  }

  if (entry.type === "dir") {
    const actions = document.createElement("div");
    actions.className = "sftp-editor-actions";

    const openBtn = sftpSmallButton("Открыть", "sftp-open");
    openBtn.addEventListener("click", () => loadSftpDir(entry.path));
    actions.append(openBtn);

    const chmodBtn = sftpSmallButton("Права", "sftp-chmod");
    chmodBtn.addEventListener("click", () => chmodSftpPath(entry));
    actions.append(chmodBtn);

    const deleteBtn = sftpSmallButton("Удалить", "sftp-delete");
    deleteBtn.addEventListener("click", () => deleteSftpPath(entry));
    actions.append(deleteBtn);

    row.addEventListener("dblclick", () => loadSftpDir(entry.path));
    row.append(name, size, mtime, mode, actions);
    return row;
  }

  const actions = document.createElement("div");
  actions.className = "sftp-editor-actions";

  const downloadBtn = sftpSmallButton("Скачать", "download");
  downloadBtn.addEventListener("click", () => downloadSftpPath(entry.path));
  actions.append(downloadBtn);

  const chmodBtn = sftpSmallButton("Права", "sftp-chmod");
  chmodBtn.addEventListener("click", () => chmodSftpPath(entry));
  actions.append(chmodBtn);

  const deleteBtn = sftpSmallButton("Удалить", "sftp-delete");
  deleteBtn.addEventListener("click", () => deleteSftpPath(entry));
  actions.append(deleteBtn);

  if (entry.viewable) {
    const viewBtn = sftpSmallButton("Открыть", "sftp-view");
    viewBtn.addEventListener("click", () => readSftpFile(entry.path));
    actions.prepend(viewBtn);
    row.addEventListener("dblclick", () => readSftpFile(entry.path));
  } else {
    row.addEventListener("dblclick", () => downloadSftpPath(entry.path));
  }

  row.append(name, size, mtime, mode, actions);
  return row;
}

function sftpSmallButton(text, extraClass) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `log-btn ${extraClass}`;
  button.textContent = text;
  return button;
}

async function readSftpFile(path) {
  if (state.sftpBusy) return;
  state.sftpBusy = true;
  clearSftpEditor("Загрузка файла...");

  try {
    const data = await sftpJson("/api/sftp/read", { path });
    state.sftpSelectedPath = data.path;
    els.sftpFileTitle.textContent = data.path;
    els.sftpFileMeta.textContent = `${formatBytes(data.size || 0)} · UTF-8`;
    els.sftpEditor.disabled = false;
    els.sftpEditor.value = data.content || "";
    els.sftpDownloadBtn.classList.remove("hidden");
    els.sftpSaveBtn.classList.remove("hidden");
    els.sftpCloseFileBtn.classList.remove("hidden");
  } catch (err) {
    setError(err.message);
    clearSftpEditor("Не удалось прочитать файл");
  } finally {
    state.sftpBusy = false;
  }
}

async function saveSftpFile() {
  if (state.sftpBusy || !state.sftpSelectedPath) return;
  state.sftpBusy = true;
  els.sftpSaveBtn.disabled = true;
  els.sftpSaveBtn.textContent = "Сохранение...";

  try {
    const data = await sftpJson("/api/sftp/write", {
      path: state.sftpSelectedPath,
      content: els.sftpEditor.value,
    });
    els.sftpFileMeta.textContent = `${formatBytes(data.size || 0)} · сохранено`;
    state.sftpBusy = false;
    await loadSftpDir(state.sftpPath);
  } catch (err) {
    setError(err.message);
  } finally {
    state.sftpBusy = false;
    els.sftpSaveBtn.disabled = false;
    els.sftpSaveBtn.textContent = "Сохранить";
  }
}

function downloadSftpPath(path) {
  const slot = state.sftpSlot || "a";
  if (!state.sftpBusy && hasRunnableTarget(slot)) {
    return downloadSftpFile(collectOneTimeServer({ silent: false, slot }), path);
  }
}

async function downloadSftpFile(target, path) {
  if (state.sftpDownloadController) return;
  const panel = els.sftpDownloadProgress;
  const bar = els.sftpDownloadBar;
  const status = els.sftpDownloadStatus;
  const controller = new AbortController();
  const { signal } = controller;
  const suggestedName = `${target.host}-${path.split("/").pop() || "download"}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  state.sftpDownloadController = controller;
  panel.classList.remove("hidden");
  panel.dataset.status = "active";
  els.sftpDownloadName.textContent = suggestedName;
  els.sftpDownloadName.title = suggestedName;
  els.sftpDownloadCancel.classList.remove("hidden");
  els.sftpDownloadCancel.disabled = false;
  els.sftpDownloadDismiss.classList.add("hidden");
  bar.classList.remove("hidden");
  bar.removeAttribute("value");
  let written = 0;
  let size = null;
  let lastUpdate = 0;

  function showProgress() {
    if (size === null) {
      status.textContent = `Получено ${formatBytes(written)}`;
    } else {
      bar.max = size || 1;
      bar.value = size ? written : 1;
      const percent = size ? Math.floor(written / size * 100) : 100;
      status.textContent = `${formatBytes(written)} из ${formatBytes(size)} · ${percent}%`;
    }
  }

  try {
    let destination;
    if (typeof window.showSaveFilePicker === "function") {
      status.textContent = "Выберите, куда сохранить файл…";
      els.sftpDownloadCancel.disabled = true;
      try {
        destination = await window.showSaveFilePicker({ suggestedName });
      } catch (error) {
        if (error.name !== "SecurityError") throw error;
      } finally {
        els.sftpDownloadCancel.disabled = false;
      }
    }

    status.textContent = "Подключение к SFTP…";
    const res = await fetch("/api/sftp/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ one_time_server: target, path }),
      signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(typeof body.detail === "string" ? body.detail : `Ошибка HTTP ${res.status}`);
    }

    const length = res.headers.get("Content-Length");
    if (length !== null && /^\d+$/.test(length)) size = Number(length);
    const writable = destination ? await destination.createWritable() : null;
    showProgress();
    const stream = res.body.pipeThrough(new TransformStream({
      transform(chunk, output) {
        written += chunk.byteLength;
        if (size !== null && written > size) throw new Error("Файл превышает заявленный размер");
        const now = performance.now();
        if (now - lastUpdate >= 100) {
          showProgress();
          lastUpdate = now;
        }
        output.enqueue(chunk);
      },
      flush() {
        if (size !== null && written !== size) throw new Error("Файл получен не полностью");
        showProgress();
      },
    }), { signal });
    if (writable) {
      await stream.pipeTo(writable, { signal });
    } else {
      const blob = await new Response(stream).blob();
      if (signal.aborted) throw signal.reason;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameFromDisposition(res.headers.get("Content-Disposition")) || suggestedName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    bar.max = 1;
    bar.value = 1;
    status.textContent = `${writable ? "Файл сохранён" : "Файл передан браузеру для сохранения"} · ${formatBytes(written)}`;
  } catch (error) {
    bar.classList.add("hidden");
    if (signal.aborted || error.name === "AbortError") {
      status.textContent = "Скачивание отменено";
    } else {
      panel.dataset.status = "error";
      status.textContent = `Не удалось скачать файл: ${error.message}`;
    }
    controller.abort();
  } finally {
    state.sftpDownloadController = null;
    els.sftpDownloadCancel.classList.add("hidden");
    els.sftpDownloadDismiss.classList.remove("hidden");
  }
}

async function deleteSftpPath(entry) {
  if (state.sftpBusy) return;
  const isDir = entry.type === "dir";
  const message = isDir
    ? `Удалить пустую директорию?\n${entry.path}`
    : `Удалить файл?\n${entry.path}`;
  if (!window.confirm(message)) return;

  state.sftpBusy = true;
  setError("");

  try {
    await sftpJson("/api/sftp/delete", { path: entry.path });
    if (state.sftpSelectedPath === entry.path) {
      clearSftpEditor("Выберите файл для просмотра или скачивания");
    }
    state.sftpBusy = false;
    await loadSftpDir(state.sftpPath);
  } catch (err) {
    setError(err.message);
  } finally {
    state.sftpBusy = false;
  }
}

async function chmodSftpPath(entry) {
  if (state.sftpBusy) return;
  const currentMode = modeToOctal(entry.mode);
  const mode = window.prompt(`Новые права для ${entry.path}`, currentMode || "644");
  if (mode === null) return;
  const normalized = mode.trim();
  if (!/^[0-7]{3,4}$/.test(normalized)) {
    setError("Права нужно указать octal-числом, например 644 или 0755");
    return;
  }

  state.sftpBusy = true;
  setError("");

  try {
    await sftpJson("/api/sftp/chmod", { path: entry.path, mode: normalized });
    state.sftpBusy = false;
    await loadSftpDir(state.sftpPath);
  } catch (err) {
    setError(err.message);
  } finally {
    state.sftpBusy = false;
  }
}

function modeToOctal(modeText) {
  if (!modeText || modeText.length < 10) return "";
  const bits = modeText.slice(1, 10);
  const groups = [bits.slice(0, 3), bits.slice(3, 6), bits.slice(6, 9)];
  const modes = groups.map((group) => {
    let value = 0;
    if (group[0] === "r") value += 4;
    if (group[1] === "w") value += 2;
    if (["x", "s", "t"].includes(group[2])) value += 1;
    return String(value);
  }).join("");
  const special = (/[sS]/.test(groups[0][2]) ? 4 : 0)
    + (/[sS]/.test(groups[1][2]) ? 2 : 0)
    + (/[tT]/.test(groups[2][2]) ? 1 : 0);
  return special ? `${special}${modes}` : modes;
}

function clearSftpEditor(message) {
  state.sftpSelectedPath = "";
  els.sftpFileTitle.textContent = "Файл не выбран";
  els.sftpFileMeta.textContent = message;
  els.sftpEditor.value = "";
  els.sftpEditor.disabled = true;
  els.sftpDownloadBtn.classList.add("hidden");
  els.sftpSaveBtn.classList.add("hidden");
  els.sftpCloseFileBtn.classList.add("hidden");
}

async function sftpJson(url, extraPayload) {
  const res = await sftpFetch(url, extraPayload);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `SFTP request failed: ${res.status}`);
  return body;
}

function sftpFetch(url, extraPayload) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      one_time_server: state.sftpDirectorySelection?.target || collectOneTimeServer({ silent: false, slot: state.sftpSlot || "a" }),
      ...extraPayload,
    }),
  });
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function scrollOutputIntoView(slot = "a") {
  const panel = slot === "b" ? els.outputB.closest(".output-panel") : els.outputPanel;
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function runStreamingCommand(command, paramsSource, button, slot = "a") {
  const out = slotEls(slot);
  const controller = new AbortController();
  setSlotRunning(slot, true);
  setSlotAbortController(slot, controller);
  setError("");
  out.stopBtn.classList.remove("hidden");
  button.disabled = true;
  const isMonitoring = command.category === "logs";
  button.textContent = isMonitoring ? "Мониторинг..." : "Выполняется...";
  out.resultMeta.textContent = `${command.title} запущена`;
  setOutputText("", slot);
  scrollOutputIntoView(slot);

  try {
    const res = await fetch("/api/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        one_time_server: collectOneTimeServer({ silent: false, slot }),
        command_id: command.id,
        params: collectParams(paramsSource),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Stream failed: ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      appendOutputText(decoder.decode(value, { stream: true }), slot);
      out.output.scrollTop = out.output.scrollHeight;
    }

    out.resultMeta.textContent = isMonitoring ? "Мониторинг завершен" : "Выполнение завершено";
  } catch (err) {
    if (err.name === "AbortError") {
      out.resultMeta.textContent = isMonitoring ? "Мониторинг остановлен" : "Выполнение остановлено";
      appendOutputText(isMonitoring ? "\n[monitoring stopped]\n" : "\n[command stopped]\n", slot);
    } else {
      setError(err.message);
      appendOutputText(`\n[error] ${err.message}\n`, slot);
      out.resultMeta.textContent = isMonitoring ? "Ошибка мониторинга" : "Ошибка выполнения";
    }
  } finally {
    setSlotRunning(slot, false);
    setSlotAbortController(slot, null);
    out.stopBtn.classList.add("hidden");
    renderCommands();
  }
}

function hasRunnableTarget(slot = "a") {
  const conn = slotConn(slot);
  const ready = conn.oneTimeActive && Boolean(collectOneTimeServer({ silent: true, slot }));
  if (!ready) {
    showConnectionRequired(slot);
  }
  return ready;
}

function showConnectionRequired(slot = "a") {
  setError(slot === "b"
    ? "Сначала нужно подключиться к Серверу 2"
    : "Сначала нужно подключиться к серверу");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function collectOneTimeServer({ silent, slot = "a" }) {
  const isB = slot === "b";
  const host = (isB ? els.oneTimeHostB : els.oneTimeHost).value.trim();
  const user = (isB ? els.oneTimeUserB : els.oneTimeUser).value.trim();
  const port = Number.parseInt((isB ? els.oneTimePortB : els.oneTimePort).value || "22", 10);
  const passwordEnabled = slotConn(slot).passwordEnabled;
  const password = passwordEnabled ? (isB ? els.oneTimePasswordB : els.oneTimePassword).value : "";

  if (!host || !user) {
    if (!silent) throw new Error("Для подключения нужны user и IP/домен");
    return null;
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    if (!silent) throw new Error("SSH port должен быть от 1 до 65535");
    return null;
  }

  return password ? { host, user, port, password } : { host, user, port };
}

async function activateOneTimeServer(slot = "a") {
  const isB = slot === "b";
  const useBtn = isB ? els.useOneTimeBtnB : els.useOneTimeBtn;
  const passwordInput = isB ? els.oneTimePasswordB : els.oneTimePassword;

  try {
    const target = collectOneTimeServer({ silent: false, slot });
    setSlotConn(slot, { oneTimeActive: false, connectionFailed: false, connecting: true });
    setError("");
    useBtn.disabled = true;
    useBtn.textContent = "Проверка...";
    render();

    const res = await fetch("/api/connect/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Connect failed: ${res.status}`);

    if (!body.ok) {
      setSlotConn(slot, { connectionFailed: true });
      if (body.password_required) {
        setSlotConn(slot, { passwordEnabled: true });
        render();
        passwordInput.focus();
        setError("SSH ключ не подошел или сервер запросил пароль. Введите пароль и нажмите «Подключиться» еще раз.");
      } else {
        setError(body.detail || "SSH подключение не удалось");
      }
      return;
    }

    setSlotConn(slot, { oneTimeActive: true, connectionFailed: false });
    setError("");
  } catch (err) {
    setSlotConn(slot, { connectionFailed: true, oneTimeActive: false });
    setError(err.message);
  } finally {
    setSlotConn(slot, { connecting: false });
    useBtn.disabled = false;
    useBtn.textContent = "Подключиться";
    render();
  }
}

els.clearBtn.addEventListener("click", () => {
  setOutputText("Готово к запуску.");
  els.resultMeta.textContent = "Команда еще не запускалась";
});

els.cancelConnectionBtn.addEventListener("click", () => {
  setSlotConn("a", { oneTimeActive: false, connectionFailed: false, passwordEnabled: false, connecting: false });
  els.oneTimePassword.value = "";
  setError("");
  render();
});

els.disconnectBtn.addEventListener("click", () => {
  setSlotConn("a", { oneTimeActive: false, connectionFailed: false, passwordEnabled: false, connecting: false });
  setSlotRunning("a", false);
  state.sftpPath = "/";
  state.sftpParent = "/";
  els.oneTimePassword.value = "";
  if (state.abortController) {
    state.abortController.abort();
  }
  closeSftpBrowser();
  setError("");
  els.resultMeta.textContent = "Команда еще не запускалась";
  render();
});

els.stopBtn.addEventListener("click", () => {
  if (state.abortController) {
    state.abortController.abort();
  }
});

els.stopBtnB.addEventListener("click", () => {
  if (state.abortControllerB) {
    state.abortControllerB.abort();
  }
});

els.clearBtnB.addEventListener("click", () => {
  setOutputText("Готово к запуску.", "b");
  els.resultMetaB.textContent = "Команда еще не запускалась";
});

els.toggleSecondServerBtn.addEventListener("click", () => {
  state.dualMode = !state.dualMode;
  els.slotB.classList.toggle("hidden", !state.dualMode);
  els.layout.classList.toggle("dual", state.dualMode);
  els.toggleSecondServerBtn.classList.toggle("active", state.dualMode);
  if (!state.dualMode) {
    els.dualSftpModal.classList.add("hidden");
    els.dualSftpMinimizedBanner.classList.add("hidden");
  }
  render();
});

els.oneTimeFormB.addEventListener("submit", async (event) => {
  event.preventDefault();
  await activateOneTimeServer("b");
});

els.cancelConnectionBtnB.addEventListener("click", () => {
  setSlotConn("b", { oneTimeActive: false, connectionFailed: false, passwordEnabled: false, connecting: false });
  els.oneTimePasswordB.value = "";
  setError("");
  render();
});

els.disconnectBtnB.addEventListener("click", () => {
  setSlotConn("b", { oneTimeActive: false, connectionFailed: false, passwordEnabled: false, connecting: false });
  setSlotRunning("b", false);
  els.oneTimePasswordB.value = "";
  if (state.abortControllerB) {
    state.abortControllerB.abort();
  }
  if (state.sftpSlot === "b") closeSftpBrowser();
  setError("");
  els.resultMetaB.textContent = "Команда еще не запускалась";
  render();
});

for (const field of [els.oneTimeUserB, els.oneTimeHostB, els.oneTimePortB]) {
  field.addEventListener("input", () => {
    setSlotConn("b", { oneTimeActive: false, connectionFailed: false, passwordEnabled: false });
    els.oneTimePasswordB.value = "";
    render();
  });
}

els.oneTimePasswordB.addEventListener("input", () => {
  if (state.connB.connectionFailed) render();
});

els.dualSftpBtn.addEventListener("click", () => {
  openDualSftp();
});

els.dualSftpCloseBtn.addEventListener("click", () => {
  els.dualSftpModal.classList.add("hidden");
  els.dualSftpMinimizedBanner.classList.add("hidden");
});

els.dualSftpMinimizeBtn.addEventListener("click", () => {
  els.dualSftpModal.classList.add("hidden");
  updateDualSftpBanner();
  els.dualSftpMinimizedBanner.classList.remove("hidden");
});

els.dualSftpMinimizedBanner.addEventListener("click", () => openDualSftp());
els.dualEditorCloseBtn.addEventListener("click", () => closeDualEditor());
els.dualEditorSaveBtn.addEventListener("click", () => saveDualFile());
els.dualEditorDownloadBtn.addEventListener("click", () => {
  const editor = state.dualSftp.editor;
  if (editor) downloadDualFile(editor.side, editor.path);
});
els.dualEditor.addEventListener("input", () => syncDualControls());

els.sftpCloseBtn.addEventListener("click", closeSftpBrowser);
els.sftpCancelDirectoryBtn.addEventListener("click", closeSftpBrowser);
els.sftpConfirmDirectoryBtn.addEventListener("click", confirmSftpDirectory);

els.sftpMinimizeBtn.addEventListener("click", minimizeSftp);
els.sftpMinimizedBanner.addEventListener("click", restoreSftp);

(() => {
  const handle = els.sftpResizeHandle;
  if (!handle) return;
  let active = false;

  handle.addEventListener("mousedown", (event) => {
    event.preventDefault();
    active = true;
    document.body.classList.add("sftp-resizing");
  });

  window.addEventListener("mousemove", (event) => {
    if (!active) return;
    const body = handle.parentElement.getBoundingClientRect();
    const width = event.clientX - body.left;
    const clamped = Math.min(Math.max(width, 260), body.width - 260);
    handle.parentElement.style.gridTemplateColumns = `${clamped}px 6px minmax(0, 1fr)`;
  });

  window.addEventListener("mouseup", () => {
    if (!active) return;
    active = false;
    document.body.classList.remove("sftp-resizing");
  });
})();

els.sftpUpBtn.addEventListener("click", openSftpParent);

els.sftpGoBtn.addEventListener("click", () => {
  loadSftpDir(els.sftpPathInput.value.trim() || "/");
});

els.sftpPathInput.addEventListener("input", () => {
  if (!state.sftpDirectorySelection) return;
  state.sftpDirectoryReady = false;
  els.sftpConfirmDirectoryBtn.disabled = true;
  els.sftpSelectionStatus.textContent = "Откройте указанный корень сайта перед подтверждением.";
});

// ---------- Двойной SFTP ----------

function dualConnTarget(side) {
  return collectOneTimeServer({ silent: true, slot: side });
}

async function openDualSftp() {
  const a = dualConnTarget("a");
  const b = dualConnTarget("b");
  if (!state.oneTimeActive || !state.connB.oneTimeActive || !a || !b) {
    setError("Для общего SFTP нужно подключение к обоим серверам");
    return;
  }

  const targetKey = JSON.stringify([a.user, a.host, a.port, b.user, b.host, b.port]);
  if (state.dualSftp.targetKey && state.dualSftp.targetKey !== targetKey) {
    if (state.dualSftp.busy || state.dualSftp.fileBusy) {
      setError("Дождитесь завершения операции с предыдущими серверами");
      return;
    }
    if (!closeDualEditor()) return;
    for (const side of ["a", "b"]) {
      Object.assign(state.dualSftp[side], { path: "/", parent: "/", entries: [] });
    }
  }
  const resume = state.dualSftp.targetKey === targetKey;
  state.dualSftp.targetKey = targetKey;
  setError("");
  els.dualSideAName.textContent = `${a.user}@${a.host}`;
  els.dualSideBName.textContent = `${b.user}@${b.host}`;
  els.dualSftpMeta.textContent = `${a.user}@${a.host}:${a.port} ⇄ ${b.user}@${b.host}:${b.port}`;
  els.dualSftpModal.classList.remove("hidden");
  els.dualSftpMinimizedBanner.classList.add("hidden");
  if (resume) return;
  els.dualSftpLog.classList.add("hidden");
  els.dualSftpLog.textContent = "";
  els.dualTransferStatus.textContent = "";
  els.dualTransferStatus.classList.add("hidden");

  await Promise.all([
    loadDualDir("a", state.dualSftp.a.path || "/"),
    loadDualDir("b", state.dualSftp.b.path || "/"),
  ]);
}

async function dualJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Request failed: ${res.status}`);
  return body;
}

async function loadDualDir(side, path) {
  const bucket = state.dualSftp[side];
  const target = dualConnTarget(side);
  if (!target) return;

  const list = document.querySelector(`[data-dual-list="${side}"]`);
  list.replaceChildren(dualLoadingRow("Загрузка..."));

  try {
    const data = await dualJson("/api/sftp/list", {
      one_time_server: target,
      path,
    });
    bucket.path = data.path;
    bucket.parent = data.parent;
    bucket.entries = data.entries || [];
    document.querySelector(`[data-dual-path="${side}"]`).value = data.path;
    renderDualEntries(side);
    syncDualControls();
    updateDualSftpBanner();
  } catch (err) {
    showDualTransferStatus(`${side === "a" ? "Сервер 1" : "Сервер 2"}: ${err.message}`, "error");
    list.replaceChildren(dualLoadingRow("Не удалось открыть директорию"));
  }
}

function dualLoadingRow(message) {
  const row = document.createElement("div");
  row.className = "sftp-row";
  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = message;
  row.append(name);
  return row;
}

function renderDualEntries(side) {
  const bucket = state.dualSftp[side];
  const list = document.querySelector(`[data-dual-list="${side}"]`);
  const rows = [];

  if (bucket.path !== "/") {
    rows.push(dualParentRow(side));
  }
  for (const entry of bucket.entries) {
    rows.push(dualEntryRow(side, entry));
  }

  if (!rows.length) {
    list.replaceChildren(dualLoadingRow("Директория пустая"));
    return;
  }
  list.replaceChildren(...rows);
}

function dualParentRow(side) {
  const bucket = state.dualSftp[side];
  const row = document.createElement("div");
  row.className = "sftp-row";
  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = "../";

  const openBtn = sftpSmallButton("Открыть", "sftp-open");
  openBtn.addEventListener("click", () => loadDualDir(side, bucket.parent || "/"));
  row.addEventListener("dblclick", () => loadDualDir(side, bucket.parent || "/"));

  row.append(name, openBtn);
  return row;
}

function dualEntryRow(side, entry) {
  const row = document.createElement("div");
  row.className = "sftp-row dual-selectable";

  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = `${entry.type === "dir" ? "[DIR] " : entry.type === "link" ? "[LINK] " : ""}${entry.name}`;
  name.title = entry.path;

  const size = document.createElement("span");
  size.className = "sftp-meta";
  size.textContent = entry.type === "dir" ? "" : formatBytes(entry.size || 0);

  const mtime = document.createElement("span");
  mtime.className = "sftp-meta";
  mtime.textContent = formatMtime(entry.mtime);

  const actions = document.createElement("div");
  actions.className = "sftp-editor-actions";

  if (entry.type === "dir") {
    const openBtn = sftpSmallButton("Открыть", "sftp-open");
    openBtn.addEventListener("click", () => loadDualDir(side, entry.path));
    actions.append(openBtn);
    row.addEventListener("dblclick", (event) => {
      if (!event.target.closest("button, input") && !dualBusy()) loadDualDir(side, entry.path);
    });
  } else {
    if (entry.viewable) {
      const viewBtn = sftpSmallButton("Открыть", "sftp-view");
      viewBtn.addEventListener("click", () => readDualFile(side, entry.path));
      actions.append(viewBtn);
    }
    const downloadBtn = sftpSmallButton("Скачать", "download");
    downloadBtn.addEventListener("click", () => downloadDualFile(side, entry.path));
    actions.append(downloadBtn);
    const sendBtn = sftpSmallButton("Отправить", "sftp-send");
    sendBtn.addEventListener("click", () => sendDualFiles(side, [entry.path]));
    actions.append(sendBtn);
    row.addEventListener("dblclick", (event) => {
      if (event.target.closest("button, input")) return;
      if (entry.viewable) readDualFile(side, entry.path);
      else downloadDualFile(side, entry.path);
    });
  }

  const chmodBtn = sftpSmallButton("Права", "sftp-chmod");
  chmodBtn.addEventListener("click", () => chmodDualPath(side, entry));
  const deleteBtn = sftpSmallButton("Удалить", "sftp-delete");
  deleteBtn.addEventListener("click", () => deleteDualPath(side, entry));
  actions.append(chmodBtn, deleteBtn);

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "dual-select-box";
  checkbox.dataset.path = entry.path;
  checkbox.addEventListener("click", (event) => event.stopPropagation());
  actions.prepend(checkbox);

  row.addEventListener("click", (event) => {
    if (event.target.closest("button, input") || dualBusy()) return;
    checkbox.checked = !checkbox.checked;
  });

  row.append(name, size, mtime, actions);
  return row;
}

function collectDualSelected(side) {
  const list = document.querySelector(`[data-dual-list="${side}"]`);
  return [...list.querySelectorAll(".dual-select-box:checked")].map((box) => box.dataset.path);
}

async function sendDualFiles(side, paths) {
  if (dualBusy()) return;
  const source = dualConnTarget(side);
  const destSide = side === "a" ? "b" : "a";
  const dest = dualConnTarget(destSide);
  if (!source || !dest || !slotConn(side).oneTimeActive || !slotConn(destSide).oneTimeActive) {
    showDualTransferStatus("Нужно подключение к обоим серверам", "error");
    return;
  }
  if (!paths.length) {
    showDualTransferStatus("Отметьте файлы галочками или нажмите «Отправить» на конкретном файле", "error");
    return;
  }

  const destPath = state.dualSftp[destSide].path || "/";
  setDualTransferBusy(true);
  const sendBtn = side === "a" ? els.dualSendABtn : els.dualSendBBtn;
  sendBtn.textContent = "Передача...";
  els.dualSftpLog.classList.remove("hidden");
  els.dualSftpLog.textContent = "";
  setError("");
  showDualTransferStatus("Передача через локальный ПК...", "running");

  try {
    const res = await fetch("/api/sftp/transfer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        dest,
        paths,
        dest_dir: destPath,
        overwrite: els.dualOverwrite.checked,
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Transfer failed: ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    let completed = false;
    const handleEvent = (line) => {
      if (!line.trim()) return;
      const event = JSON.parse(line);
      if (event.type === "log") {
        els.dualSftpLog.textContent += event.message;
      } else if (event.type === "error") {
        els.dualSftpLog.textContent += `\n[error] ${event.message}\n`;
      } else if (event.type === "result") {
        if (!event.ok) throw new Error(event.message);
        completed = true;
      }
      els.dualSftpLog.scrollTop = els.dualSftpLog.scrollHeight;
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        handleEvent(line);
      }
    }
    pending += decoder.decode();
    if (pending.trim()) handleEvent(pending);
    if (!completed) throw new Error("Соединение прервано до подтверждения завершения передачи");
    showDualTransferStatus("Передача завершена", "success");
    await loadDualDir(destSide, destPath);
  } catch (err) {
    showDualTransferStatus(err.message, "error");
    els.dualSftpLog.textContent += `\n[error] ${err.message}\n`;
    els.dualSftpLog.scrollTop = els.dualSftpLog.scrollHeight;
  } finally {
    setDualTransferBusy(false);
    sendBtn.textContent = side === "a" ? "Отправить на Сервер 2 →" : "← Отправить на Сервер 1";
  }
}

function showDualTransferStatus(message, status) {
  els.dualTransferStatus.textContent = message;
  els.dualTransferStatus.dataset.status = status;
  els.dualTransferStatus.classList.remove("hidden");
  updateDualSftpBanner();
}

function setDualTransferBusy(busy) {
  state.dualSftp.busy = busy;
  syncDualControls();
}

function dualBusy() {
  return state.dualSftp.busy || state.dualSftp.fileBusy;
}

function syncDualControls() {
  const busy = dualBusy();
  for (const control of els.dualSftpModal.querySelectorAll(".dual-sftp-body button, .dual-sftp-body input, #dualOverwrite")) {
    control.disabled = busy;
  }
  els.dualEditorSaveBtn.disabled = busy || !state.dualSftp.editor || !dualEditorDirty();
  els.dualEditorDownloadBtn.disabled = busy;
  els.dualEditorCloseBtn.disabled = busy;
  els.dualEditor.disabled = busy;
}

function updateDualSftpBanner() {
  const editor = state.dualSftp.editor;
  els.dualSftpMinimizedInfo.textContent = state.dualSftp.busy
    ? "Передача файлов..."
    : editor ? `${editor.side === "a" ? "Сервер 1" : "Сервер 2"}: ${editor.path}`
      : `${state.dualSftp.a.path} ⇄ ${state.dualSftp.b.path}`;
}

function dualEditorDirty() {
  return state.dualSftp.editor && els.dualEditor.value !== state.dualSftp.editor.original;
}

function closeDualEditor(force = false) {
  if (!force && dualEditorDirty() && !window.confirm("Закрыть файл без сохранения изменений?")) return false;
  state.dualSftp.editor = null;
  els.dualEditor.value = "";
  els.dualEditorPanel.classList.add("hidden");
  updateDualSftpBanner();
  return true;
}

function dualTarget(side) {
  const target = dualConnTarget(side);
  if (!target || !slotConn(side).oneTimeActive) throw new Error("Подключение к серверу сброшено");
  return target;
}

async function dualFileJson(side, url, payload) {
  return dualJson(url, { one_time_server: dualTarget(side), ...payload });
}

async function runDualFileOperation(operation) {
  if (dualBusy()) return;
  state.dualSftp.fileBusy = true;
  syncDualControls();
  try {
    await operation();
  } catch (err) {
    showDualTransferStatus(err.message, "error");
  } finally {
    state.dualSftp.fileBusy = false;
    syncDualControls();
  }
}

async function readDualFile(side, path) {
  if (dualBusy() || !closeDualEditor()) return;
  await runDualFileOperation(async () => {
    const target = dualTarget(side);
    const data = await dualFileJson(side, "/api/sftp/read", { path });
    state.dualSftp.editor = { side, path: data.path, targetKey: JSON.stringify([target.user, target.host, target.port]), original: data.content || "" };
    els.dualEditorTitle.textContent = `${side === "a" ? "Сервер 1" : "Сервер 2"} · ${data.path}`;
    els.dualEditorMeta.textContent = `${target.user}@${target.host} · ${formatBytes(data.size)} · UTF-8`;
    els.dualEditor.value = data.content || "";
    els.dualEditorPanel.classList.remove("hidden");
    updateDualSftpBanner();
  });
}

async function saveDualFile() {
  const editor = state.dualSftp.editor;
  if (!editor) return;
  await runDualFileOperation(async () => {
    const target = dualTarget(editor.side);
    if (JSON.stringify([target.user, target.host, target.port]) !== editor.targetKey) throw new Error("Сервер изменился. Откройте файл заново");
    const content = els.dualEditor.value;
    const data = await dualFileJson(editor.side, "/api/sftp/write", { path: editor.path, content });
    editor.original = content;
    els.dualEditorMeta.textContent = `${target.user}@${target.host} · ${formatBytes(data.size)} · сохранено`;
    await loadDualDir(editor.side, state.dualSftp[editor.side].path);
  });
}

async function downloadDualFile(side, path) {
  if (!dualBusy() && hasRunnableTarget(side)) await downloadSftpFile(dualTarget(side), path);
}

async function deleteDualPath(side, entry) {
  if (dualBusy() || !window.confirm(`Удалить ${entry.type === "dir" ? "пустой каталог" : "файл"} на ${side === "a" ? "Сервере 1" : "Сервере 2"}?\n${entry.path}`)) return;
  await runDualFileOperation(async () => {
    await dualFileJson(side, "/api/sftp/delete", { path: entry.path });
    const editor = state.dualSftp.editor;
    if (editor?.side === side && editor.path === entry.path) closeDualEditor(true);
    await loadDualDir(side, state.dualSftp[side].path);
    showDualTransferStatus("Удалено: " + entry.path, "success");
  });
}

async function chmodDualPath(side, entry) {
  if (dualBusy()) return;
  const mode = window.prompt(`Права для ${entry.path}`, modeToOctal(entry.mode) || "644");
  if (mode === null) return;
  if (!/^[0-7]{3,4}$/.test(mode.trim())) {
    showDualTransferStatus("Укажите права, например 644 или 0755", "error");
    return;
  }
  await runDualFileOperation(async () => {
    await dualFileJson(side, "/api/sftp/chmod", { path: entry.path, mode: mode.trim() });
    await loadDualDir(side, state.dualSftp[side].path);
  });
}

els.dualSendABtn.addEventListener("click", () => {
  const selected = collectDualSelected("a");
  if (selected.length) {
    sendDualFiles("a", selected);
  } else {
    showDualTransferStatus("Отметьте файлы на Сервере 1 галочками", "error");
  }
});

els.dualSendBBtn.addEventListener("click", () => {
  const selected = collectDualSelected("b");
  if (selected.length) {
    sendDualFiles("b", selected);
  } else {
    showDualTransferStatus("Отметьте файлы на Сервере 2 галочками", "error");
  }
});

for (const side of ["a", "b"]) {
  document.querySelector(`[data-dual-up="${side}"]`).addEventListener("click", () => {
    loadDualDir(side, state.dualSftp[side].parent || "/");
  });
  document.querySelector(`[data-dual-go="${side}"]`).addEventListener("click", () => {
    loadDualDir(side, document.querySelector(`[data-dual-path="${side}"]`).value.trim() || "/");
  });
  document.querySelector(`[data-dual-path="${side}"]`).addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      loadDualDir(side, document.querySelector(`[data-dual-path="${side}"]`).value.trim() || "/");
    }
  });
}

els.sftpPathInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    loadSftpDir(els.sftpPathInput.value.trim() || "/");
  }
});

els.sftpDownloadBtn.addEventListener("click", () => {
  if (state.sftpSelectedPath) {
    downloadSftpPath(state.sftpSelectedPath);
  }
});

els.sftpDownloadCancel.addEventListener("click", () => {
  state.sftpDownloadController?.abort();
});

els.sftpDownloadDismiss.addEventListener("click", () => {
  els.sftpDownloadProgress.classList.add("hidden");
});

els.sftpSaveBtn.addEventListener("click", () => {
  saveSftpFile();
});

els.sftpCloseFileBtn.addEventListener("click", () => {
  clearSftpEditor("Выберите файл для просмотра или скачивания");
});

els.oneTimeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await activateOneTimeServer();
});

for (const field of [els.oneTimeUser, els.oneTimeHost, els.oneTimePort]) {
  field.addEventListener("input", () => {
    setSlotConn("a", { oneTimeActive: false, connectionFailed: false, passwordEnabled: false });
    els.oneTimePassword.value = "";
    render();
  });
}

els.oneTimePassword.addEventListener("input", () => {
  if (state.connectionFailed) render();
});

loadState().catch((err) => setError(err.message));
