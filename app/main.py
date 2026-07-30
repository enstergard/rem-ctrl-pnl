from __future__ import annotations

import asyncio
import json
import os
from typing import Any

from fabric import Connection
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.responses import HTMLResponse
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from app.config import AppConfig, ConfigError, Server, load_config, public_config
from app.ssh_runner import (
    PasswordRequiredError,
    chmod_remote_path,
    delete_remote_path,
    download_remote_file,
    download_remote_path,
    list_remote_dir,
    read_remote_text_file,
    run_remote_command,
    stream_remote_command,
    test_remote_connection,
    write_remote_text_file,
)
from app.transfer_modx import stream_modx_transfer


app = FastAPI(title="rem-ctrl", version="0.1.0")
app.mount("/static", StaticFiles(directory="app/static"), name="static")
templates = Jinja2Templates(directory="app/templates")


class OneTimeServer(BaseModel):
    host: str = Field(min_length=1, max_length=255)
    user: str = Field(min_length=1, max_length=64)
    port: int = Field(default=22, ge=1, le=65535)
    password: str | None = Field(default=None, max_length=4096)


class RunRequest(BaseModel):
    server_id: str | None = Field(default=None, min_length=1)
    one_time_server: OneTimeServer | None = None
    command_id: str = Field(min_length=1)
    params: dict[str, Any] = Field(default_factory=dict)


class SftpRequest(BaseModel):
    server_id: str | None = Field(default=None, min_length=1)
    one_time_server: OneTimeServer | None = None
    path: str = Field(default="/", min_length=1, max_length=4096)


class SftpWriteRequest(SftpRequest):
    content: str = Field(max_length=1_048_576)


class SftpChmodRequest(SftpRequest):
    mode: str = Field(min_length=3, max_length=4, pattern="^[0-7]{3,4}$")


class ModxDb(BaseModel):
    host: str = Field(default="localhost", min_length=1, max_length=255)
    name: str = Field(min_length=1, max_length=128)
    user: str = Field(min_length=1, max_length=128)
    password: str = Field(default="", max_length=4096)


class ModxTransferRequest(BaseModel):
    source_domain: str = Field(min_length=1, max_length=255)
    target_domain: str = Field(min_length=1, max_length=255)
    source_path: str = Field(min_length=1, max_length=4096)
    target_path: str = Field(min_length=1, max_length=4096)
    prod: OneTimeServer
    dev: OneTimeServer
    prod_db: ModxDb
    dev_db: ModxDb


@app.get("/", response_class=HTMLResponse)
async def index(request: Request) -> HTMLResponse:
    response = templates.TemplateResponse("index.html", {"request": request})
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/state")
async def state() -> dict[str, Any]:
    try:
        config = load_config()
        return public_config(config)
    except ConfigError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/connect/test")
async def test_connection(payload: OneTimeServer) -> dict[str, Any]:
    try:
        config = load_config()
        server = _one_time_server(payload)
        return await run_in_threadpool(
            test_remote_connection,
            config,
            server,
            bool(payload.password),
        )
    except PasswordRequiredError as exc:
        return {
            "ok": False,
            "password_required": True,
            "detail": "Ключ не подошел или сервер запросил пароль",
            "error": str(exc),
        }
    except Exception as exc:
        return {
            "ok": False,
            "password_required": False,
            "detail": str(exc),
        }


@app.post("/api/run")
async def run_command(payload: RunRequest) -> dict[str, Any]:
    try:
        config = load_config()
        server = _resolve_server(config, payload)
        command = config.command_by_id(payload.command_id)
        return await run_in_threadpool(
            run_remote_command,
            config,
            server,
            command,
            payload.params,
        )
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/stream")
async def stream_command(payload: RunRequest) -> StreamingResponse:
    try:
        config = load_config()
        server = _resolve_server(config, payload)
        command = config.command_by_id(payload.command_id)
        return StreamingResponse(
            stream_remote_command(config, server, command, payload.params),
            media_type="text/plain; charset=utf-8",
        )
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/download")
async def download_command(payload: RunRequest) -> FileResponse:
    try:
        config = load_config()
        server = _resolve_server(config, payload)
        command = config.command_by_id(payload.command_id)
        local_path, filename = await run_in_threadpool(
            download_remote_file,
            config,
            server,
            command,
        )
        download_name = f"{server.host}-{command.service or 'log'}-{command.log_type or filename}"
        if "." not in filename:
            download_name = f"{download_name}.log"
        else:
            download_name = f"{download_name}-{filename}"
        return FileResponse(
            local_path,
            filename=download_name,
            media_type="application/octet-stream",
            background=BackgroundTask(_remove_file, local_path),
        )
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/sftp/list")
async def sftp_list(payload: SftpRequest) -> dict[str, Any]:
    try:
        config = load_config()
        server = _resolve_sftp_server(config, payload)
        return await run_in_threadpool(list_remote_dir, config, server, payload.path)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/sftp/download")
async def sftp_download(payload: SftpRequest) -> FileResponse:
    try:
        config = load_config()
        server = _resolve_sftp_server(config, payload)
        local_path, filename = await run_in_threadpool(download_remote_path, config, server, payload.path)
        return FileResponse(
            local_path,
            filename=f"{server.host}-{filename}",
            media_type="application/octet-stream",
            background=BackgroundTask(_remove_file, local_path),
        )
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/sftp/read")
async def sftp_read(payload: SftpRequest) -> dict[str, Any]:
    try:
        config = load_config()
        server = _resolve_sftp_server(config, payload)
        return await run_in_threadpool(read_remote_text_file, config, server, payload.path)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/sftp/write")
async def sftp_write(payload: SftpWriteRequest) -> dict[str, Any]:
    try:
        config = load_config()
        server = _resolve_sftp_server(config, payload)
        return await run_in_threadpool(write_remote_text_file, config, server, payload.path, payload.content)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/sftp/delete")
async def sftp_delete(payload: SftpRequest) -> dict[str, Any]:
    try:
        config = load_config()
        server = _resolve_sftp_server(config, payload)
        return await run_in_threadpool(delete_remote_path, config, server, payload.path)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/sftp/chmod")
async def sftp_chmod(payload: SftpChmodRequest) -> dict[str, Any]:
    try:
        config = load_config()
        server = _resolve_sftp_server(config, payload)
        return await run_in_threadpool(chmod_remote_path, config, server, payload.path, payload.mode)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/transfer/modx")
async def transfer_modx(payload: ModxTransferRequest) -> StreamingResponse:
    try:
        config = load_config()
        return StreamingResponse(
            stream_modx_transfer(config, payload.model_dump()),
            media_type="text/plain; charset=utf-8",
        )
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.websocket("/ws/ssh-terminal")
async def ssh_terminal(
    websocket: WebSocket,
    host: str,
    user: str,
    port: int = 22,
    command: str = "htop",
    password: str | None = None,
) -> None:
    await websocket.accept()

    if command not in {"htop", "shell"}:
        await websocket.send_text("Command is not allowed\r\n")
        await websocket.close()
        return

    config = load_config()
    server = Server(
        id="terminal",
        name=f"{user}@{host}",
        host=host,
        user=user,
        port=port,
        connect_kwargs={"look_for_keys": True, **({"password": password} if password else {})},
    )
    connection: Connection | None = None
    channel = None

    try:
        connection = Connection(
            host=server.host,
            user=server.user,
            port=server.port,
            connect_timeout=config.connect_timeout,
            connect_kwargs=server.connect_kwargs,
        )
        await asyncio.to_thread(connection.open)
        transport = connection.client.get_transport()
        if transport is None:
            await websocket.send_text("SSH transport is not available\r\n")
            return

        channel = transport.open_session()
        channel.get_pty(term="xterm-256color", width=120, height=34)
        if command == "shell":
            channel.invoke_shell()
        else:
            channel.exec_command(command)

        async def read_channel() -> None:
            while channel and not channel.closed:
                sent = False
                if channel.recv_ready():
                    data = channel.recv(8192).decode("utf-8", errors="replace")
                    await websocket.send_text(data)
                    sent = True
                if channel.recv_stderr_ready():
                    data = channel.recv_stderr(8192).decode("utf-8", errors="replace")
                    await websocket.send_text(data)
                    sent = True
                if channel.exit_status_ready():
                    while channel.recv_ready():
                        data = channel.recv(8192).decode("utf-8", errors="replace")
                        await websocket.send_text(data)
                    return
                if not sent:
                    await asyncio.sleep(0.03)

        reader = asyncio.create_task(read_channel())
        try:
            while True:
                raw = await websocket.receive_text()
                try:
                    message = json.loads(raw)
                except json.JSONDecodeError:
                    message = {"type": "input", "data": raw}

                if message.get("type") == "resize":
                    cols = int(message.get("cols") or 120)
                    rows = int(message.get("rows") or 34)
                    channel.resize_pty(width=cols, height=rows)
                elif message.get("type") == "input":
                    channel.send(str(message.get("data") or ""))
        except WebSocketDisconnect:
            pass
        finally:
            reader.cancel()
    except Exception as exc:
        await websocket.send_text(f"\r\n[error] {exc}\r\n")
    finally:
        if channel is not None:
            channel.close()
        if connection is not None:
            connection.close()
        try:
            await websocket.close()
        except RuntimeError:
            pass


def _resolve_server(config: AppConfig, payload: RunRequest) -> Server:
    if payload.one_time_server and payload.server_id:
        raise ConfigError("Use either saved server_id or one_time_server, not both")

    if payload.one_time_server:
        return _one_time_server(payload.one_time_server)

    if payload.server_id:
        return config.server_by_id(payload.server_id)

    raise ConfigError("Choose a saved server or provide one_time_server")


def _one_time_server(server: OneTimeServer) -> Server:
    connect_kwargs: dict[str, Any] = {"look_for_keys": True}
    if server.password:
        connect_kwargs["password"] = server.password

    return Server(
        id="one-time",
        name=f"{server.user}@{server.host}",
        host=server.host,
        user=server.user,
        port=server.port,
        connect_kwargs=connect_kwargs,
    )


def _resolve_sftp_server(config: AppConfig, payload: SftpRequest) -> Server:
    run_payload = RunRequest(
        server_id=payload.server_id,
        one_time_server=payload.one_time_server,
        command_id="sftp",
    )
    return _resolve_server(config, run_payload)


def _remove_file(path: str) -> None:
    try:
        os.remove(path)
    except FileNotFoundError:
        pass
