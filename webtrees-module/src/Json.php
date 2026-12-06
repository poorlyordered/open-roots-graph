<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

use Psr\Http\Message\ResponseFactoryInterface;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\StreamFactoryInterface;
use Fisharebest\Webtrees\Registry;

/**
 * JSON responses with any status code.
 */
final class Json
{
    /**
     * @param array<mixed> $data
     */
    public static function ok(array $data): ResponseInterface
    {
        return self::response(200, $data);
    }

    public static function error(int $status, string $message): ResponseInterface
    {
        return self::response($status >= 400 && $status < 600 ? $status : 500, ['error' => ['status' => $status, 'message' => $message]]);
    }

    /**
     * @param array<mixed> $data
     */
    private static function response(int $status, array $data): ResponseInterface
    {
        $body = json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return Registry::container()->get(ResponseFactoryInterface::class)
            ->createResponse($status)
            ->withHeader('content-type', 'application/json; charset=UTF-8')
            ->withBody(Registry::container()->get(StreamFactoryInterface::class)->createStream($body));
    }
}
