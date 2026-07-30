from __future__ import annotations

from pathlib import PurePosixPath
import stat
from tempfile import NamedTemporaryFile
import time
from collections.abc import Generator
from typing import Any

from fabric import Connection
from paramiko.ssh_exception import AuthenticationException, BadAuthenticationType, PartialAuthentication, SSHException

from app.config import AppConfig, Command, Server, render_command


MAX_TEXT_FILE_BYTES = 1024 * 1024


class PasswordRequiredError(Exception):
    pass


def run_remote_command(
    config: AppConfig,
    server: Server,
    command: Command,
    params: dict[str, Any],
) -> dict[str, Any]:
    rendered = render_command(command, params)
    started = time.monotonic()

    connection = Connection(
        host=server.host,
        user=server.user,
        port=server.port,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )

    try:
        result = connection.run(rendered, hide=True, warn=True, pty=command.pty)
    finally:
        connection.close()

    duration = round(time.monotonic() - started, 3)
    return {
        "ok": bool(result.ok),
        "exited": result.exited,
        "stdout": result.stdout,
        "stderr": result.stderr,
        "duration": duration,
        "command": rendered,
        "server": server.id,
    }


def stream_remote_command(
    config: AppConfig,
    server: Server,
    command: Command,
    params: dict[str, Any],
) -> Generator[str, None, None]:
    connection = None
    channel = None

    try:
        rendered = render_command(command, params)
        connection = Connection(
            host=server.host,
            user=server.user,
            port=server.port,
            connect_timeout=config.connect_timeout,
            connect_kwargs=server.connect_kwargs,
        )
        connection.open()
        transport = connection.client.get_transport()
        if transport is None:
            yield "[error] SSH transport is not available\n"
            return

        channel = transport.open_session()
        if command.pty:
            channel.get_pty()
        channel.exec_command(rendered)

        yield f"$ {rendered}\n\n"

        stderr_header_written = False
        while True:
            emitted = False

            if channel.recv_ready():
                yield channel.recv(4096).decode("utf-8", errors="replace")
                emitted = True

            if channel.recv_stderr_ready():
                if not stderr_header_written:
                    yield "\n[stderr]\n"
                    stderr_header_written = True
                yield channel.recv_stderr(4096).decode("utf-8", errors="replace")
                emitted = True

            if channel.exit_status_ready():
                while channel.recv_ready():
                    yield channel.recv(4096).decode("utf-8", errors="replace")
                while channel.recv_stderr_ready():
                    if not stderr_header_written:
                        yield "\n[stderr]\n"
                        stderr_header_written = True
                    yield channel.recv_stderr(4096).decode("utf-8", errors="replace")
                exited = channel.recv_exit_status()
                yield f"\n\n[exit {exited}]\n"
                return

            if not emitted:
                time.sleep(0.2)
    except GeneratorExit:
        raise
    except Exception as exc:
        yield f"\n[error] {exc}\n"
    finally:
        if channel is not None:
            channel.close()
        if connection is not None:
            connection.close()


def download_remote_file(
    config: AppConfig,
    server: Server,
    command: Command,
) -> tuple[str, str]:
    if not command.download_paths:
        raise ValueError("Command is not downloadable")

    connection = Connection(
        host=server.host,
        user=server.user,
        port=server.port,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )
    tried: list[str] = []

    try:
        connection.open()
        sftp = connection.sftp()
        for remote_path in command.download_paths:
            tried.append(remote_path)
            try:
                sftp.stat(remote_path)
                suffix = PurePosixPath(remote_path).name
                with NamedTemporaryFile(delete=False, prefix="rem-ctrl-", suffix=f"-{suffix}") as handle:
                    local_path = handle.name
                sftp.get(remote_path, local_path)
                return local_path, suffix
            except OSError:
                continue
    finally:
        connection.close()

    raise FileNotFoundError(f"Remote log file not found or not readable: {', '.join(tried)}")


def test_remote_connection(config: AppConfig, server: Server, password_was_provided: bool) -> dict[str, Any]:
    connection = Connection(
        host=server.host,
        user=server.user,
        port=server.port,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )

    try:
        connection.open()
        return {"ok": True, "password_required": False}
    except (AuthenticationException, BadAuthenticationType, PartialAuthentication) as exc:
        if not password_was_provided:
            raise PasswordRequiredError(str(exc)) from exc
        raise
    except SSHException as exc:
        if not password_was_provided and "authentication" in str(exc).lower():
            raise PasswordRequiredError(str(exc)) from exc
        raise
    finally:
        connection.close()


def list_remote_dir(config: AppConfig, server: Server, remote_path: str) -> dict[str, Any]:
    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        normalized = _normalize_remote_path(remote_path)
        entries = []
        for item in sftp.listdir_attr(normalized):
            mode = item.st_mode or 0
            is_dir = stat.S_ISDIR(mode)
            is_link = stat.S_ISLNK(mode)
            entries.append(
                {
                    "name": item.filename,
                    "path": _join_remote_path(normalized, item.filename),
                    "type": "dir" if is_dir else "link" if is_link else "file",
                    "size": int(item.st_size or 0),
                    "mtime": int(item.st_mtime or 0),
                    "mode": stat.filemode(mode),
                    "viewable": not is_dir and int(item.st_size or 0) <= MAX_TEXT_FILE_BYTES,
                }
            )

        entries.sort(key=lambda entry: (entry["type"] != "dir", entry["name"].lower()))
        return {"path": normalized, "parent": _parent_remote_path(normalized), "entries": entries}
    finally:
        connection.close()


def download_remote_path(config: AppConfig, server: Server, remote_path: str) -> tuple[str, str]:
    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        normalized = _normalize_remote_path(remote_path)
        attrs = sftp.stat(normalized)
        if stat.S_ISDIR(attrs.st_mode or 0):
            raise IsADirectoryError(f"Remote path is a directory: {normalized}")

        filename = PurePosixPath(normalized).name or "download"
        with NamedTemporaryFile(delete=False, prefix="rem-ctrl-", suffix=f"-{filename}") as handle:
            local_path = handle.name
        sftp.get(normalized, local_path)
        return local_path, filename
    finally:
        connection.close()


def read_remote_text_file(config: AppConfig, server: Server, remote_path: str) -> dict[str, Any]:
    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        normalized = _normalize_remote_path(remote_path)
        attrs = sftp.stat(normalized)
        size = int(attrs.st_size or 0)
        if stat.S_ISDIR(attrs.st_mode or 0):
            raise IsADirectoryError(f"Remote path is a directory: {normalized}")
        if size > MAX_TEXT_FILE_BYTES:
            raise ValueError(f"File is too large for editor: {size} bytes")

        with sftp.open(normalized, "rb") as handle:
            raw = handle.read(MAX_TEXT_FILE_BYTES + 1)
        if len(raw) > MAX_TEXT_FILE_BYTES:
            raise ValueError("File is too large for editor")

        content = raw.decode("utf-8", errors="replace")
        return {"path": normalized, "size": size, "content": content}
    finally:
        connection.close()


def write_remote_text_file(config: AppConfig, server: Server, remote_path: str, content: str) -> dict[str, Any]:
    encoded = content.encode("utf-8")
    if len(encoded) > MAX_TEXT_FILE_BYTES:
        raise ValueError(f"File is too large for editor: {len(encoded)} bytes")

    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        normalized = _normalize_remote_path(remote_path)
        with sftp.open(normalized, "wb") as handle:
            handle.write(encoded)
        return {"path": normalized, "size": len(encoded)}
    finally:
        connection.close()


def delete_remote_path(config: AppConfig, server: Server, remote_path: str) -> dict[str, Any]:
    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        normalized = _normalize_remote_path(remote_path)
        attrs = sftp.lstat(normalized)
        if stat.S_ISDIR(attrs.st_mode or 0):
            sftp.rmdir(normalized)
        else:
            sftp.remove(normalized)
        return {"path": normalized, "deleted": True}
    finally:
        connection.close()


def chmod_remote_path(config: AppConfig, server: Server, remote_path: str, mode: str) -> dict[str, Any]:
    normalized_mode = str(mode).strip()
    if not normalized_mode or len(normalized_mode) not in {3, 4} or any(char not in "01234567" for char in normalized_mode):
        raise ValueError("Mode must be octal, for example 644 or 0755")

    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        normalized = _normalize_remote_path(remote_path)
        numeric_mode = int(normalized_mode, 8)
        sftp.chmod(normalized, numeric_mode)
        attrs = sftp.lstat(normalized)
        return {"path": normalized, "mode": stat.filemode(attrs.st_mode or 0)}
    finally:
        connection.close()


def _open_connection(config: AppConfig, server: Server) -> Connection:
    connection = Connection(
        host=server.host,
        user=server.user,
        port=server.port,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )
    connection.open()
    return connection


def _normalize_remote_path(remote_path: str) -> str:
    path = str(PurePosixPath(remote_path or "/"))
    return path if path.startswith("/") else f"/{path}"


def _join_remote_path(parent: str, name: str) -> str:
    if parent == "/":
        return f"/{name}"
    return f"{parent.rstrip('/')}/{name}"


def _parent_remote_path(path: str) -> str:
    if path == "/":
        return "/"
    return str(PurePosixPath(path).parent) or "/"
