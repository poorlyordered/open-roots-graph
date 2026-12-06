<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\DB;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/records?type=INDI&after=I123&limit=500
 *
 * Every record ID of one type with its version, in pages, for a full sync.
 * Pass the response's next_after as after to get the next page.
 */
final class RecordListController extends ApiController
{
    private const array TABLES = [
        'INDI' => ['table' => 'individuals', 'id' => 'i_id', 'file' => 'i_file', 'gedcom' => 'i_gedcom'],
        'FAM'  => ['table' => 'families', 'id' => 'f_id', 'file' => 'f_file', 'gedcom' => 'f_gedcom'],
        'SOUR' => ['table' => 'sources', 'id' => 's_id', 'file' => 's_file', 'gedcom' => 's_gedcom'],
    ];

    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree  = $this->tree($request);
        $type  = $this->query($request, 'type') ?? 'INDI';
        $after = $this->query($request, 'after');
        $limit = $this->limit($request);

        $columns = self::TABLES[$type] ?? throw new ApiException(400, 'type must be INDI, FAM or SOUR.');

        $query = DB::query()
            ->select($columns['id'], $columns['gedcom'])
            ->from($columns['table'])
            ->whereEqual($columns['file'], $tree->id())
            ->orderBy(DB::ascending($columns['id']))
            ->limit($limit);

        if ($after !== null) {
            $query = $query->whereGreaterThan($columns['id'], $after);
        }

        $items = array_map(static fn (object $row): array => [
            'xref'    => $row->{$columns['id']},
            'version' => RecordSerializer::version($row->{$columns['gedcom']}),
        ], $query->get());

        return Json::ok([
            'type'       => $type,
            'records'    => $items,
            'next_after' => count($items) === $limit ? $items[$limit - 1]['xref'] : null,
        ]);
    }
}
