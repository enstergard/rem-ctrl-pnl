from __future__ import annotations

import codecs
import json
import os
import select
import shlex
import signal
import subprocess
from pathlib import Path, PurePosixPath
import stat
import shutil
from tempfile import NamedTemporaryFile, TemporaryDirectory
import time
from collections.abc import Generator
from typing import Any

from fabric import Connection
from paramiko.ssh_exception import AuthenticationException, BadAuthenticationType, PartialAuthentication, SSHException

from app.config import AppConfig, Command, Server, command_payload, render_command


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
        forward_agent=False,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )

    try:
        result = connection.run(command_payload(rendered, command.script), hide=True, warn=True, pty=command.pty)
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
            forward_agent=False,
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
        channel.exec_command(command_payload(rendered, command.script))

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
        forward_agent=False,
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
        forward_agent=False,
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


def open_remote_download(config: AppConfig, server: Server, remote_path: str):
    connection = _open_connection(config, server)
    try:
        sftp = connection.sftp()
        sftp.get_channel().settimeout(30)
        normalized = _normalize_remote_path(remote_path)
        attrs = sftp.stat(normalized)
        if not stat.S_ISREG(attrs.st_mode or 0):
            raise ValueError(f"Remote path is not a regular file: {normalized}")
        handle = sftp.open(normalized, "rb")
        size = handle.stat().st_size
        if size is None or size < 0:
            raise OSError("SFTP server did not report the file size")
        return connection, handle, size, PurePosixPath(normalized).name or "download"
    except BaseException:
        connection.close()
        raise


def iter_remote_download(handle, size: int) -> Generator[bytes, None, None]:
    # Prefetch a bounded window of SFTP reads to avoid one round trip per 32 KiB.
    window = 1024 * 1024
    for offset in range(0, size, window):
        length = min(window, size - offset)
        block = next(handle.readv([(offset, length)], max_concurrent_prefetch_requests=32))
        if len(block) != length:
            raise RuntimeError("Remote file was truncated during download")
        yield block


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


def transfer_remote_paths(
    config: AppConfig,
    source: Server,
    dest: Server,
    remote_paths: list[str],
    dest_dir: str,
    overwrite: bool = False,
) -> Generator[str, None, None]:
    """NDJSON events keep SSH/process errors inside the response stream."""
    try:
        yield _transfer_event("log", message="[connect] Проверяю способ передачи через локальную панель...\n")
        if not remote_paths:
            raise ValueError("Не выбраны файлы для передачи")
        dest_dir = _normalize_remote_path(dest_dir)
        paths = list(dict.fromkeys(_normalize_remote_path(path) for path in remote_paths))
        for path in paths:
            if not PurePosixPath(path).name or ".." in PurePosixPath(path).parts:
                raise ValueError(f"Выберите файл или каталог, отличный от корня: {path}")
            if (source.host, source.port, source.user) == (dest.host, dest.port, dest.user):
                target = PurePosixPath(_join_remote_path(dest_dir, PurePosixPath(path).name))
                if target == PurePosixPath(path) or PurePosixPath(path) in target.parents:
                    raise ValueError("Нельзя копировать каталог или файл в самого себя")

        use_rsync = _rsync_available(config, source, dest)
        method = "rsync" if use_rsync else "SFTP"
        yield _transfer_event("log", message=f"[method] {method}: источник -> временная копия в контейнере на вашем ПК -> приёмник\n")
        for path in paths:
            iterator = (
                _rsync_one(config, source, dest, path, dest_dir, overwrite)
                if use_rsync else _sftp_fallback_one(config, source, dest, path, dest_dir, overwrite)
            )
            try:
                for message in iterator:
                    yield _transfer_event("log", message=message) if message else _transfer_event("heartbeat")
            finally:
                iterator.close()
        yield _transfer_event("result", ok=True, message="Передача завершена")
    except Exception as exc:
        yield _transfer_event("error", message=str(exc))
        yield _transfer_event("result", ok=False, message="Передача завершилась с ошибкой")


def _transfer_event(kind: str, **values: Any) -> str:
    return json.dumps({"type": kind, **values}, ensure_ascii=False) + "\n"


def _rsync_available(config: AppConfig, source: Server, dest: Server) -> bool:
    """rsync needs its binary on both ends; probe each via SSH."""
    if not shutil.which("rsync") or not shutil.which("ssh"):
        return False
    if any(_ssh_password(server) for server in (source, dest)) and not shutil.which("sshpass"):
        return False
    if any(server.connect_kwargs.get("pkey") or server.connect_kwargs.get("passphrase") for server in (source, dest)):
        return False
    for server in (source, dest):
        connection = _open_connection(config, server)
        try:
            result = connection.run("command -v rsync >/dev/null 2>&1", hide=True, warn=True)
            if not result.ok:
                return False
        finally:
            connection.close()
    return True


def _rsync_one(
    config: AppConfig,
    source: Server,
    dest: Server,
    remote_path: str,
    dest_dir: str,
    overwrite: bool,
) -> Generator[str, None, None]:
    """rsync cannot copy remote -> remote directly ("source and destination
    cannot both be remote"), so it runs in two hops through a temp dir in the
    container: source -> staging, then staging -> dest."""
    name = PurePosixPath(remote_path).name
    dest_dir_norm = _normalize_remote_path(dest_dir)
    with TemporaryDirectory(prefix="rem-ctrl-rsync-") as staging:
        pull = [
            "rsync", "-avzP", "--protect-args",
            "-e", _rsync_ssh_command(config, source),
            "--", f"{_rsync_host(source)}:{remote_path}", f"{staging}/",
        ]
        yield f"[pull] {_rsync_host(source)}:{remote_path} -> панель\n"
        pull_code = yield from _run_rsync_process(pull, password=_ssh_password(source))
        if pull_code != 0:
            raise RuntimeError(f"Не удалось скачать {remote_path}: rsync exit {pull_code}")

        dest_conn = _open_connection(config, dest)
        try:
            _mkdir_remote_recursive(dest_conn.sftp(), dest_dir_norm)
        finally:
            dest_conn.close()

        push = ["rsync", "-avzP", "--protect-args", "-e", _rsync_ssh_command(config, dest)]
        if not overwrite:
            push.append("--ignore-existing")
        push += ["--", f"{staging}/{name}", f"{_rsync_host(dest)}:{dest_dir_norm}/"]
        yield f"[push] панель -> {_rsync_host(dest)}:{_join_remote_path(dest_dir_norm, name)}\n"
        push_code = yield from _run_rsync_process(push, password=_ssh_password(dest))
        if push_code != 0:
            raise RuntimeError(f"Не удалось отправить {name}: rsync exit {push_code}")
        yield f"[done] {name}\n"


def _sftp_fallback_one(
    config: AppConfig,
    source: Server,
    dest: Server,
    remote_path: str,
    dest_dir: str,
    overwrite: bool,
) -> Generator[str, None, None]:
    """Relay files and directory trees through a local temporary file."""
    filename = PurePosixPath(remote_path).name
    target = _join_remote_path(dest_dir, filename)
    yield f"[fallback] rsync недоступен, передача через панель (SFTP): {remote_path}\n"

    source_conn = _open_connection(config, source)
    dest_conn = None
    try:
        dest_conn = _open_connection(config, dest)
        source_sftp = source_conn.sftp()
        dest_sftp = dest_conn.sftp()
        _mkdir_remote_recursive(dest_sftp, dest_dir)
        with TemporaryDirectory(prefix="rem-ctrl-sftp-") as staging:
            yield from _copy_sftp_entry(source_sftp, dest_sftp, remote_path, target, overwrite, staging)
    finally:
        source_conn.close()
        if dest_conn is not None:
            dest_conn.close()


def _copy_sftp_entry(
    source: Any, dest: Any, remote_path: str, target: str, overwrite: bool, staging: str,
) -> Generator[str, None, None]:
    attrs = source.lstat(remote_path)
    try:
        existing = dest.lstat(target)
    except FileNotFoundError:
        existing = None

    if stat.S_ISDIR(attrs.st_mode):
        if existing is None:
            dest.mkdir(target)
        elif not stat.S_ISDIR(existing.st_mode):
            raise ValueError(f"Путь назначения не является каталогом: {target}")
        yield f"[mkdir] {target}\n"
        for entry in source.listdir_attr(remote_path):
            yield from _copy_sftp_entry(
                source, dest, _join_remote_path(remote_path, entry.filename),
                _join_remote_path(target, entry.filename), overwrite, staging,
            )
    else:
        if existing is not None and not overwrite:
            yield f"[skip] {target} (существует, перезапись отключена)\n"
            return
        if existing is not None and stat.S_ISDIR(existing.st_mode):
            raise ValueError(f"Нельзя заменить каталог файлом: {target}")
        if stat.S_ISLNK(attrs.st_mode):
            if existing is not None:
                dest.remove(target)
            dest.symlink(source.readlink(remote_path), target)
            yield f"[done] {target} (символическая ссылка)\n"
            return
        if not stat.S_ISREG(attrs.st_mode):
            raise ValueError(f"Передача специального файла не поддерживается: {remote_path}")
        local_path = str(Path(staging) / "data")
        size = int(attrs.st_size or 0)
        # Chunked I/O yields progress during each hop without keeping the file in RAM.
        for reading, sftp, path in ((True, source, remote_path), (False, dest, target)):
            yield f"[{'get' if reading else 'put'}] {path} ({format_size(size)})\n"
            if not reading and existing is not None and stat.S_ISLNK(existing.st_mode):
                dest.remove(target)
            with sftp.open(path, "rb" if reading else "wb") as remote:
                with open(local_path, "wb" if reading else "rb") as local:
                    reader, writer = (remote, local) if reading else (local, remote)
                    transferred = 0
                    last_update = time.monotonic()
                    while chunk := reader.read(256 * 1024):
                        writer.write(chunk)
                        transferred += len(chunk)
                        if time.monotonic() - last_update >= 0.5:
                            yield f"[progress] {path}: {format_size(transferred)} / {format_size(size)}\n"
                            last_update = time.monotonic()
        os.remove(local_path)
        yield f"[done] {target} ({format_size(size)})\n"
    dest.chmod(target, stat.S_IMODE(attrs.st_mode))
    if attrs.st_atime is not None and attrs.st_mtime is not None:
        dest.utime(target, (attrs.st_atime, attrs.st_mtime))


def _rsync_ssh_command(config: AppConfig, server: Server) -> str:
    options = [
        "ssh", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
        "-o", "ForwardAgent=no",
        "-o", f"ConnectTimeout={config.connect_timeout}", "-o", "ConnectionAttempts=1",
        "-o", "NumberOfPasswordPrompts=1", "-o", "ServerAliveInterval=15",
        "-o", "ServerAliveCountMax=3", "-o", f"BatchMode={'no' if _ssh_password(server) else 'yes'}",
        "-p", str(server.port),
    ]
    # OpenSSH expands ~ via passwd (/root), while Paramiko uses HOME (/home/app).
    # Pass the same config and identity paths explicitly to both SSH implementations.
    ssh_dir = Path.home() / ".ssh"
    if (ssh_dir / "config").is_file():
        options += ["-F", str(ssh_dir / "config")]
    connection = Connection(host=server.host, user=server.user, port=server.port, connect_kwargs=server.connect_kwargs)
    identities = connection.connect_kwargs.get("key_filename") or []
    if isinstance(identities, (str, Path)):
        identities = [identities]
    identities = [Path(identity).expanduser() for identity in identities]
    identities += [ssh_dir / name for name in ("id_rsa", "id_ed25519", "id_ecdsa", "id_dsa") if (ssh_dir / name).is_file()]
    for identity in dict.fromkeys(identities):
        options += ["-i", str(identity)]
    return shlex.join(options)


def _ssh_password(server: Server) -> str | None:
    password = (server.connect_kwargs or {}).get("password")
    return str(password) if password else None


def _rsync_host(server: Server) -> str:
    host = f"[{server.host}]" if ":" in server.host and not server.host.startswith("[") else server.host
    return f"{server.user}@{host}"


def _run_rsync_process(cmd: list[str], password: str | None = None) -> Generator[str, None, int]:
    env = os.environ.copy()
    if password:
        env["SSHPASS"] = password
        cmd = ["sshpass", "-e", *cmd]

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        env=env,
        start_new_session=True,
    )
    try:
        assert proc.stdout is not None
        decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        while True:
            ready, _, _ = select.select([proc.stdout], [], [], 0.5)
            if not ready:
                yield ""
                continue
            chunk = os.read(proc.stdout.fileno(), 8192)
            if not chunk:
                break
            yield decoder.decode(chunk).replace("\r", "\n")
        tail = decoder.decode(b"", final=True)
        if tail:
            yield tail
        code = proc.wait()
        if code != 0:
            yield f"\n[error] rsync exited with code {code}\n"
        return code
    finally:
        if proc.poll() is None:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
        if proc.stdout is not None:
            proc.stdout.close()


def format_size(size: float) -> str:
    value = float(size)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return f"{value:.1f} {unit}" if unit != "B" else f"{int(value)} B"
        value /= 1024
    return f"{value:.1f} TB"


def _open_connection(config: AppConfig, server: Server) -> Connection:
    connection = Connection(
        host=server.host,
        user=server.user,
        port=server.port,
        forward_agent=False,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )
    try:
        connection.open()
    except Exception:
        connection.close()
        raise
    return connection


def _mkdir_remote_recursive(sftp: Any, remote_path: str) -> None:
    try:
        attrs = sftp.stat(remote_path)
    except FileNotFoundError:
        parent = str(PurePosixPath(remote_path).parent)
        if parent != remote_path:
            _mkdir_remote_recursive(sftp, parent)
        sftp.mkdir(remote_path)
    else:
        if not stat.S_ISDIR(attrs.st_mode):
            raise NotADirectoryError(f"Путь назначения не является каталогом: {remote_path}")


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
