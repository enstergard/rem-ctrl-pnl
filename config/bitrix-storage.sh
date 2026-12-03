#!/usr/bin/env bash
set -euo pipefail

backend=${1:-}
case "$backend" in
    valkey) extension=redis; service_config=/etc/valkey/valkey.conf ;;
    memcached) extension=memcache; service_config=/etc/sysconfig/memcached ;;
    *) printf 'Expected valkey or memcached\n' >&2; exit 2 ;;
esac

site_root=${2:-}
if [[ $site_root != /* ]]; then
    echo 'Specify the absolute path to the Bitrix site root.' >&2
    exit 2
fi
settings_dir="${site_root%/}/bitrix"
settings_path="$settings_dir/.settings_extra.php"

[[ $EUID == 0 ]] || { echo 'Run as root.' >&2; exit 1; }
id bitrix >/dev/null
command -v php >/dev/null
command -v python3 >/dev/null
php -r 'exit(class_exists("PhpToken") ? 0 : 1);' || {
    echo 'The PHP tokenizer extension is required to update Bitrix settings.' >&2
    exit 1
}
if ! runuser -u bitrix -- test -f "$settings_dir/.settings.php"; then
    printf 'Bitrix site not found in %s.\n' "$site_root" >&2
    exit 1
fi
if ! runuser -u bitrix -- test -w "$settings_dir"; then
    printf 'User bitrix cannot write to %s.\n' "$settings_dir" >&2
    exit 1
fi
exec 9>/run/lock/rem-ctrl-bitrix-storage.lock
flock -n 9 || { echo 'Another Bitrix storage setup is running.' >&2; exit 1; }

echo "Installing $backend and checking PHP $extension..."
dnf -y install "$backend"
if ! php -r 'exit(extension_loaded($argv[1]) ? 0 : 1);' "$extension"; then
    dnf -y install "php-pecl($extension)"
    php -r 'exit(extension_loaded($argv[1]) ? 0 : 1);' "$extension"
fi

workdir=$(mktemp -d /run/rem-ctrl-bitrix-storage.XXXXXX)
unit="$backend.service"
dropin="/etc/systemd/system/$unit.d/50-rem-ctrl-bitrix.conf"
tmpfiles=/etc/tmpfiles.d/memcached-socket.conf
files=("$service_config" "$dropin")
if [[ $backend == memcached ]]; then files+=("$tmpfiles"); fi
rollback=false
enable_attempted=false
was_active=false
was_enabled=false
restart_attempted=false
if systemctl is-active --quiet "$unit"; then was_active=true; fi
if [[ $(systemctl is-enabled "$unit" 2>/dev/null || :) == enabled ]]; then was_enabled=true; fi

finish() {
    status=$?
    if "$rollback"; then
        set +e
        echo "Restoring previous $backend configuration..." >&2
        rollback_status=0
        for index in "${!files[@]}"; do
            if [[ -e "$workdir/$index" ]]; then
                cp --preserve=all -- "$workdir/$index" "${files[index]}" || rollback_status=1
            else
                rm -f -- "${files[index]}" || rollback_status=1
            fi
        done
        systemctl daemon-reload || rollback_status=1
        if "$enable_attempted" && ! "$was_enabled"; then systemctl disable "$unit" || rollback_status=1; fi
        if "$restart_attempted"; then
            if "$was_active"; then systemctl restart "$unit" || rollback_status=1
            else systemctl stop "$unit" || rollback_status=1
            fi
        fi
        if (( rollback_status )); then echo "Rollback incomplete. Previous files kept in $workdir" >&2; exit 1; fi
    fi
    rm -rf -- "$workdir"
    exit "$status"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
for index in "${!files[@]}"; do
    if [[ -e ${files[index]} ]]; then cp --preserve=all -- "${files[index]}" "$workdir/$index"; fi
done

sysconfig_update() {
    python3 - "$service_config" "$backend" "$workdir/values" <<'PY'
from pathlib import Path
import re
import sys

path, mode, desired = sys.argv[1:]
settings = Path(desired).read_text()
pattern = r"^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=" if mode == "memcached" else r"^\s*([a-z][a-z0-9-]*)\s+"
keys = {re.match(pattern, line, re.I)[1].lower() for line in settings.splitlines()}
config = Path(path)
previous = config.read_text().splitlines(keepends=True) if config.exists() else []
for line in previous:
    match = re.match(pattern, line, re.I)
    if not match or match[1].lower() not in keys:
        sys.stdout.write(line)
sys.stdout.write("\n" if previous and not previous[-1].endswith("\n") else "")
sys.stdout.write(settings)
PY
}

rollback=true
install -d -m 0755 "$(dirname "$dropin")"
case "$backend" in
    valkey)
        cat >"$workdir/values" <<'CONF'
port 0
unixsocket /var/run/valkey/valkey.sock
unixsocketperm 770
databases 1
maxmemory 1gb
maxmemory-policy noeviction
appendonly no
appendfsync no
save ""
dir /var/lib/valkey
CONF
        cat >"$dropin" <<'UNIT'
[Unit]
Before=httpd.service php-fpm.service

[Service]
RuntimeDirectory=valkey
RuntimeDirectoryMode=0755
UNIT
        ;;
    memcached)
        cat >"$workdir/values" <<'CONF'
PORT="11211"
USER="memcached"
MAXCONN="1024"
CACHESIZE="1024"
OPTIONS="-t 8 -s /run/memcached/memcached.sock -a 0770"
CONF
        printf '%s\n' 'd /run/memcached 0770 memcached memcached -' >"$tmpfiles"
        cat >"$dropin" <<'UNIT'
[Unit]
After=systemd-tmpfiles-setup.service
Before=httpd.service php-fpm.service
UNIT
        # The service drops CAP_CHOWN, so prepare the directory here and at boot.
        systemd-tmpfiles --create "$tmpfiles"
        ;;
esac
sysconfig_update >"$workdir/config"
if ! cmp -s "$workdir/config" "$service_config"; then
    cat "$workdir/config" >"$service_config"
fi
usermod -aG "$backend" bitrix
systemctl daemon-reload

unit_changed=false
for index in "${!files[@]}"; do
    if ! cmp -s -- "$workdir/$index" "${files[index]}"; then unit_changed=true; fi
done
if "$unit_changed" || ! "$was_active"; then
    restart_attempted=true
    if ! systemctl restart "$unit"; then
        journalctl -u "$unit" -n 25 --no-pager >&2 || :
        exit 1
    fi
fi

echo "Checking the $backend socket as bitrix..."
runuser -u bitrix -- php -r '
if ($argv[1] === "valkey") {
    $client = new Redis();
    exit($client->connect("/run/valkey/valkey.sock", 0, 2.0) && $client->ping() ? 0 : 1);
}
$client = new Memcache();
exit($client->connect("unix:///run/memcached/memcached.sock", 0, 2) && $client->getVersion() ? 0 : 1);
' "$backend"
enable_attempted=true
systemctl enable "$unit"

printf 'Updating %s...\n' "$settings_path"
runuser -u bitrix -- php -- "$backend" "$settings_path" <<'PHP'
<?php
function topLevelDelimiters(array $tokens, int ...$ids): array
{
    $depth = 0;
    $positions = [];
    foreach ($tokens as $index => $token) {
        if ($depth === 0 && in_array($token->id, $ids, true)) {
            $positions[] = $index;
        }
        if ($token->is(['(', '[', '{', T_CURLY_OPEN, T_DOLLAR_OPEN_CURLY_BRACES, T_ATTRIBUTE])) {
            ++$depth;
        } elseif ($token->is([')', ']', '}'])) {
            --$depth;
        }
    }
    return $positions;
}

function readSettingsArray(string $source): array
{
    $tokens = array_values(array_filter(
        PhpToken::tokenize($source, TOKEN_PARSE),
        static fn(PhpToken $token) => !$token->isIgnorable(),
    ));
    $returns = topLevelDelimiters($tokens, T_RETURN);
    if (count($returns) !== 1) {
        throw new RuntimeException('Expected one top-level settings return statement');
    }
    $start = $returns[0] + 1;
    $opening = $tokens[$start];
    if ($opening->is(T_ARRAY)) {
        $opening = $tokens[++$start];
    }
    if (!$opening->is(['[', '('])) {
        throw new RuntimeException('Expected a literal array in the settings return statement');
    }
    $body = array_slice($tokens, $start + 1);
    $end = topLevelDelimiters($body, ord($opening->text === '[' ? ']' : ')'))[0] ?? null;
    if ($end === null || !isset($body[$end + 1]) || !$body[$end + 1]->is(';')) {
        throw new RuntimeException('Expected a literal settings array followed by a semicolon');
    }
    $closing = $body[$end];
    $body = array_slice($body, 0, $end);
    $entries = [];
    $first = 0;
    $offset = $opening->pos + 1;
    foreach (array_merge(topLevelDelimiters($body, ord(',')), [count($body)]) as $last) {
        $boundary = $body[$last]->pos ?? $closing->pos;
        if ($first < $last) {
            $key = $body[$first];
            if (!$key->is(T_CONSTANT_ENCAPSED_STRING) || !isset($body[$first + 1])
                || !$body[$first + 1]->is(T_DOUBLE_ARROW)) {
                throw new RuntimeException('Expected literal string keys in the settings array');
            }
            $name = substr($key->text, 1, -1);
            if (str_contains($name, '\\') || array_key_exists($name, $entries)) {
                throw new RuntimeException('Cannot safely merge escaped or duplicate settings keys');
            }
            $entries[$name] = ltrim(substr($source, $offset, $boundary - $offset));
        }
        $first = $last + 1;
        $offset = $boundary + 1;
    }
    return [substr($source, 0, $opening->pos + 1), $entries, substr($source, $closing->pos)];
}

function literalEntry(string $key, string $expression): string
{
    return var_export($key, true) . ' => ' . $expression;
}

function formatSettingsArray(string $head, array $entries, string $tail, int $indent = 4): string
{
    $padding = str_repeat(' ', $indent);
    $body = implode(",\n", array_map(static fn(string $entry) => $padding . $entry, $entries));
    return $head . "\n" . ($body === '' ? '' : $body . ",\n") . str_repeat(' ', $indent - 4) . $tail;
}

function cacheWithValue(?string $cacheEntry, string $value): string
{
    $prefix = '<?php return ';
    $expression = '[]';
    if ($cacheEntry !== null) {
        $source = '<?php ' . $cacheEntry;
        $tokens = PhpToken::tokenize($source);
        $arrow = topLevelDelimiters($tokens, T_DOUBLE_ARROW)[0];
        $expression = trim(substr($source, $tokens[$arrow]->pos + 2));
    }
    [$head, $entries, $tail] = readSettingsArray($prefix . $expression . ';');
    $entries['value'] = literalEntry('value', $value);
    $array = formatSettingsArray($head, $entries, $tail, 8);
    return literalEntry('cache', substr($array, strlen($prefix), -1));
}

function migratePreviousSettings(string $source, string $original): array
{
    [$head, $entries, $tail] = readSettingsArray($original);
    $body = substr($source, strlen("<?php\n// rem-ctrl: Bitrix storage\n"));
    foreach (['remCtrlValkey', 'remCtrlMemcached'] as $flag) {
        $flagPattern = '/^\$' . $flag . ' = (true|false);\n/m';
        if (preg_match($flagPattern, $body, $match)) {
            $enabled = $match[1] === 'true';
            $pattern = '/^if \(\$' . $flag . '\) \{\n(.*?)^\}\n/ms';
            $body = preg_replace_callback($pattern, static fn($block) => $enabled ? $block[1] : '', $body, 1, $count);
            if ($count !== 1) {
                throw new RuntimeException('Cannot migrate conditional storage settings');
            }
            $body = preg_replace($flagPattern, '', $body, 1);
        }
    }
    $loader = <<<'LOADER'
$remCtrlPrevious = __DIR__ . '/.settings_extra.rem-ctrl-original.php';
$remCtrlSettings = is_file($remCtrlPrevious) ? require $remCtrlPrevious : [];
LOADER;
    $body = trim($body);
    $return = 'return $remCtrlSettings;';
    if (!str_starts_with($body, $loader) || !str_ends_with($body, $return)) {
        throw new RuntimeException('Cannot migrate the old settings wrapper');
    }
    $body = trim(substr($body, strlen($loader), -strlen($return)));
    $body = preg_replace('/^\/\/ rem-ctrl: (valkey|memcached)\n/m', '', $body);
    $source = '<?php ' . $body;
    $tokens = PhpToken::tokenize($source, TOKEN_PARSE);
    $offset = strlen('<?php ');
    foreach (topLevelDelimiters($tokens, ord(';')) as $index) {
        $end = $tokens[$index]->pos;
        $statement = substr($source, $offset, $end - $offset);
        $offset = $end + 1;
        if (!preg_match("~^\s*\\\$remCtrlSettings\['([^']+)'\](\['value'\])?\s*=\s*(.+)\s*$~s", $statement, $match)) {
            throw new RuntimeException('Cannot inline custom statements in the old settings wrapper');
        }
        $key = $match[1];
        $value = trim($match[3]);
        if ($key === 'cache' && $match[2] === "['value']") {
            $entries[$key] = cacheWithValue($entries[$key] ?? null, $value);
        } elseif ($match[2] === '') {
            $entries[$key] = literalEntry($key, $value);
        } else {
            throw new RuntimeException('Cannot inline custom nested settings in the old wrapper');
        }
    }
    if (trim(substr($source, $offset)) !== '') {
        throw new RuntimeException('Cannot inline trailing statements in the old settings wrapper');
    }
    return [$head, $entries, $tail];
}

$path = $argv[2];
$current = is_file($path) ? file_get_contents($path) : null;
if (is_link($path) || $current === false
    || (file_exists($path) && !is_file($path))) {
    throw new RuntimeException("Cannot safely update $path");
}

$empty = "<?php\n\nreturn [];\n";
if ($current !== null && str_starts_with($current, "<?php\n// rem-ctrl: Bitrix storage\n")) {
    $previous = dirname($path) . '/.settings_extra.rem-ctrl-original.php';
    if (is_link($previous) || (file_exists($previous) && !is_file($previous))) {
        throw new RuntimeException("Cannot safely read $previous");
    }
    $original = is_file($previous) ? file_get_contents($previous) : $empty;
    if ($original === false) {
        throw new RuntimeException("Cannot read $previous");
    }
    [$head, $entries, $tail] = migratePreviousSettings($current, $original);
} else {
    [$head, $entries, $tail] = readSettingsArray($current ?? $empty);
}

$backend = $argv[1];
$key = $backend === 'valkey' ? 'session' : 'cache';
$socket = $backend === 'valkey' ? '/run/valkey/' : '/run/memcached/';
if (!str_contains($entries[$key] ?? '', $socket)) {
    if ($backend === 'valkey') {
        $section = <<<'VALKEY'
[
        'value' => [
            'lifetime' => 14400,
            'mode' => 'default',
            'handlers' => [
                'general' => [
                    'type' => 'redis',
                    'host' => '/run/valkey/valkey.sock',
                    'port' => 0,
                ],
            ],
        ],
        'readonly' => true,
    ]
VALKEY;
        $entries[$key] = literalEntry($key, $section);
    } else {
        $value = <<<'MEMCACHED'
[
            'type' => [
                'class_name' => '\\Bitrix\\Main\\Data\\CacheEngineMemcache',
                'extension' => 'memcache',
            ],
            'memcache' => [
                'host' => 'unix:///run/memcached/memcached.sock',
                'port' => 0,
            ],
            'sid' => ($_SERVER['DOCUMENT_ROOT'] ?? dirname(__DIR__)) . '#01',
        ]
MEMCACHED;
        $entries[$key] = cacheWithValue($entries[$key] ?? null, $value);
    }
}
$contents = formatSettingsArray($head, $entries, $tail);
if ($contents === $current) {
    exit;
}

$temp = tempnam(dirname($path), '.rem-ctrl-settings-');
if ($temp === false) {
    throw new RuntimeException('Cannot stage Bitrix settings');
}
try {
    if (file_put_contents($temp, $contents) !== strlen($contents)
        || !chmod($temp, $current === null ? 0644 : (fileperms($path) & 0777))) {
        throw new RuntimeException('Cannot write Bitrix settings');
    }
    exec(escapeshellarg(PHP_BINARY) . ' -n -l ' . escapeshellarg($temp), $lint, $status);
    if ($status !== 0) {
        throw new RuntimeException('Invalid generated Bitrix settings');
    }
    if (!rename($temp, $path)) {
        throw new RuntimeException("Cannot replace $path");
    }
} finally {
    if (is_file($temp)) {
        unlink($temp);
    }
}
PHP

rollback=false
# Refresh workers after publishing the settings so their groups and opcode cache are current.
echo 'Refreshing active PHP/web workers...'
if systemctl is-active --quiet php-fpm.service; then systemctl restart php-fpm.service; fi
if systemctl is-active --quiet httpd.service; then systemctl reload httpd.service; fi

echo "$backend is enabled and configured in Bitrix."
if [[ $backend == valkey ]]; then echo 'Existing sessions are not migrated. Users may need to sign in again.'; fi
