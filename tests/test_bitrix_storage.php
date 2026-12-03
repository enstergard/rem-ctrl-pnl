<?php
$script = file_get_contents(__DIR__ . '/../config/bitrix-storage.sh');
if (!preg_match("/<<'PHP'\n(.*?)\nPHP\n/s", $script, $match)) {
    throw new RuntimeException('Settings writer not found');
}
$writer = $match[1];

function check($condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

function applyStorage(string $writer, string $path, string $backend): void
{
    $process = proc_open(
        [PHP_BINARY, '-n', '--', $backend, $path],
        [['pipe', 'r'], STDOUT, STDERR],
        $pipes
    );
    check(is_resource($process), 'Cannot start the PHP writer');
    fwrite($pipes[0], $writer);
    fclose($pipes[0]);
    check(proc_close($process) === 0, "PHP writer failed for $backend");
}

foreach ([['valkey', 'memcached'], ['memcached', 'valkey']] as [$first, $second]) {
    $site = sys_get_temp_dir() . '/rem-ctrl site ' . bin2hex(random_bytes(6));
    $dir = "$site/bitrix";
    mkdir($dir, 0700, true);
    $path = "$dir/.settings_extra.php";
    $original = "$dir/.settings_extra.rem-ctrl-original.php";
    try {
        if ($first === 'valkey') {
            $previous = <<<'ORIGINAL'
<?php
return array(
    'crypto' => ['value' => ['crypto_key' => 'fixture-only']],
    'cache' => ['value' => ['type' => 'files'], 'readonly' => true],
    'dynamic' => ['value' => getenv('BITRIX_TEST_SETTING')],
);
ORIGINAL;
            file_put_contents($path, $previous);
            chmod($path, 0640);
        }
        applyStorage($writer, $path, $first);
        $settings = require $path;
        $source = file_get_contents($path);
        $unused = $first === 'valkey' ? '/run/memcached/' : '/run/valkey/';
        check(!str_contains($source, $unused), 'Unselected service was written to the PHP file');
        check(!preg_match('/rem-?ctrl/i', $source), 'Panel implementation details were written');
        check(!file_exists($original), 'Unnecessary original settings file was created');
        if ($first === 'valkey') {
            check($settings['cache']['value']['type'] === 'files', 'Valkey changed the cache');
            check((fileperms($path) & 0777) === 0640, 'File permissions changed');
        } else {
            check(!isset($settings['session']) && !file_exists($original), 'Unexpected session or original settings');
        }
        applyStorage($writer, $path, $second);
        $settings = require $path;
        check($settings['session']['value']['lifetime'] === 14400, 'Wrong lifetime');
        check($settings['session']['value']['handlers']['general'] === [
            'type' => 'redis', 'host' => '/run/valkey/valkey.sock', 'port' => 0,
        ], 'Wrong session handler');
        check($settings['cache']['value']['type']['class_name'] === '\\Bitrix\\Main\\Data\\CacheEngineMemcache', 'Wrong cache engine');
        check($settings['cache']['value']['memcache']['host'] === 'unix:///run/memcached/memcached.sock', 'Wrong cache socket');
        if ($first === 'valkey') {
            check($settings['crypto']['value']['crypto_key'] === 'fixture-only', 'Unrelated settings lost');
            check($settings['cache']['readonly'] === true, 'Cache metadata was lost');
            putenv('BITRIX_TEST_SETTING=still-dynamic');
            check((require $path)['dynamic']['value'] === 'still-dynamic', 'Dynamic expression was frozen');
            file_put_contents($original, $previous);
        }
        $configured = file_get_contents($path);
        applyStorage($writer, $path, $first);
        applyStorage($writer, $path, $second);
        check(file_get_contents($path) === $configured, 'Repeated execution altered settings');

        $legacy = <<<'LEGACY'
<?php
// rem-ctrl: Bitrix storage
$remCtrlValkey = VALKEY_ENABLED;
$remCtrlMemcached = MEMCACHED_ENABLED;
$remCtrlPrevious = __DIR__ . '/.settings_extra.rem-ctrl-original.php';
$remCtrlSettings = is_file($remCtrlPrevious) ? require $remCtrlPrevious : [];
$remCtrlSettings['unrelated'] = ['value' => 'keep this'];

if ($remCtrlMemcached) {
    $remCtrlSettings['cache']['value'] = ['memcache' => ['host' => 'unix:///run/memcached/legacy.sock']];
}

if ($remCtrlValkey) {
    $remCtrlSettings['session'] = ['value' => ['host' => '/run/valkey/legacy.sock', 'lifetime' => 9999]];
}

return $remCtrlSettings;
LEGACY;
        if ($first === 'valkey') {
            $legacy = strtr($legacy, ['VALKEY_ENABLED' => 'true', 'MEMCACHED_ENABLED' => 'false']);
        } else {
            $legacy = <<<'LEGACY'
<?php
// rem-ctrl: Bitrix storage
$remCtrlPrevious = __DIR__ . '/.settings_extra.rem-ctrl-original.php';
$remCtrlSettings = is_file($remCtrlPrevious) ? require $remCtrlPrevious : [];
$remCtrlSettings['unrelated'] = ['value' => 'keep this'];

// rem-ctrl: memcached
$remCtrlSettings['cache']['value'] = ['memcache' => ['host' => 'unix:///run/memcached/legacy.sock']];

return $remCtrlSettings;
LEGACY;
        }
        file_put_contents($path, $legacy . "\n");
        applyStorage($writer, $path, $first);
        $source = file_get_contents($path);
        check(!str_contains($source, $unused), 'Old inactive block was not removed');
        check(!preg_match('/rem-?ctrl/i', $source), 'Old wrapper was not removed');
        applyStorage($writer, $path, $second);
        $settings = require $path;
        check($settings['unrelated']['value'] === 'keep this', 'Local customization was removed during migration');
        if ($first === 'valkey') {
            check($settings['session']['value']['lifetime'] === 9999, 'Active Valkey settings were overwritten');
            check($settings['crypto']['value']['crypto_key'] === 'fixture-only', 'Original settings were not inlined');
            check($settings['cache']['value']['memcache']['host'] === 'unix:///run/memcached/memcached.sock', 'Memcached was not added');
        } else {
            check($settings['cache']['value']['memcache']['host'] === 'unix:///run/memcached/legacy.sock', 'Active Memcached settings were overwritten');
            check($settings['session']['value']['handlers']['general']['host'] === '/run/valkey/valkey.sock', 'Valkey was not added');
        }
    } finally {
        foreach (glob("$dir/.*php") as $file) {
            unlink($file);
        }
        rmdir($dir);
        rmdir($site);
    }
}
echo "Bitrix settings: only selected sections, both orders, existing files and legacy migration passed.\n";
