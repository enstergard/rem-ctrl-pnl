const dockerViews = {
  a: { key: "", loaded: false, loading: false, busy: "", data: null, error: "", updatedAt: "", revision: 0 },
  b: { key: "", loaded: false, loading: false, busy: "", data: null, error: "", updatedAt: "", revision: 0 },
};

const dockerSystemActions = [
  { action: "networks", title: "Показать сети", command: "docker network ls" },
  { action: "images", title: "Показать образы", command: "docker image ls" },
  { action: "volumes", title: "Показать волюмы", command: "docker volume ls" },
  { action: "disk_usage", title: "Показать статистику", command: "docker system df" },
  { action: "prune", title: "Очистить докер", command: "docker system prune -af", cleanup: true },
  { action: "prune_volumes", title: "Очистить волюмы", command: "docker system prune --volumes -f", cleanup: true },
];

function dockerTargetKey(slot) {
  const target = collectOneTimeServer({ silent: true, slot });
  return target && slotConn(slot).oneTimeActive ? JSON.stringify([target.user, target.host, target.port]) : "";
}

function renderDockerMenu(slot) {
  const view = dockerViews[slot];
  const key = dockerTargetKey(slot);
  if (view.key !== key) {
    Object.assign(view, { key, loaded: false, loading: false, busy: "", data: null, error: "", updatedAt: "", revision: view.revision + 1 });
  }
  const details = createDetails("category:docker", "Docker", "command-group", slot);
  const content = document.createElement("div");
  content.className = "docker-content";
  content.dataset.dockerSlot = slot;
  fillDockerContent(content, slot);
  details.append(content);
  return details;
}

function refreshDockerView(slot) {
  const content = document.querySelector(`[data-docker-slot="${slot}"]`);
  if (content) fillDockerContent(content, slot);
}

function dockerText(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

function fillDockerContent(content, slot) {
  const view = dockerViews[slot];
  content.replaceChildren();
  const toolbar = document.createElement("div");
  toolbar.className = "docker-toolbar";
  const scan = dockerText("button", view.loading ? "Считывание..." : "Считать контейнеры", "system-btn docker-scan");
  scan.type = "button";
  scan.disabled = view.loading || Boolean(view.busy) || slotRunning(slot);
  scan.addEventListener("click", () => loadDockerContainers(slot));
  toolbar.append(scan);
  const containers = view.data?.containers || [];
  if (view.loaded && view.data?.daemon_available) {
    const running = containers.filter((item) => item.state === "running").length;
    toolbar.append(dockerText("span", `${running} запущено · ${containers.length} всего`, "docker-count"));
  }
  content.append(toolbar);
  if (view.updatedAt) content.append(dockerText("p", `Обновлено: ${view.updatedAt}`, "docker-updated"));
  const tools = document.createElement("div");
  tools.className = "docker-system-tools";
  const cleanup = document.createElement("div");
  cleanup.className = "docker-system-tools docker-cleanup-tools";
  for (const operation of dockerSystemActions) {
    const button = dockerText("button", view.busy === `system:${operation.action}` ? "Выполняется..." : operation.title,
      operation.cleanup ? "action-btn action-stop" : "log-btn log-access");
    button.type = "button";
    button.title = operation.command;
    button.disabled = view.loading || Boolean(view.busy) || slotRunning(slot);
    button.addEventListener("click", () => runDockerSystemCommand(slot, operation));
    (operation.cleanup ? cleanup : tools).append(button);
  }
  content.append(tools, cleanup);
  if (view.error) {
    const error = dockerText("p", view.error, "docker-error");
    error.setAttribute("role", "alert");
    content.append(error);
  }
  if (view.loading && !view.loaded) {
    content.append(dockerText("p", "Проверка Docker...", "docker-empty"));
    return;
  }
  if (!view.loaded) return;
  if (!view.data?.docker_available || !view.data?.daemon_available) {
    content.append(dockerText("p", view.data?.detail || "Docker недоступен", "docker-empty"));
    return;
  }
  if (!containers.length) {
    content.append(dockerText("p", "Контейнеров нет", "docker-empty"));
    return;
  }
  const list = document.createElement("div");
  list.className = "docker-container-list";
  for (const container of containers) {
    const row = document.createElement("article");
    row.className = "docker-container";
    row.dataset.containerId = container.id;
    const head = document.createElement("div");
    head.className = "docker-container-head";
    const identity = document.createElement("div");
    identity.className = "docker-identity";
    identity.append(dockerText("h3", container.name || container.id.slice(0, 12)));
    identity.append(dockerText("p", container.image, "docker-image"));
    const labels = { running: "Запущен", exited: "Остановлен", created: "Создан", restarting: "Перезапуск", paused: "Приостановлен", dead: "Ошибка", removing: "Удаление" };
    const badge = dockerText("span", labels[container.state] || container.state, "docker-status");
    badge.dataset.state = container.state;
    head.append(identity, badge);
    row.append(head);
    row.append(dockerText("p", `${container.id.slice(0, 12)} · ${container.status}`, "docker-runtime"));
    row.append(dockerText("p", `Created: ${container.created_ago || "unknown"}`, "docker-runtime"));
    if (container.ports) row.append(dockerText("p", container.ports, "docker-ports"));
    const actions = document.createElement("div");
    actions.className = "docker-container-actions";
    const canStart = ["exited", "created"].includes(container.state);
    for (const [action, label, className] of [
      canStart ? ["start", "Запустить", "action-btn action-start"] : ["stop", "Остановить", "action-btn action-stop"],
      ["restart", "Перезапустить", "action-btn action-restart"],
      ["logs", "Логи", "log-btn log-access"],
      ["shell", "Войти в шелл", "system-btn docker-shell"],
    ]) {
      const button = dockerText("button", view.busy === `${container.id}:${action}` ? "Выполняется..." : label, className);
      button.type = "button";
      button.disabled = view.loading || Boolean(view.busy) || slotRunning(slot)
        || (action === "shell" && container.state !== "running")
        || (action === "stop" && !["running", "restarting", "paused"].includes(container.state));
      if (action === "shell") button.title = container.state === "running" ? "Открыть терминал контейнера" : "Доступно только для запущенного контейнера";
      button.addEventListener("click", () => {
        if (action === "logs") openDockerLogs(slot, container);
        else if (action === "shell") openDockerShell(slot, container);
        else runDockerContainerAction(slot, container, action);
      });
      actions.append(button);
    }
    row.append(actions);
    list.append(row);
  }
  content.append(list);
}

function openDockerShell(slot, container) {
  if (!hasRunnableTarget(slot) || slotRunning(slot) || dockerViews[slot].busy || container.state !== "running") return;
  openTerminalSession("docker_shell", `Docker · ${container.name}`, collectOneTimeServer({ silent: false, slot }), { containerId: container.id });
}

async function dockerRequest(slot, url, extra = {}) {
  const res = await fetch(url, {
    cache: "no-store",
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ one_time_server: collectOneTimeServer({ silent: false, slot }), ...extra }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Docker: HTTP ${res.status}`);
  return body;
}

async function loadDockerContainers(slot) {
  if (!hasRunnableTarget(slot)) return;
  const view = dockerViews[slot];
  if (view.loading || view.busy) return;
  const revision = ++view.revision;
  const key = dockerTargetKey(slot);
  view.loading = true;
  view.error = "";
  refreshDockerView(slot);
  try {
    const data = await dockerRequest(slot, "/api/docker/list");
    if (revision !== view.revision || key !== dockerTargetKey(slot)) return;
    view.data = data;
    view.loaded = true;
    view.updatedAt = new Date().toLocaleTimeString("ru-RU");
  } catch (err) {
    if (revision === view.revision && key === dockerTargetKey(slot)) view.error = err.message;
  } finally {
    if (revision === view.revision) {
      view.loading = false;
      refreshDockerView(slot);
    }
  }
}

async function runDockerContainerAction(slot, container, action) {
  const labels = { start: "запуск", stop: "остановка", restart: "перезапуск" };
  return runDockerOperation(slot, {
    url: "/api/docker/action", payload: { container_id: container.id, action },
    title: `${container.name}: ${labels[action]}`, command: `docker ${action} ${container.name}`,
    busyKey: `${container.id}:${action}`, refreshContainers: true,
  });
}

async function runDockerSystemCommand(slot, operation) {
  if (!hasRunnableTarget(slot)) return;
  const confirmed = operation.action === "prune_volumes";
  if (confirmed) {
    const target = collectOneTimeServer({ silent: false, slot });
    if (!window.confirm(`Очистить Docker на ${target.user}@${target.host}:${target.port}?\n\nБудут удалены остановленные контейнеры, неиспользуемые сети, dangling-образы, кеш сборки и неиспользуемые анонимные тома. Данные удаляемых томов восстановить нельзя.\n\nПродолжить?`)) return;
  }
  return runDockerOperation(slot, {
    url: "/api/docker/system", payload: { action: operation.action, confirmed },
    title: operation.title, command: operation.command,
    busyKey: `system:${operation.action}`, refreshContainers: Boolean(operation.cleanup),
  });
}

async function runDockerOperation(slot, operation) {
  if (!hasRunnableTarget(slot)) return;
  const view = dockerViews[slot];
  if (view.busy || view.loading || slotRunning(slot)) return;
  const key = dockerTargetKey(slot);
  const revision = view.revision;
  view.busy = operation.busyKey;
  view.error = "";
  setSlotRunning(slot, true);
  renderCommands();
  const out = slotEls(slot);
  setOutputText(`$ ${operation.command}\n`, slot);
  out.resultMeta.textContent = operation.title;
  scrollOutputIntoView(slot);
  try {
    const result = await dockerRequest(slot, operation.url, operation.payload);
    if (revision !== view.revision || key !== dockerTargetKey(slot)) return;
    appendOutputText(result.stdout || result.output || "Готово.\n", slot);
    if (result.stderr) appendOutputText(result.stderr, slot);
    out.resultMeta.textContent = `${operation.title}: выполнено`;
    if (operation.refreshContainers && revision === view.revision && key === dockerTargetKey(slot)) {
      const data = await dockerRequest(slot, "/api/docker/list");
      if (revision === view.revision && key === dockerTargetKey(slot)) {
        view.data = data;
        view.loaded = true;
        view.updatedAt = new Date().toLocaleTimeString("ru-RU");
      }
    }
  } catch (err) {
    if (revision !== view.revision || key !== dockerTargetKey(slot)) return;
    appendOutputText(`\n[error] ${err.message}\n`, slot);
    out.resultMeta.textContent = "Ошибка Docker";
    if (revision === view.revision && key === dockerTargetKey(slot)) view.error = err.message;
  } finally {
    if (revision === view.revision && key === dockerTargetKey(slot)) {
      view.busy = "";
      setSlotRunning(slot, false);
      renderCommands();
    }
    out.output.scrollTop = out.output.scrollHeight;
  }
}

async function openDockerLogs(slot, container) {
  if (!hasRunnableTarget(slot) || slotRunning(slot)) return;
  const out = slotEls(slot);
  const controller = new AbortController();
  setSlotRunning(slot, true);
  setSlotAbortController(slot, controller);
  out.stopBtn.classList.remove("hidden");
  out.resultMeta.textContent = `Docker · ${container.name} · логи`;
  setOutputText("", slot);
  scrollOutputIntoView(slot);
  renderCommands();
  try {
    const res = await fetch("/api/docker/logs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ one_time_server: collectOneTimeServer({ silent: false, slot }), container_id: container.id }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Docker: HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      appendOutputText(decoder.decode(value, { stream: true }), slot);
      out.output.scrollTop = out.output.scrollHeight;
    }
    appendOutputText(decoder.decode(), slot);
    out.resultMeta.textContent = `${container.name}: вывод логов завершён`;
  } catch (err) {
    out.resultMeta.textContent = err.name === "AbortError" ? "Мониторинг Docker остановлен" : "Ошибка логов Docker";
    if (err.name !== "AbortError") appendOutputText(`\n[error] ${err.message}\n`, slot);
  } finally {
    if (slotAbortController(slot) === controller) {
      setSlotRunning(slot, false);
      setSlotAbortController(slot, null);
      out.stopBtn.classList.add("hidden");
    }
    renderCommands();
  }
}
