<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\DB;
use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/sources?q=census&limit=20: accepted sources whose title contains q,
 * so a citation can reuse an existing source instead of creating a duplicate.
 */
final class SourcesController extends ApiController
{
    private const int MAX_RESULTS = 50;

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
            ->select('s_id', 's_name')
            ->from('sources')
            ->whereEqual('s_file', $tree->id())
            ->whereILike('s_name', $pattern)
            ->orderBy(DB::ascending('s_name'), DB::ascending('s_id'))
            ->limit(self::MAX_RESULTS * 4)
            ->get();

        $results = [];

        foreach ($rows as $row) {
            $source = Registry::sourceFactory()->make($row->s_id, $tree);

            if ($source === null || !$source->canShow()) {
                continue;
            }

            $results[] = ['xref' => $row->s_id, 'title' => $row->s_name];

            if (count($results) >= $limit) {
                break;
            }
        }

        return Json::ok(['results' => $results]);
    }
}
