from __future__ import annotations

from collections.abc import Generator
import json
import re
import shlex
from typing import Any

from app import ssh_runner
from app.config import AppConfig, Command, Server


_CONTAINER_ID = re.compile(r"[0-9a-fA-F]{12,64}")
_CONTAINER_FIELDS = {
    "id": "ID",
    "name": "Names",
    "image": "Image",
    "state": "State",
    "status": "Status",
    "created_ago": "RunningFor",
    "ports": "Ports",
}

_SYSTEM_COMMANDS = {
    "networks": "docker network ls",
    "images": "docker image ls",
    "volumes": "docker volume ls",
    "disk_usage": "docker system df",
    "prune": "docker system prune -af",
    "prune_volumes": "docker system prune --volumes -f",
}


def _validate_container_id(container_id: str) -> None:
    if not isinstance(container_id, str) or not _CONTAINER_ID.fullmatch(container_id):
        raise ValueError("Container ID must contain 12 to 64 hexadecimal characters")


def _command(shell: str, *, stream: bool = False) -> Command:
    # render_command applies str.format even when there are no parameters.
    return Command(
        id="docker",
        title="Docker",
        description="",
        command=shell.replace("{", "{{").replace("}", "}}"),
        stream=stream,
        pty=False,
    )


def _safe_text(server: Server, value: Any) -> str:
    text = str(value or "")
    secrets = []
    for name in ("password", "passphrase", "pkey", "key_filename"):
        secret = server.connect_kwargs.get(name)
        values = secret if isinstance(secret, (list, tuple)) else [secret]
        secrets.extend(str(item) for item in values if item)
    for secret in sorted(secrets, key=len, reverse=True):
        text = text.replace(secret, "[redacted]")
    return text


def _run(config: AppConfig, server: Server, shell: str) -> dict[str, Any]:
    try:
        return ssh_runner.run_remote_command(config, server, _command(shell), {})
    except Exception as exc:
        raise RuntimeError(f"Docker command failed over SSH: {_safe_text(server, exc)}") from None


def _diagnostics(server: Server, result: dict[str, Any]) -> str:
    return "\n".join(
        f"{name}: {_safe_text(server, result.get(name)).strip()}"
        for name in ("stdout", "stderr")
        if result.get(name)
    )


def _parse_containers(output: str) -> list[dict[str, str]]:
    containers = []
    for line_number, line in enumerate(output.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            raise RuntimeError(f"Invalid Docker container JSON on line {line_number}") from None
        if not isinstance(row, dict) or any(
            not isinstance(row.get(field), str) for field in _CONTAINER_FIELDS.values()
        ):
            raise RuntimeError(f"Invalid Docker container fields on line {line_number}")
        containers.append({name: row[field] for name, field in _CONTAINER_FIELDS.items()})
    return containers


def list_docker_containers(config: AppConfig, server: Server) -> dict[str, Any]:
    """List all containers; SSH/protocol errors raise RuntimeError, unlike unavailable Docker."""
    response: dict[str, Any] = {
        "docker_available": False,
        "daemon_available": False,
        "containers": [],
        "detail": "",
    }
    cli = _run(config, server, "command -v docker")
    if not cli["ok"]:
        response["detail"] = "Docker не установлен или не найден в PATH."
        diagnostics = _diagnostics(server, cli)
        if diagnostics:
            response["detail"] += f"\n{diagnostics}"
        return response

    response["docker_available"] = True
    version = _run(config, server, "docker --version")
    if version["ok"] and version.get("stdout", "").strip():
        response["version"] = _safe_text(server, version["stdout"]).strip()

    result = _run(config, server, "docker ps -a --no-trunc --format '{{json .}}'")
    if not result["ok"]:
        diagnostics = _diagnostics(server, result)
        denied = any(word in diagnostics.lower() for word in ("permission denied", "access denied"))
        response["detail"] = "Нет прав на доступ к Docker." if denied else "Служба Docker недоступна."
        if diagnostics:
            response["detail"] += f"\n{diagnostics}"
        return response

    response["containers"] = _parse_containers(result["stdout"])
    response["daemon_available"] = True
    return response


def docker_container_action(
    config: AppConfig, server: Server, container_id: str, action: str,
) -> dict[str, Any]:
    """Start, stop or restart a container, raising ValueError/RuntimeError on failure."""
    _validate_container_id(container_id)
    if not isinstance(action, str) or action not in {"start", "stop", "restart"}:
        raise ValueError("Docker action must be start, stop or restart")
    result = _run(config, server, f"docker {action} {container_id}")
    if not result["ok"]:
        diagnostics = _diagnostics(server, result)
        raise RuntimeError(
            f"Docker {action} failed (exit {result.get('exited', 'unknown')})."
            + (f"\n{diagnostics}" if diagnostics else "")
        )
    return {
        "ok": True,
        "container_id": container_id,
        "action": action,
        "exited": result["exited"],
        "stdout": _safe_text(server, result.get("stdout")),
        "stderr": _safe_text(server, result.get("stderr")),
    }


def docker_system_command(
    config: AppConfig, server: Server, action: str, confirmed: bool = False,
) -> dict[str, Any]:
    if not isinstance(action, str) or action not in _SYSTEM_COMMANDS:
        raise ValueError("Unknown Docker system action")
    if action == "prune_volumes" and not confirmed:
        raise ValueError("Подтвердите очистку Docker с удалением неиспользуемых анонимных томов")
    shell = _SYSTEM_COMMANDS[action]
    result = _run(config, server, shell)
    if not result["ok"]:
        diagnostics = _diagnostics(server, result)
        raise RuntimeError(
            f"Docker: exit {result.get('exited', 'unknown')}"
            + (f"\n{diagnostics}" if diagnostics else "")
        )
    return {
        "ok": True, "action": action, "command": shell, "exited": result["exited"],
        "stdout": _safe_text(server, result.get("stdout")),
        "stderr": _safe_text(server, result.get("stderr")),
    }


def prepare_docker_shell(connection: Any, server: Server, container_id: str) -> str:
    """Find an executable shell without assuming the image contains /bin/sh."""
    _validate_container_id(container_id)

    def run(shell: str) -> Any:
        try:
            return connection.run(shell, hide=True, warn=True)
        except Exception as exc:
            raise RuntimeError(f"Не удалось проверить контейнер: {_safe_text(server, exc)}") from None

    def diagnostic(result: Any) -> str:
        return _safe_text(server, (result.stderr or result.stdout or "").strip())

    inspected = run(f"docker inspect --type container --format '{{{{json .State}}}}' {container_id}")
    if not inspected.ok:
        raise RuntimeError(f"Контейнер недоступен: {diagnostic(inspected)}")
    try:
        state = json.loads(inspected.stdout)
        if not isinstance(state, dict) or not isinstance(state.get("Running"), bool):
            raise ValueError
    except (ValueError, TypeError):
        raise RuntimeError("Docker вернул некорректное состояние контейнера") from None
    if not state["Running"]:
        raise ValueError("Контейнер не запущен. Сначала нажмите «Запустить» и обновите список.")
    if state.get("Paused"):
        raise ValueError("Контейнер приостановлен. Сначала снимите его с паузы.")
    if state.get("Restarting"):
        raise ValueError("Контейнер перезапускается. Дождитесь запуска и обновите список.")

    last_error = ""
    for shell in ("/bin/sh", "/bin/bash", "/bin/ash", "sh", "bash", "ash"):
        probe = run(f"docker exec {container_id} {shlex.quote(shell)} -c 'exit 0'")
        if probe.ok:
            return f"docker exec -it -e TERM=xterm-256color {container_id} {shlex.quote(shell)}"
        last_error = diagnostic(probe)
        if probe.exited not in {126, 127}:
            raise RuntimeError(f"Не удалось войти в контейнер: {last_error}")
    raise RuntimeError(
        "В контейнере нет доступной оболочки sh, bash или ash. "
        "Для образов без shell (например, distroless/scratch) вход в шелл недоступен."
        + (f"\nDocker: {last_error}" if last_error else "")
    )


def stream_docker_logs(
    config: AppConfig, server: Server, container_id: str,
) -> Generator[str, None, None]:
    """Stream timestamped logs using the existing SSH stream and its cleanup lifecycle."""
    _validate_container_id(container_id)
    stream = None
    try:
        stream = ssh_runner.stream_remote_command(
            config, server,
            _command(f"docker logs --tail 100 --follow --timestamps {container_id}", stream=True),
            {},
        )
        for chunk in stream:
            yield _safe_text(server, chunk)
    except Exception as exc:
        raise RuntimeError(f"Docker log streaming failed over SSH: {_safe_text(server, exc)}") from None
    finally:
        if stream is not None:
            stream.close()
