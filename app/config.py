from __future__ import annotations

import os
import re
import shlex
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml


CONFIG_PATH = Path(os.getenv("REM_CTRL_CONFIG", "/app/config/servers.yml"))
FIELD_RE = re.compile(r"{([a-zA-Z_][a-zA-Z0-9_]*)}")


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Server:
    id: str
    name: str
    host: str
    user: str
    port: int = 22
    connect_kwargs: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Command:
    id: str
    title: str
    description: str
    command: str
    category: str = "other"
    service: str = ""
    action: str = ""
    log_type: str = ""
    stream: bool = False
    pty: bool = False
    needs_confirm: bool = False
    download_paths: list[str] = field(default_factory=list)
    params: dict[str, dict[str, Any]] = field(default_factory=dict)
    script: str = ""


@dataclass(frozen=True)
class AppConfig:
    servers: list[Server]
    commands: list[Command]
    connect_timeout: int = 12

    def server_by_id(self, server_id: str) -> Server:
        for server in self.servers:
            if server.id == server_id:
                return server
        raise ConfigError(f"Unknown server: {server_id}")

    def command_by_id(self, command_id: str) -> Command:
        for command in self.commands:
            if command.id == command_id:
                return command
        raise ConfigError(f"Unknown command: {command_id}")


def load_config(path: Path = CONFIG_PATH) -> AppConfig:
    if not path.exists():
        raise ConfigError(f"Config file not found: {path}")

    with path.open("r", encoding="utf-8") as handle:
        raw = yaml.safe_load(handle) or {}

    servers = [
        Server(
            id=str(item["id"]),
            name=str(item.get("name") or item["id"]),
            host=str(item["host"]),
            user=str(item.get("user") or "root"),
            port=int(item.get("port") or 22),
            connect_kwargs=dict(item.get("connect_kwargs") or {}),
        )
        for item in raw.get("servers", [])
    ]

    commands = [
        Command(
            id=str(command_id),
            title=str(item.get("title") or command_id),
            description=str(item.get("description") or ""),
            command=str(item["command"]),
            category=str(item.get("category") or "other"),
            service=str(item.get("service") or ""),
            action=str(item.get("action") or ""),
            log_type=str(item.get("log_type") or ""),
            stream=bool(item.get("stream") or False),
            pty=bool(item.get("pty") or False),
            needs_confirm=bool(item.get("needs_confirm") or False),
            download_paths=[str(path) for path in item.get("download_paths", [])],
            params=dict(item.get("params") or {}),
            script=_load_script(path, item["script_file"]) if "script_file" in item else "",
        )
        for command_id, item in (raw.get("commands") or {}).items()
    ]

    if not commands:
        raise ConfigError("At least one command must be configured")

    ssh = raw.get("ssh") or {}
    return AppConfig(
        servers=servers,
        commands=commands,
        connect_timeout=int(ssh.get("connect_timeout") or 12),
    )


def public_config(config: AppConfig) -> dict[str, Any]:
    return {
        "servers": [
            {
                "id": server.id,
                "name": server.name,
                "host": server.host,
                "user": server.user,
                "port": server.port,
            }
            for server in config.servers
        ],
        "commands": [
            {
                "id": command.id,
                "title": command.title,
                "description": command.description,
                "category": command.category,
                "service": command.service,
                "action": command.action,
                "log_type": command.log_type,
                "stream": command.stream,
                "needs_confirm": command.needs_confirm,
                "downloadable": bool(command.download_paths),
                "params": command.params,
            }
            for command in config.commands
        ],
    }


def _load_script(config_path: Path, filename: str) -> str:
    if not isinstance(filename, str) or not re.fullmatch(r"[A-Za-z0-9_-]+\.sh", filename):
        raise ConfigError("script_file must name a shell script beside the configuration")
    try:
        script = config_path.with_name(filename).read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        raise ConfigError(f"Cannot read script_file {filename}: {exc}") from exc
    if not script.strip():
        raise ConfigError(f"Empty script_file: {filename}")
    return script


def render_command(command: Command, values: dict[str, Any]) -> str:
    allowed_names = set(command.params.keys())
    referenced_names = set(FIELD_RE.findall(command.command))
    unknown = referenced_names - allowed_names
    if unknown:
        raise ConfigError(f"Command {command.id} references unknown params: {', '.join(sorted(unknown))}")

    rendered_values = {
        name: _validate_and_render_param(name, schema, values.get(name))
        for name, schema in command.params.items()
    }

    missing = referenced_names - set(rendered_values.keys())
    if missing:
        raise ConfigError(f"Missing params: {', '.join(sorted(missing))}")

    return command.command.format(**rendered_values)


def command_payload(invocation: str, script: str) -> str:
    if not script:
        return invocation
    delimiter = "REM_CTRL_SCRIPT"
    while delimiter in script.splitlines():
        delimiter += "_"
    return f"{invocation} <<'{delimiter}'\n{script.rstrip()}\n{delimiter}\n"


def _validate_and_render_param(name: str, schema: dict[str, Any], value: Any) -> str:
    kind = schema.get("type") or "text"

    if value is None or value == "":
        if "default" in schema:
            value = schema["default"]
        else:
            raise ConfigError(f"Missing required parameter: {name}")

    if kind == "int":
        try:
            number = int(value)
        except (TypeError, ValueError) as exc:
            raise ConfigError(f"Parameter {name} must be an integer") from exc

        if "min" in schema and number < int(schema["min"]):
            raise ConfigError(f"Parameter {name} must be >= {schema['min']}")
        if "max" in schema and number > int(schema["max"]):
            raise ConfigError(f"Parameter {name} must be <= {schema['max']}")
        return str(number)

    if kind == "choice":
        choices = [str(choice) for choice in schema.get("choices", [])]
        value = str(value)
        if value not in choices:
            raise ConfigError(f"Parameter {name} must be one of: {', '.join(choices)}")
        return shlex.quote(value)

    if kind == "text":
        value = str(value).strip()
        pattern = schema.get("pattern")
        if pattern and not re.match(str(pattern), value):
            raise ConfigError(f"Parameter {name} has invalid format")
        return shlex.quote(value)

    raise ConfigError(f"Unsupported parameter type for {name}: {kind}")
