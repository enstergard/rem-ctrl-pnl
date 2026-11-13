const sshAuthViews = {
  a: { key: "", result: null, busy: false, error: "" },
  b: { key: "", result: null, busy: false, error: "" },
};
const sshAuthOperations = {};

function sshAuthTargetKey(slot) {
  const target = collectOneTimeServer({ silent: true, slot });
  return target && slotConn(slot).oneTimeActive ? JSON.stringify([target.user, target.host, target.port]) : "";
}

function renderSshActions(commands, slot) {
  const view = sshAuthViews[slot];
  const key = sshAuthTargetKey(slot);
  if (view.key !== key) Object.assign(view, { key, result: null, busy: false, error: "" });
  const wrap = document.createElement("div");
  wrap.className = "nested-groups";
  const keys = createDetails("ssh:add-key", "Добавить SSH ключ", "sub-command-group ssh-group", slot);
  for (const command of commands) keys.append(renderCommandCard(command, slot));
  const auth = createDetails("ssh:auth", "Вход по ключу", "sub-command-group ssh-group", slot);
  const body = document.createElement("div");
  body.className = "ssh-auth-content";
  if (view.result) {
    const status = document.createElement("p");
    status.className = "ssh-auth-status";
    status.dataset.password = String(view.result.password_enabled);
    status.textContent = view.result.summary;
    body.append(status);
    const settings = document.createElement("p");
    settings.className = "ssh-auth-settings";
    settings.textContent = `PasswordAuthentication: ${view.result.password_authentication ? "yes" : "no"} · Keyboard-interactive: ${view.result.keyboard_interactive ? "yes" : "no"} · PubkeyAuthentication: ${view.result.pubkey_authentication ? "yes" : "no"}`;
    body.append(settings);
    for (const note of view.result.notes || []) {
      const text = document.createElement("p");
      text.className = "ssh-auth-note";
      text.textContent = note;
      body.append(text);
    }
  }
  if (view.error) {
    const error = document.createElement("p");
    error.className = "ssh-auth-error";
    error.setAttribute("role", "alert");
    error.textContent = view.error;
    body.append(error);
  }
  const buttons = document.createElement("div");
  buttons.className = "ssh-auth-actions";
  for (const [action, title, className] of [
    ["check", "Проверить конфиг", "action-btn action-status"],
    ["disable", "Запретить вход по паролю", "action-btn action-stop"],
    ["enable", "Разрешить вход по паролю", "action-btn action-start"],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = title;
    button.disabled = view.busy || slotRunning(slot) || (action !== "check"
      && (!view.result || Boolean(view.result.management_blocked) || view.result.password_enabled === (action === "enable")));
    button.addEventListener("click", () => runSshAuthAction(slot, action));
    buttons.append(button);
  }
  body.append(buttons);
  auth.append(body);
  wrap.append(keys, auth);
  return wrap;
}

async function runSshAuthAction(slot, action) {
  if (!hasRunnableTarget(slot) || slotRunning(slot) || !["check", "enable", "disable"].includes(action)) return;
  const view = sshAuthViews[slot];
  if (view.busy) return;
  const key = sshAuthTargetKey(slot);
  if (view.key !== key) return;
  if (action !== "check" && (!view.result || view.result.management_blocked
      || view.result.password_enabled === (action === "enable"))) return;
  const out = slotEls(slot);
  const operation = {};
  sshAuthOperations[slot] = operation;
  const titles = { check: "Проверка конфигурации SSH", enable: "Разрешение входа по паролю", disable: "Запрет входа по паролю" };
  view.busy = true;
  view.error = "";
  setSlotRunning(slot, true);
  setError("");
  renderCommands();
  out.resultMeta.textContent = titles[action];
  setOutputText(titles[action] + "...\n", slot);
  scrollOutputIntoView(slot);
  try {
    const response = await fetch(action === "check" ? "/api/ssh/auth/check" : "/api/ssh/auth/password", {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ one_time_server: collectOneTimeServer({ silent: false, slot }),
        ...(action === "check" ? {} : { enabled: action === "enable" }) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.detail || `SSH: HTTP ${response.status}`);
    if (key !== sshAuthTargetKey(slot) || view.key !== key) return;
    view.result = result;
    appendOutputText(`${result.config_path}\n${result.summary}\nPasswordAuthentication ${result.password_authentication ? "yes" : "no"}\nKbdInteractiveAuthentication ${result.keyboard_interactive ? "yes" : "no"}\nPubkeyAuthentication ${result.pubkey_authentication ? "yes" : "no"}\nAuthenticationMethods ${result.authentication_methods}\nPermitRootLogin ${result.permit_root_login}\n\n${(result.notes || []).join("\n")}\n${result.output || ""}\n`, slot);
    out.resultMeta.textContent = `${titles[action]}: завершено`;
  } catch (error) {
    if (key !== sshAuthTargetKey(slot) || view.key !== key) return;
    view.result = null;
    view.error = error.message;
    appendOutputText(`\n[error] ${error.message}\n`, slot);
    out.resultMeta.textContent = "Ошибка настройки SSH";
  } finally {
    if (sshAuthOperations[slot] === operation) {
      delete sshAuthOperations[slot];
      if (view.key === key) view.busy = false;
      setSlotRunning(slot, false);
      renderCommands();
    }
  }
}
