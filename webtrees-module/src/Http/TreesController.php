<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Services\TreeService;
use Fisharebest\Webtrees\Tree;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees: the trees the acting user can see.
 */
final class TreesController extends ApiController
{
    public function __construct(private readonly TreeService $tree_service)
    {
    }

    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $trees = $this->tree_service->all()
            ->map(static fn (Tree $tree): array => [
                'name'     => $tree->name(),
                'title'    => $tree->title(),
                'imported' => $tree->imported(),
            ])
            ->values()
            ->array();

        return Json::ok(['trees' => $trees]);
    }
}
