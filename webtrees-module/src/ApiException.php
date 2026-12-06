<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

use RuntimeException;

/**
 * An error the API reports to the client as JSON with this HTTP status.
 */
final class ApiException extends RuntimeException
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }
}
