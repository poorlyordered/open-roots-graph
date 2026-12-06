<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Webtrees;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\OpenRootsApiModule;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /status: versions and the acting user, to check the token and set-up.
 */
final class StatusController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        return Json::ok([
            'api_version'      => OpenRootsApiModule::VERSION,
            'webtrees_version' => Webtrees::VERSION,
            'user'             => Auth::user()->userName(),
        ]);
    }
}
