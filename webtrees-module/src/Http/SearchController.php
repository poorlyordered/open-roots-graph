<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\DB;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/search?q=smith&limit=50: individuals whose name contains q.
 */
final class SearchController extends ApiController
{
    private const int MAX_RESULTS = 100;

    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree = $this->tree($request);
        $q    = trim($this->query($request, 'q') ?? '');

        if (mb_strlen($q) < 2) {
            throw new ApiException(400, 'q must be at least 2 characters.');
        }

        $limit   = min($this->limit($request), self::MAX_RESULTS);
        $pattern = '%' . addcslashes($q, '%_\\') . '%';

        $rows = DB::query()
            ->select('n_id', 'n_full')
            ->from('name')
            ->whereEqual('n_file', $tree->id())
            ->whereILike('n_full', $pattern)
            ->orderBy(DB::ascending('n_full'), DB::ascending('n_id'))
            ->limit(self::MAX_RESULTS * 4)
            ->get();

        // One entry per person, keeping the first matching name.
        $results = [];

        foreach ($rows as $row) {
            $results[$row->n_id] ??= ['xref' => $row->n_id, 'name' => $row->n_full];

            if (count($results) >= $limit) {
                break;
            }
        }

        return Json::ok(['results' => array_values($results)]);
    }
}
