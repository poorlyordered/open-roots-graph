<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\DB;
use OpenRoots\WebtreesApi\GedcomParser;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}: record counts, the latest change ID and Ancestry tree details.
 */
final class TreeController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree = $this->tree($request);
        $id   = $tree->id();

        $header = DB::query()
            ->from('other')
            ->whereEqual('o_file', $id)
            ->whereEqual('o_id', 'HEAD')
            ->value('o_gedcom');

        $latest_change = DB::query()
            ->from('change')
            ->whereEqual('gedcom_id', $id)
            ->value(DB::max('change_id'));

        return Json::ok([
            'name'          => $tree->name(),
            'title'         => $tree->title(),
            'counts'        => [
                'individuals' => DB::query()->from('individuals')->whereEqual('i_file', $id)->count(),
                'families'    => DB::query()->from('families')->whereEqual('f_file', $id)->count(),
                'sources'     => DB::query()->from('sources')->whereEqual('s_file', $id)->count(),
            ],
            'latest_change' => $latest_change === null ? 0 : (int) $latest_change,
            'ancestry'      => is_string($header) ? GedcomParser::ancestryTree($header) : null,
        ]);
    }
}
