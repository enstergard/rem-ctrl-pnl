const state = {
  commands: [],
  oneTimeActive: false,
  connectionFailed: false,
  passwordEnabled: false,
  connecting: false,
  running: false,
  abortController: null,
  openDetails: new Set(),
  sftpPath: "/",
  sftpParent: "/",
  sftpSelectedPath: "",
  sftpBusy: false,
};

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
  sftpMeta: document.querySelector("#sftpMeta"),
  sftpCloseBtn: document.querySelector("#sftpCloseBtn"),
  sftpUpBtn: document.querySelector("#sftpUpBtn"),
  sftpPathInput: document.querySelector("#sftpPathInput"),
  sftpGoBtn: document.querySelector("#sftpGoBtn"),
  sftpList: document.querySelector("#sftpList"),
  sftpFileTitle: document.querySelector("#sftpFileTitle"),
  sftpFileMeta: document.querySelector("#sftpFileMeta"),
  sftpDownloadBtn: document.querySelector("#sftpDownloadBtn"),
  sftpSaveBtn: document.querySelector("#sftpSaveBtn"),
  sftpCloseFileBtn: document.querySelector("#sftpCloseFileBtn"),
  sftpEditor: document.querySelector("#sftpEditor"),
  connectionPanel: document.querySelector(".connection-panel"),
  oneTimeForm: document.querySelector("#oneTimeForm"),
  useOneTimeBtn: document.querySelector("#useOneTimeBtn"),
  oneTimeUser: document.querySelector("#oneTimeUser"),
  oneTimeHost: document.querySelector("#oneTimeHost"),
  oneTimePort: document.querySelector("#oneTimePort"),
  oneTimePassword: document.querySelector("#oneTimePassword"),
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

function setOutputText(text) {
  els.output.innerHTML = ansiToHtml(text || "");
}

function appendOutputText(text) {
  els.output.insertAdjacentHTML("beforeend", ansiToHtml(text || ""));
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
  els.oneTimeForm.classList.toggle("active", state.oneTimeActive);
  els.connectionPanel.classList.toggle("connected", state.oneTimeActive);
  els.connectionPanel.classList.toggle("failed", state.connectionFailed);
  els.oneTimePassword.disabled = !state.passwordEnabled;

  if (state.connectionFailed) {
    els.activeServer.textContent = state.passwordEnabled ? "Нужен пароль SSH" : "Подключение не удалось";
    els.cancelConnectionBtn.classList.remove("hidden");
    els.disconnectBtn.classList.add("hidden");
    return;
  }

  if (!state.oneTimeActive) {
    els.activeServer.textContent = state.connecting ? "Проверка подключения..." : "Введите сервер";
    els.cancelConnectionBtn.classList.add("hidden");
    els.disconnectBtn.classList.add("hidden");
    return;
  }

  const target = collectOneTimeServer({ silent: true });
  els.activeServer.textContent = target ? `Подключено: ${target.user}@${target.host}:${target.port}` : "Введите сервер";
  els.cancelConnectionBtn.classList.add("hidden");
  els.disconnectBtn.classList.toggle("hidden", !target);
}

function renderCommands() {
  els.commands.replaceChildren();

  const grouped = groupCommands(state.commands);
  for (const [categoryId, categoryTitle] of categoryOrder) {
    const commands = grouped.get(categoryId) || [];
    if (!commands.length) continue;

    const details = createDetails(`category:${categoryId}`, categoryTitle, "command-group");

    if (categoryId === "restarts") {
      details.append(renderServiceActions(commands));
    } else if (categoryId === "logs") {
      details.append(renderLogActions(commands));
    } else if (categoryId === "system") {
      details.append(renderSystemActions(commands));
    } else if (categoryId === "install") {
      details.append(renderInstallActions(commands));
    } else {
      const grid = document.createElement("div");
      grid.className = "command-grid";
      for (const command of commands) {
        grid.append(renderCommandCard(command));
      }
      details.append(grid);
    }

    els.commands.append(details);
  }

  const transferDetails = createDetails("category:transfer", "Перенос сайтов", "command-group");
  transferDetails.append(renderTransferActions());
  els.commands.append(transferDetails);
}

function createDetails(key, title, className) {
  const details = document.createElement("details");
  details.className = className;
  details.open = state.openDetails.has(key);

  const summary = document.createElement("summary");
  summary.textContent = title;
  details.append(summary);

  details.addEventListener("toggle", () => {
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

function renderSystemActions(commands) {
  const wrap = document.createElement("div");
  wrap.className = "system-actions";

  for (const command of commands) {
    wrap.append(renderSystemActionRow({
      title: command.title,
      description: command.description || "",
      buttonText: command.action === "htop" ? "Запустить" : "Запросить",
      buttonClass: `system-btn system-${command.action || "run"}`,
      disabled: state.running,
      onClick: (button) => {
        if (command.action === "htop") {
          openHtopTerminal();
        } else {
          runCommand(command, {}, button);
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
    onClick: () => openSshTerminal(),
  }));

  wrap.append(renderSystemActionRow({
    title: "Запуск SFTP",
    description: "Открывает файловый браузер сервера: просмотр, редактирование и скачивание файлов.",
    buttonText: "Открыть",
    buttonClass: "system-btn system-sftp",
    disabled: false,
    onClick: () => openSftpBrowser(),
  }));

  return wrap;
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

function openSshTerminal() {
  if (!hasRunnableTarget()) return;

  const target = collectOneTimeServer({ silent: true });
  openTerminalSession("shell", "SSH терминал");
}

function openHtopTerminal() {
  openTerminalSession("htop", "htop");
}

async function openSftpBrowser() {
  if (!hasRunnableTarget()) return;

  const target = collectOneTimeServer({ silent: true });
  setError("");
  state.sftpPath = "/";
  state.sftpParent = "/";
  clearSftpEditor("Выберите файл для просмотра или скачивания");
  els.sftpMeta.textContent = `${target.user}@${target.host}:${target.port}`;
  els.sftpPathInput.value = state.sftpPath;
  els.sftpModal.classList.remove("hidden");
  await loadSftpDir(state.sftpPath);
}

function openTerminalSession(command, title) {
  if (!hasRunnableTarget()) return;

  const target = collectOneTimeServer({ silent: true });
  if (!window.Terminal || !window.FitAddon) {
    setError("xterm.js не загрузился. Проверьте доступ к CDN или обновите страницу.");
    return;
  }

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
    term.write(event.data);
  });
  socket.addEventListener("close", () => {
    term.write("\r\n[ssh session closed]\r\n");
  });
  socket.addEventListener("error", () => {
    term.write("\r\n[websocket error]\r\n");
  });

  term.onData((data) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "input", data }));
    }
  });

  const resizeHandler = () => {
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

  els.terminalCloseBtn.onclick = () => {
    socket.close();
    window.removeEventListener("resize", resizeHandler);
    term.dispose();
    els.terminalModal.classList.add("hidden");
  };
}

function renderServiceActions(commands) {
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";

  const byAction = new Map(commands.map((command) => [command.action || command.id, command]));
  for (const service of serviceChoices(commands)) {
    const details = createDetails(`service:${service}`, serviceLabel(service), "sub-command-group");
    const grid = document.createElement("div");
    grid.className = "action-grid";

    for (const action of actionOrder) {
      const command = byAction.get(action);
      if (!command) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `action-btn action-${action}`;
      button.textContent = actionLabels[action] || command.title;
      button.disabled = state.running;
      button.addEventListener("click", () => runCommand(command, { service }, button));
      grid.append(button);
    }

    details.append(grid);
    wrap.append(details);
  }

  return wrap;
}

function renderInstallActions(commands) {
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
    const details = createDetails(`install:${service}`, installServiceLabel(service), "sub-command-group");
    const grid = document.createElement("div");
    grid.className = "install-action-grid";

    for (const command of serviceCommands) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `install-btn install-${command.service || "generic"}-${command.action || "run"}`;
      button.textContent = command.title;
      button.disabled = state.running;
      button.addEventListener("click", () => runCommand(command, {}, button));
      grid.append(button);
    }

    details.append(grid);
    wrap.append(details);
  }

  return wrap;
}

function installServiceOrder(byService) {
  const preferred = ["docker", "bitrix-env", "git"];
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
  return service;
}

function renderTransferActions() {
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";

  const details = createDetails("transfer:modx", "ModX", "sub-command-group");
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
  button.disabled = state.running;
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

function renderLogActions(commands) {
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
    const details = createDetails(`logs:${service}`, serviceLabel(service), "sub-command-group");
    const grid = document.createElement("div");
    grid.className = "log-action-grid";

    serviceCommands
      .sort(compareLogCommands)
      .forEach((command) => {
        if (Object.keys(command.params || {}).length) {
          grid.append(renderLogParamCommand(command));
          return;
        }

        const button = document.createElement("button");
        button.type = "button";
        button.className = `log-btn log-${command.log_type || "default"}${command.stream ? " stream" : ""}`;
        button.textContent = logButtonLabel(command);
        button.disabled = state.running;
        button.addEventListener("click", () => runCommand(command, {}, button));
        grid.append(button);

        if (command.downloadable && !command.stream) {
          const downloadBtn = document.createElement("button");
          downloadBtn.type = "button";
          downloadBtn.className = `log-btn download log-${command.log_type || "default"}`;
          downloadBtn.textContent = `Скачать ${logTypeLabels[command.log_type] || command.log_type || "log"}`;
          downloadBtn.disabled = state.running;
          downloadBtn.addEventListener("click", () => downloadCommand(command, downloadBtn));
          grid.append(downloadBtn);
        }
      });

    details.append(grid);
    wrap.append(details);
  }

  return wrap;
}

function renderLogParamCommand(command) {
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
  button.disabled = state.running;
  button.addEventListener("click", () => runCommand(command, params, button));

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

function renderCommandCard(command) {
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
  runBtn.disabled = state.running;
  runBtn.addEventListener("click", () => runCommand(command, params, runBtn));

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

async function runCommand(command, paramsSource, button) {
  if (state.running) return;
  if (!hasRunnableTarget()) return;

  if (command.stream) {
    await runStreamingCommand(command, paramsSource, button);
    return;
  }

  state.running = true;
  setError("");
  button.disabled = true;
  button.textContent = "Выполняется...";
  els.resultMeta.textContent = `${command.title} запущена`;
  setOutputText("");
  scrollOutputIntoView();

  try {
    const res = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        one_time_server: collectOneTimeServer({ silent: false }),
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
    setOutputText(chunks.join("\n"));
    els.output.scrollTop = els.output.scrollHeight;
    els.resultMeta.textContent = `exit ${body.exited} · ${body.duration}s · ${body.ok ? "ok" : "failed"}`;
  } catch (err) {
    setError(err.message);
    setOutputText(err.stack || err.message);
    els.output.scrollTop = els.output.scrollHeight;
    scrollOutputIntoView();
    els.resultMeta.textContent = "Ошибка выполнения";
  } finally {
    state.running = false;
    renderCommands();
  }
}

async function downloadCommand(command, button) {
  if (state.running) return;
  if (!hasRunnableTarget()) return;

  state.running = true;
  setError("");
  button.disabled = true;
  button.textContent = "Скачивание...";
  els.resultMeta.textContent = `${command.title}: скачивание`;

  try {
    const res = await fetch("/api/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        one_time_server: collectOneTimeServer({ silent: false }),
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

    els.resultMeta.textContent = `${command.title}: файл скачан`;
  } catch (err) {
    setError(err.message);
    els.resultMeta.textContent = "Ошибка скачивания";
  } finally {
    state.running = false;
    renderCommands();
  }
}

async function runModxTransfer(form, button) {
  if (state.running) return;

  state.running = true;
  state.abortController = new AbortController();
  setError("");
  button.disabled = true;
  button.textContent = "Перенос...";
  els.stopBtn.classList.remove("hidden");
  els.resultMeta.textContent = "Перенос ModX запущен";
  setOutputText("");
  scrollOutputIntoView();

  try {
    const res = await fetch("/api/transfer/modx", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(collectModxTransferPayload(form)),
      signal: state.abortController.signal,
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
      appendOutputText(decoder.decode(value, { stream: true }));
      els.output.scrollTop = els.output.scrollHeight;
    }

    els.resultMeta.textContent = "Перенос ModX завершен";
  } catch (err) {
    if (err.name === "AbortError") {
      appendOutputText("\n[transfer stopped]\n");
      els.resultMeta.textContent = "Перенос остановлен";
    } else {
      setError(err.message);
      appendOutputText(`\n[error] ${err.message}\n`);
      els.resultMeta.textContent = "Ошибка переноса";
    }
  } finally {
    state.running = false;
    state.abortController = null;
    els.stopBtn.classList.add("hidden");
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

async function loadSftpDir(path) {
  if (state.sftpBusy) return;
  state.sftpBusy = true;
  renderSftpLoading("Загрузка...");

  try {
    const data = await sftpJson("/api/sftp/list", { path });
    state.sftpPath = data.path;
    state.sftpParent = data.parent;
    els.sftpPathInput.value = data.path;
    renderSftpEntries(data.entries || []);
  } catch (err) {
    setError(err.message);
    renderSftpLoading("Не удалось открыть директорию");
  } finally {
    state.sftpBusy = false;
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
    rows.push(renderSftpEntry(entry));
  }

  if (!rows.length) {
    renderSftpLoading("Директория пустая");
    return;
  }

  els.sftpList.replaceChildren(...rows);
}

function renderSftpParentRow() {
  const row = document.createElement("div");
  row.className = "sftp-row";
  const name = document.createElement("span");
  name.className = "sftp-name";
  name.textContent = "../";

  const openBtn = sftpSmallButton("Открыть", "sftp-open");
  openBtn.addEventListener("click", () => loadSftpDir(state.sftpParent || "/"));
  row.addEventListener("dblclick", () => loadSftpDir(state.sftpParent || "/"));

  row.append(name, document.createElement("span"), document.createElement("span"), openBtn);
  return row;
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

  const mode = document.createElement("span");
  mode.className = "sftp-meta";
  mode.textContent = entry.mode || "";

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
    row.append(name, size, mode, actions);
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

  row.append(name, size, mode, actions);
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

async function downloadSftpPath(path) {
  if (state.sftpBusy) return;
  state.sftpBusy = true;
  setError("");

  try {
    const res = await sftpFetch("/api/sftp/download", { path });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Download failed: ${res.status}`);
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filenameFromDisposition(res.headers.get("Content-Disposition")) || path.split("/").pop() || "download";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    setError(err.message);
  } finally {
    state.sftpBusy = false;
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
  return groups.map((group) => {
    let value = 0;
    if (group[0] === "r") value += 4;
    if (group[1] === "w") value += 2;
    if (group[2] && group[2] !== "-") value += 1;
    return String(value);
  }).join("");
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
      one_time_server: collectOneTimeServer({ silent: false }),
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

function scrollOutputIntoView() {
  els.outputPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function runStreamingCommand(command, paramsSource, button) {
  state.running = true;
  state.abortController = new AbortController();
  setError("");
  els.stopBtn.classList.remove("hidden");
  button.disabled = true;
  const isMonitoring = command.category === "logs";
  button.textContent = isMonitoring ? "Мониторинг..." : "Выполняется...";
  els.resultMeta.textContent = `${command.title} запущена`;
  setOutputText("");
  scrollOutputIntoView();

  try {
    const res = await fetch("/api/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        one_time_server: collectOneTimeServer({ silent: false }),
        command_id: command.id,
        params: collectParams(paramsSource),
      }),
      signal: state.abortController.signal,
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
      appendOutputText(decoder.decode(value, { stream: true }));
      els.output.scrollTop = els.output.scrollHeight;
    }

    els.resultMeta.textContent = isMonitoring ? "Мониторинг завершен" : "Выполнение завершено";
  } catch (err) {
    if (err.name === "AbortError") {
      els.resultMeta.textContent = isMonitoring ? "Мониторинг остановлен" : "Выполнение остановлено";
      appendOutputText(isMonitoring ? "\n[monitoring stopped]\n" : "\n[command stopped]\n");
    } else {
      setError(err.message);
      appendOutputText(`\n[error] ${err.message}\n`);
      els.resultMeta.textContent = isMonitoring ? "Ошибка мониторинга" : "Ошибка выполнения";
    }
  } finally {
    state.running = false;
    state.abortController = null;
    els.stopBtn.classList.add("hidden");
    renderCommands();
  }
}

function hasRunnableTarget() {
  const ready = state.oneTimeActive && Boolean(collectOneTimeServer({ silent: true }));
  if (!ready) {
    showConnectionRequired();
  }
  return ready;
}

function showConnectionRequired() {
  setError("Сначала нужно подключиться к серверу");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function collectOneTimeServer({ silent }) {
  const host = els.oneTimeHost.value.trim();
  const user = els.oneTimeUser.value.trim();
  const port = Number.parseInt(els.oneTimePort.value || "22", 10);
  const password = state.passwordEnabled ? els.oneTimePassword.value : "";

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

async function activateOneTimeServer() {
  try {
    const target = collectOneTimeServer({ silent: false });
    state.oneTimeActive = false;
    state.connectionFailed = false;
    state.connecting = true;
    setError("");
    els.useOneTimeBtn.disabled = true;
    els.useOneTimeBtn.textContent = "Проверка...";
    render();

    const res = await fetch("/api/connect/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Connect failed: ${res.status}`);

    if (!body.ok) {
      state.connectionFailed = true;
      if (body.password_required) {
        state.passwordEnabled = true;
        render();
        els.oneTimePassword.focus();
        setError("SSH ключ не подошел или сервер запросил пароль. Введите пароль и нажмите «Подключиться» еще раз.");
      } else {
        setError(body.detail || "SSH подключение не удалось");
      }
      return;
    }

    state.oneTimeActive = true;
    state.connectionFailed = false;
    setError("");
  } catch (err) {
    state.connectionFailed = true;
    state.oneTimeActive = false;
    setError(err.message);
  } finally {
    state.connecting = false;
    els.useOneTimeBtn.disabled = false;
    els.useOneTimeBtn.textContent = "Подключиться";
    render();
  }
}

els.clearBtn.addEventListener("click", () => {
  setOutputText("Готово к запуску.");
  els.resultMeta.textContent = "Команда еще не запускалась";
});

els.cancelConnectionBtn.addEventListener("click", () => {
  state.oneTimeActive = false;
  state.connectionFailed = false;
  state.passwordEnabled = false;
  state.connecting = false;
  els.oneTimePassword.value = "";
  setError("");
  render();
});

els.disconnectBtn.addEventListener("click", () => {
  state.oneTimeActive = false;
  state.connectionFailed = false;
  state.passwordEnabled = false;
  state.connecting = false;
  state.running = false;
  state.sftpPath = "/";
  state.sftpParent = "/";
  els.oneTimePassword.value = "";
  if (state.abortController) {
    state.abortController.abort();
  }
  els.sftpModal.classList.add("hidden");
  clearSftpEditor("Выберите файл для просмотра или скачивания");
  els.sftpList.replaceChildren();
  setError("");
  els.resultMeta.textContent = "Команда еще не запускалась";
  render();
});

els.stopBtn.addEventListener("click", () => {
  if (state.abortController) {
    state.abortController.abort();
  }
});

els.sftpCloseBtn.addEventListener("click", () => {
  els.sftpModal.classList.add("hidden");
  clearSftpEditor("Выберите файл для просмотра или скачивания");
  els.sftpList.replaceChildren();
});

els.sftpGoBtn.addEventListener("click", () => {
  loadSftpDir(els.sftpPathInput.value.trim() || "/");
});

els.sftpUpBtn.addEventListener("click", () => {
  loadSftpDir(state.sftpParent || "/");
});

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
    state.oneTimeActive = false;
    state.connectionFailed = false;
    state.passwordEnabled = false;
    els.oneTimePassword.value = "";
    render();
  });
}

els.oneTimePassword.addEventListener("input", () => {
  if (state.connectionFailed) render();
});

loadState().catch((err) => setError(err.message));
