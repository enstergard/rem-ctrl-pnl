from __future__ import annotations

from dataclasses import replace
import errno
import fnmatch
import ipaddress
from pathlib import PurePosixPath
import re
import shlex
import threading
import time
import uuid

from paramiko.ssh_exception import NoValidConnectionsError, SSHException

from app.config import AppConfig, Server
from app.ssh_runner import _open_connection


CONFIG = "/etc/ssh/sshd_config"
BEGIN = "# BEGIN rem-ctrl password authentication"
END = "# END rem-ctrl password authentication"
_LOCK = threading.Lock()


def _run(connection, command):
    result = connection.run(command, hide=True, warn=True, timeout=20)
    if not result.ok:
        raise RuntimeError((result.stderr or result.stdout or f"exit {result.exited}").strip())
    return result.stdout.strip()


def _options(text):
    options = {}
    for line in text.splitlines():
        key, _, value = line.partition(" ")
        if key and value:
            options[key.lower()] = value.strip()
    for name in ("passwordauthentication", "pubkeyauthentication", "permitrootlogin", "authenticationmethods"):
        if name not in options:
            raise RuntimeError(f"sshd -T не вернул {name}")
    return options


def _context(connection, server, use_dns=False):
    fields = _run(connection, 'printf "%s\\n" "$SSH_CONNECTION"').split()
    if len(fields) != 4:
        raise RuntimeError("Не удалось определить контекст SSH_CONNECTION для проверки Match")
    client_ip = str(ipaddress.ip_address(fields[0]))
    local_ip = str(ipaddress.ip_address(fields[2]))
    port = int(fields[3])
    if not re.fullmatch(r"[a-zA-Z0-9_.@-]+", server.user):
        raise ValueError("Имя пользователя не подходит для проверки sshd -C")
    # Host-based Match may use reverse DNS; obtain it on the same machine as sshd.
    host = client_ip
    if use_dns:
        host = _run(connection, f"getent hosts {shlex.quote(client_ip)} 2>/dev/null | head -n 1 | awk '{{print $2}}'") or client_ip
    if not re.fullmatch(r"[a-zA-Z0-9_.:%-]+", host):
        host = client_ip
    return f"user={server.user},addr={client_ip},host={host},laddr={local_ip},lport={port}"


def _conditional_auth(sftp):
    """Refuse global toggles when any included Match has its own auth policy."""
    visited = set()
    found = []
    relevant = {"passwordauthentication", "kbdinteractiveauthentication", "challengeresponseauthentication", "authenticationmethods"}

    def expand(pattern):
        path = PurePosixPath(pattern)
        if not path.is_absolute():
            path = PurePosixPath("/etc/ssh") / path
        candidates = ["/"]
        for part in path.parts[1:]:
            expanded = []
            for parent in candidates:
                if any(char in part for char in "*?["):
                    try:
                        names = sftp.listdir(parent)
                    except FileNotFoundError:
                        continue
                    expanded.extend(str(PurePosixPath(parent) / name) for name in names if fnmatch.fnmatchcase(name, part))
                else:
                    expanded.append(str(PurePosixPath(parent) / part))
            candidates = sorted(expanded)
            if len(candidates) > 256:
                raise RuntimeError("Слишком много файлов Include для безопасного переключения")
        return candidates

    def inspect(path, conditional=False, depth=0):
        if depth > 16 or len(visited) > 256:
            raise RuntimeError("Слишком сложное дерево Include; настройте SSH вручную")
        key = (path, conditional)
        if key in visited:
            return conditional
        visited.add(key)
        try:
            with sftp.open(path, "rb") as handle:
                content = handle.read(1_048_577)
        except FileNotFoundError:
            return conditional
        if len(content) > 1_048_576:
            raise RuntimeError(f"Слишком большой Include: {path}")
        for number, line in enumerate(content.decode("utf-8").splitlines(), 1):
            tokens = shlex.split(line, comments=True)
            if not tokens:
                continue
            name, separator, value = tokens[0].partition("=")
            args = ([value] if separator else []) + tokens[1:]
            name = name.lower()
            if name == "match":
                conditional = True
            elif name == "include":
                for pattern in args:
                    for included in expand(pattern):
                        conditional = inspect(included, conditional, depth + 1)
            elif conditional and name in relevant:
                found.append(f"{path}:{number}")
        return conditional

    inspect(CONFIG)
    return found


def _status(connection, server):
    binary = _run(connection, "command -v sshd || { test -x /usr/sbin/sshd && printf /usr/sbin/sshd; }")
    if not binary.startswith("/") or "\n" in binary:
        raise RuntimeError("Не найден sshd")
    sftp = connection.sftp()
    with sftp.open(CONFIG, "rb") as handle:
        if len(handle.read(1_048_577)) > 1_048_576:
            raise RuntimeError("sshd_config слишком большой для безопасного изменения")
    base = f"{shlex.quote(binary)} -f {CONFIG}"
    _run(connection, base + " -t")
    global_options = _options(_run(connection, base + " -T"))
    context = _context(connection, server, global_options.get("usedns") == "yes")
    options = _options(_run(connection, base + " -T -C " + shlex.quote(context)))
    password = options["passwordauthentication"] == "yes"
    keyboard = options.get("kbdinteractiveauthentication", options.get("challengeresponseauthentication", "no")) == "yes"
    pubkey = options["pubkeyauthentication"] in {"yes", "unbound", "host-bound"}
    enabled = password or keyboard
    other = any(options.get(name) == "yes" for name in ("hostbasedauthentication", "gssapiauthentication"))
    methods = options["authenticationmethods"]
    root_restricted = server.user == "root" and options["permitrootlogin"] != "yes"
    notes = ["Проверка для текущего пользователя и адреса панели. Match для других подключений могут задавать иные правила."]
    if root_restricted:
        notes.append(f"PermitRootLogin={options['permitrootlogin']}: парольный вход root не разрешён; этот параметр панель не меняет.")
    blocked = ""
    conditional = _conditional_auth(sftp)
    if conditional:
        blocked = "Match/Include задают отдельные правила аутентификации: " + ", ".join(conditional) + ". Автопереключение отключено; измените эти правила вручную через SFTP."
        notes.append(blocked)
    elif methods != "any" or global_options["authenticationmethods"] != "any":
        blocked = "Задана AuthenticationMethods (MFA или специальная политика). Автопереключение отключено; измените политику вручную через SFTP."
        notes.append(blocked)
    if not enabled and pubkey and not other and methods in {"any", "publickey"}:
        summary = "Пароль отключён, доступен вход по ключу"
    elif enabled:
        summary = "Парольные методы включены в конфигурации"
    else:
        summary = "Парольные методы отключены; проверьте доступные способы входа"
    if not enabled and conditional:
        summary = "Пароль отключён для текущего подключения; есть отдельные правила Match"
    if server.user == "root" and options["permitrootlogin"] == "no":
        summary = "Вход root запрещён параметром PermitRootLogin no"
    return {
        "config_path": CONFIG, "context": context, "password_enabled": enabled,
        "password_authentication": password, "keyboard_interactive": keyboard,
        "pubkey_authentication": pubkey, "permit_root_login": options["permitrootlogin"],
        "authentication_methods": methods, "summary": summary, "notes": notes,
        "management_blocked": blocked,
    }, base


def _safe_error(server, exc):
    text = str(exc)
    for key in ("password", "passphrase"):
        secret = server.connect_kwargs.get(key)
        if secret:
            text = text.replace(str(secret), "[redacted]")
    return text


def check_ssh_auth(config: AppConfig, server: Server):
    with _LOCK:
        connection = None
        try:
            connection = _open_connection(config, server)
            status, _ = _status(connection, server)
            return status
        except Exception as exc:
            raise RuntimeError(_safe_error(server, exc)) from None
        finally:
            if connection is not None:
                connection.close()


def _temporary_ssh_error(exc):
    if isinstance(exc, (NoValidConnectionsError, TimeoutError, ConnectionError, EOFError)):
        return True
    if isinstance(exc, OSError) and exc.errno in {
        errno.ECONNREFUSED, errno.ECONNRESET, errno.ECONNABORTED,
        errno.ETIMEDOUT, errno.EHOSTUNREACH, errno.ENETUNREACH,
    }:
        return True
    return type(exc) is SSHException and any(
        message in str(exc).lower()
        for message in ("error reading ssh protocol banner", "no existing session", "eof")
    )


def _verify_key(config, server, *, after_reload=False):
    kwargs = {**server.connect_kwargs, "password": None, "look_for_keys": True, "allow_agent": True}
    delays = (0.5, 1, 2, 3, 3) if after_reload else ()
    deadline = time.monotonic() + 15
    last_error = None
    for attempt in range(len(delays) + 1):
        connection = None
        attempt_config = config
        attempt_kwargs = kwargs
        if after_reload:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            attempt_config = replace(config, connect_timeout=min(config.connect_timeout, 3, remaining))
            attempt_kwargs = {**kwargs, "banner_timeout": min(float(kwargs.get("banner_timeout") or 3), 3, remaining)}
        try:
            connection = _open_connection(attempt_config, replace(server, connect_kwargs=attempt_kwargs))
            transport = connection.client.get_transport()
            # Paramiko exposes the method on its auth handler, not on Connection.
            method = getattr(getattr(transport, "auth_handler", None), "auth_method", None)
            if method != "publickey":
                raise RuntimeError("Подключение не использовало publickey")
            _run(connection, "true")
            return
        except Exception as exc:
            last_error = exc
            if not _temporary_ssh_error(exc):
                phase = " после reload sshd" if after_reload else ". Пароль не отключён"
                raise RuntimeError("Не удалось подтвердить новое подключение по ключу" + phase + ": " + _safe_error(server, exc)) from None
        finally:
            if connection is not None:
                connection.close()
        if attempt < len(delays):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            time.sleep(min(delays[attempt], remaining))
    phase = " после reload sshd (повторные попытки исчерпаны)" if after_reload else ""
    raise RuntimeError(
        f"Не удалось установить SSH-соединение с {server.host}:{server.port}{phase}. "
        "Это ошибка соединения, а не отказ ключа; проверка входа по ключу не завершена. "
        + _safe_error(server, last_error)
    ) from None


def _managed_config(original: bytes, enabled: bool) -> bytes:
    text = original.decode("utf-8")
    if text.count(BEGIN) != text.count(END) or text.count(BEGIN) > 1:
        raise ValueError("Повреждён управляемый блок rem-ctrl в sshd_config")
    if BEGIN in text:
        text = re.sub(r"(?m)^" + re.escape(BEGIN) + r"\n.*?^" + re.escape(END) + r"\n?", "", text, flags=re.S)
        if BEGIN in text or END in text:
            raise ValueError("Не удалось разобрать управляемый блок sshd_config")
    # Put globals before Include: sshd normally uses the first obtained value.
    block = f"{BEGIN}\nPasswordAuthentication {'yes' if enabled else 'no'}\nKbdInteractiveAuthentication no\nChallengeResponseAuthentication no\n{END}\n"
    return block.encode() + text.encode()


def _reload_service(connection):
    for unit in ("sshd.service", "ssh.service"):
        result = connection.run(f"systemctl is-active --quiet {unit}", hide=True, warn=True, timeout=10)
        if result.ok:
            if _run(connection, f"systemctl show -p CanReload --value {unit}") != "yes":
                raise RuntimeError(f"{unit} не поддерживает reload; автоматический restart запрещён")
            invocation = _run(connection, f"systemctl show -p ExecStart --value {unit}")
            if re.search(r"(?:\s|=)-(?:f|o)\S*", invocation):
                raise RuntimeError("sshd запускается с -f/-o: нестандартный конфиг нужно менять вручную")
            return f"systemctl reload {unit}"
    raise RuntimeError("Нет активной systemd-службы sshd/ssh; конфиг не изменён")


def set_ssh_password_auth(config: AppConfig, server: Server, enabled: bool):
    with _LOCK:
        connection = None
        temporary = target = reload_command = None
        changed = False
        try:
            connection = _open_connection(config, server)
            before, base = _status(connection, server)
            if before["management_blocked"]:
                raise ValueError(before["management_blocked"])
            if before["password_enabled"] == enabled:
                return {**before, "output": "Изменения не требуются."}
            if not enabled:
                if not before["pubkey_authentication"]:
                    raise ValueError("PubkeyAuthentication отключён. Сначала настройте и проверьте вход по ключу.")
                _verify_key(config, server)
            reload_command = _reload_service(connection)
            sftp = connection.sftp()
            target = sftp.normalize(CONFIG)
            with sftp.open(target, "rb") as handle:
                original = handle.read(1_048_577)
            if len(original) > 1_048_576:
                raise ValueError("sshd_config слишком большой")
            replacement = _managed_config(original, enabled)
            suffix = uuid.uuid4().hex
            temporary = target + ".rem-ctrl-tmp-" + suffix
            q = shlex.quote
            _run(connection, f"cp --preserve=all -- {q(target)} {q(temporary)}")
            with sftp.open(temporary, "wb") as handle:
                handle.write(replacement)
            with sftp.open(target, "rb") as handle:
                if handle.read() != original:
                    raise RuntimeError("sshd_config изменился извне. Повторите проверку.")
            _run(connection, f"mv -fT -- {q(temporary)} {q(target)}")
            changed = True
            _run(connection, base + " -t")
            after, _ = _status(connection, server)
            if after["password_enabled"] != enabled or (enabled and not after["password_authentication"]):
                raise RuntimeError("Правила Match/Include переопределяют изменение для этого подключения")
            _run(connection, reload_command)
            if not enabled:
                _verify_key(config, server, after_reload=True)
            after["output"] = f"Конфиг проверен: sshd -t. Выполнен {reload_command}.\nТекущая SSH-сессия сохранена."
            return after
        except Exception as exc:
            error = _safe_error(server, exc)
            if changed:
                try:
                    q = shlex.quote
                    _run(connection, f"cp --preserve=all -- {q(target)} {q(temporary)}")
                    with connection.sftp().open(temporary, "wb") as handle:
                        handle.write(original)
                    _run(connection, f"mv -fT -- {q(temporary)} {q(target)}")
                    _run(connection, reload_command)
                    error += "\nИсходный конфиг восстановлен и перечитан."
                except Exception as rollback:
                    error += f"\nОШИБКА ОТКАТА: {_safe_error(server, rollback)}. Файловой резервной копии нет. Не закрывайте текущую SSH-сессию; проверьте конфиг вручную."
            raise RuntimeError(error) from None
        finally:
            if connection is not None:
                if temporary:
                    try:
                        connection.sftp().remove(temporary)
                    except Exception:
                        pass
                connection.close()
