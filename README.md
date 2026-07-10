# rem-ctrl

Local Dockerized FastAPI + Fabric web UI for running predefined SSH commands on remote servers.

## Quick start

```bash
cd /home/msamadi/rem-ctrl
cp config/servers.example.yml config/servers.yml
docker compose up --build
```

Open:

```text
http://127.0.0.1:8088
```

## SSH keys

The compose file mounts your local `~/.ssh` into the container as read-only:

```yaml
- /home/msamadi/.ssh:/host_ssh:ro
```

At container startup, keys are copied into `/home/app/.ssh` and permissions are normalized to `700` for directories and `600` for files. Paramiko/Fabric then automatically tries standard key names such as `id_rsa`, `id_ed25519`, and keys configured in your SSH files.

Make sure the server is already present in `~/.ssh/known_hosts`. The simplest way is to SSH from the host once:

```bash
ssh root@your-server
```

## Commands

Commands are intentionally configured in `config/servers.yml` instead of being entered freely in the browser. This keeps the UI useful without exposing a general-purpose remote shell.

`docker-compose.yml` bind-mounts both `./config` and `./app` into the container. You can edit command definitions in `config/servers.yml` and run a command again without rebuilding the image; the backend reloads the YAML on every request.

Use `category` to place a command into a UI section:

```yaml
category: restarts
```

Supported category ids in the current UI:

- `restarts`
- `logs`
- `ssh`
- `install`
- `other`

To add another managed service, edit `service_choices` in `config/servers.yml`:

```yaml
service_choices: &service_choices
  - httpd
  - nginx
  - mysql
  - redis
```

The four service actions (`status`, `restart`, `stop`, `start`) use that same list.

The SSH key form uses a free-text `target_user` field, so you can type any existing remote Linux user.

To add a new UI section, add a category id to `categoryOrder` in `app/static/app.js`, then use that id in a command's `category`.

Each command can define parameters. Supported parameter types in this scaffold:

- `int`
- `text`
- `choice`

Text parameters are shell-quoted before substitution. Integer parameters are bounded by `min` and `max` when configured.

## One-time server

All server connections are one-time. Enter:

- SSH user
- IP address or DNS name
- SSH port

Click `Use one-time`, then run any command button. The server is sent only with that request and is not saved to `config/servers.yml`.

## Notes

This is a local admin scaffold. Before exposing it beyond `127.0.0.1`, add authentication, CSRF protection, audit logging, and tighter per-command authorization.
