<?php

/**
 * Open Roots API: a read-only JSON API for open-roots-graph.
 *
 * Install by placing this folder in webtrees' modules_v4/ folder, named
 * openroots_api (letters, digits and underscores only).
 */

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

spl_autoload_register(static function (string $class): void {
    $prefix = __NAMESPACE__ . '\\';

    if (str_starts_with($class, $prefix)) {
        $file = __DIR__ . '/src/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';

        if (is_file($file)) {
            require $file;
        }
    }
});

return new OpenRootsApiModule();
