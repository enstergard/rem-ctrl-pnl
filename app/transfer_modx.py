from __future__ import annotations

import os
import shlex
import tempfile
import time
from collections.abc import Generator
from pathlib import Path, PurePosixPath
from typing import Any

from fabric import Connection

from app.config import AppConfig, Server


TEXT_COLUMN_TYPES = (
    "char",
    "varchar",
    "tinytext",
    "text",
    "mediumtext",
    "longtext",
)


def stream_modx_transfer(config: AppConfig, payload: dict[str, Any]) -> Generator[str, None, None]:
    started = time.monotonic()
    local_files: list[str] = []
    prod = _server_from_payload(payload["prod"])
    dev = _server_from_payload(payload["dev"])

    source_domain = _required(payload, "source_domain")
    target_domain = _required(payload, "target_domain")
    source_path = _normalize_path(_required(payload, "source_path"))
    target_path = _normalize_path(_required(payload, "target_path"))
    prod_db = payload["prod_db"]
    dev_db = payload["dev_db"]

    stamp = time.strftime("%Y%m%d-%H%M%S")
    safe_domain = "".join(char if char.isalnum() or char in ".-" else "-" for char in source_domain)
    remote_archive = f"/tmp/rem-ctrl-modx-{safe_domain}-{stamp}.tar.gz"
    remote_dump = f"/tmp/rem-ctrl-modx-{safe_domain}-{stamp}.sql"

    prod_conn: Connection | None = None
    dev_conn: Connection | None = None

    try:
        yield _line("Подключаюсь к prod")
        prod_conn = _open_connection(config, prod)
        yield _line("Подключаюсь к dev")
        dev_conn = _open_connection(config, dev)

        yield _line("Проверяю исходный ModX путь")
        _run(prod_conn, f"test -d {_q(source_path)} && test -f {_q(_join(source_path, 'config.core.php'))}")

        yield _line("Создаю архив файлов на prod")
        source_parent = str(PurePosixPath(source_path).parent)
        source_name = PurePosixPath(source_path).name
        _run(
            prod_conn,
            f"tar -C {_q(source_parent)} -czf {_q(remote_archive)} {_q(source_name)}",
        )

        yield _line("Создаю дамп базы на prod")
        _run(
            prod_conn,
            f"{_mysql_env(prod_db)} mysqldump {_mysql_args(prod_db)} --single-transaction --quick --default-character-set=utf8mb4 {_q(prod_db['name'])} > {_q(remote_dump)}",
        )

        with tempfile.NamedTemporaryFile(delete=False, suffix=".tar.gz") as archive_handle:
            local_archive = archive_handle.name
        with tempfile.NamedTemporaryFile(delete=False, suffix=".sql") as dump_handle:
            local_dump = dump_handle.name
        local_files.extend([local_archive, local_dump])

        yield _line("Скачиваю архив и дамп на локальную панель")
        prod_sftp = prod_conn.sftp()
        prod_sftp.get(remote_archive, local_archive)
        prod_sftp.get(remote_dump, local_dump)

        dev_archive = f"/tmp/{Path(local_archive).name}"
        dev_dump = f"/tmp/{Path(local_dump).name}"
        yield _line("Загружаю архив и дамп на dev")
        dev_sftp = dev_conn.sftp()
        dev_sftp.put(local_archive, dev_archive)
        dev_sftp.put(local_dump, dev_dump)

        yield _line("Распаковываю файлы на dev")
        _run(dev_conn, f"mkdir -p {_q(target_path)}")
        _run(dev_conn, f"tar -xzf {_q(dev_archive)} -C {_q(target_path)} --strip-components=1")

        yield _line("Создаю целевую БД, если ее еще нет")
        _run(
            dev_conn,
            f"{_mysql_env(dev_db)} mysql {_mysql_args(dev_db)} -e {_q('CREATE DATABASE IF NOT EXISTS `' + _escape_mysql_identifier(dev_db['name']) + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;')}",
        )

        yield _line("Импортирую дамп в dev БД")
        _run(
            dev_conn,
            f"{_mysql_env(dev_db)} mysql {_mysql_args(dev_db)} {_q(dev_db['name'])} < {_q(dev_dump)}",
        )

        yield _line("Правлю ModX config.core.php и core/config/config.inc.php")
        _rewrite_modx_configs(dev_conn, target_path, source_path, target_path, dev_db)

        yield _line("Меняю домен в dev БД")
        _replace_in_database(dev_conn, dev_db, source_domain, target_domain)

        yield _line("Меняю старый путь на новый в dev БД")
        _replace_in_database(dev_conn, dev_db, source_path, target_path)

        yield _line("Очищаю кеш ModX на dev")
        _run(dev_conn, f"rm -rf {_q(_join(target_path, 'core/cache'))}/*", warn=True)

        yield _line("Убираю временные файлы")
        _run(prod_conn, f"rm -f {_q(remote_archive)} {_q(remote_dump)}", warn=True)
        _run(dev_conn, f"rm -f {_q(dev_archive)} {_q(dev_dump)}", warn=True)

        duration = round(time.monotonic() - started, 2)
        yield _line(f"Готово за {duration}s")
    except GeneratorExit:
        raise
    except Exception as exc:
        yield _line(f"[error] {exc}")
    finally:
        for local_file in local_files:
            try:
                os.remove(local_file)
            except FileNotFoundError:
                pass
        if prod_conn is not None:
            prod_conn.close()
        if dev_conn is not None:
            dev_conn.close()


def _server_from_payload(raw: dict[str, Any]) -> Server:
    connect_kwargs: dict[str, Any] = {"look_for_keys": True}
    if raw.get("password"):
        connect_kwargs["password"] = str(raw["password"])

    return Server(
        id="modx-transfer",
        name=f"{raw['user']}@{raw['host']}",
        host=str(raw["host"]),
        user=str(raw["user"]),
        port=int(raw.get("port") or 22),
        connect_kwargs=connect_kwargs,
    )


def _open_connection(config: AppConfig, server: Server) -> Connection:
    connection = Connection(
        host=server.host,
        user=server.user,
        port=server.port,
        forward_agent=False,
        connect_timeout=config.connect_timeout,
        connect_kwargs=server.connect_kwargs,
    )
    connection.open()
    return connection


def _run(connection: Connection, command: str, warn: bool = False) -> str:
    result = connection.run(command, hide=True, warn=warn)
    if result.stderr:
        return result.stderr
    return result.stdout


def _rewrite_modx_configs(
    connection: Connection,
    target_path: str,
    old_path: str,
    new_path: str,
    db: dict[str, str],
) -> None:
    files = [
        _join(target_path, "config.core.php"),
        _join(target_path, "manager/config.core.php"),
        _join(target_path, "connectors/config.core.php"),
        _join(target_path, "core/config/config.inc.php"),
    ]
    for path in files:
        _run(
            connection,
            f"test -f {_q(path)} && php -r '[$f,$old,$new]=[$argv[1],$argv[2],$argv[3]]; file_put_contents($f, str_replace($old, $new, file_get_contents($f)));' {_q(path)} {_q(old_path)} {_q(new_path)} || true",
            warn=True,
        )

    config_inc = _join(target_path, "core/config/config.inc.php")
    php = """
$f=$argv[1];
$values=[
  'database_server'=>$argv[2],
  'database_user'=>$argv[3],
  'database_password'=>$argv[4],
  'dbase'=>$argv[5],
];
$s=file_get_contents($f);
foreach ($values as $key=>$value) {
  $replacement="$".$key." = '".str_replace("'", "\\\\'", $value)."';";
  $s=preg_replace_callback("/\\\\$".$key."\\\\s*=\\\\s*'[^']*';/", function() use ($replacement) { return $replacement; }, $s);
}
file_put_contents($f,$s);
"""
    _run(
        connection,
        f"test -f {_q(config_inc)} && php -r {_q(php)} {_q(config_inc)} {_q(db['host'])} {_q(db['user'])} {_q(db['password'])} {_q(db['name'])} || true",
        warn=True,
    )


def _replace_in_database(connection: Connection, db: dict[str, str], old: str, new: str) -> None:
    if not old or old == new:
        return

    sql = f"""
SET SESSION group_concat_max_len = 1000000;
SELECT COALESCE(GROUP_CONCAT(CONCAT(
  'UPDATE `', TABLE_NAME, '` SET `', COLUMN_NAME, '` = REPLACE(`', COLUMN_NAME, '`, { _sql_literal(old) }, { _sql_literal(new) }) WHERE `', COLUMN_NAME, '` LIKE { _sql_literal('%' + old + '%') };'
) SEPARATOR ' '), '')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = { _sql_literal(db['name']) }
  AND DATA_TYPE IN ({ ', '.join(_sql_literal(item) for item in TEXT_COLUMN_TYPES) });
"""
    remote_sql = f"/tmp/rem-ctrl-modx-replace-{int(time.time())}.sql"
    remote_updates = f"/tmp/rem-ctrl-modx-updates-{int(time.time())}.sql"
    connection.run(f"cat > {_q(remote_sql)} <<'SQL'\n{sql}\nSQL", hide=True)
    _run(
        connection,
        f"{_mysql_env(db)} mysql {_mysql_args(db)} -N -B < {_q(remote_sql)} > {_q(remote_updates)}",
    )
    _run(
        connection,
        f"test -s {_q(remote_updates)} && {_mysql_env(db)} mysql {_mysql_args(db)} {_q_db(db['name'])} < {_q(remote_updates)} || true",
        warn=True,
    )
    _run(connection, f"rm -f {_q(remote_sql)} {_q(remote_updates)}", warn=True)


def _mysql_env(db: dict[str, str]) -> str:
    return f"MYSQL_PWD={_q(str(db.get('password') or ''))}"


def _mysql_args(db: dict[str, str]) -> str:
    return " ".join(
        [
            "-h",
            _q(str(db.get("host") or "localhost")),
            "-u",
            _q(str(db["user"])),
        ]
    )


def _required(payload: dict[str, Any], key: str) -> str:
    value = str(payload.get(key) or "").strip()
    if not value:
        raise ValueError(f"Missing required field: {key}")
    return value


def _normalize_path(path: str) -> str:
    normalized = str(PurePosixPath(path))
    return normalized if normalized.startswith("/") else f"/{normalized}"


def _join(parent: str, child: str) -> str:
    return str(PurePosixPath(parent) / child)


def _q(value: str) -> str:
    return shlex.quote(str(value))


def _q_db(value: str) -> str:
    return _q(str(value))


def _sql_literal(value: str) -> str:
    return "'" + str(value).replace("\\", "\\\\").replace("'", "''") + "'"


def _escape_mysql_identifier(value: str) -> str:
    return str(value).replace("`", "``")


def _line(message: str) -> str:
    return f"[modx-transfer] {message}\n"
