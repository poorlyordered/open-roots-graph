<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\DB;
use Fisharebest\Webtrees\Enums\ChangeStatus;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\GedcomParser;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/changes?after=<change_id>&limit=500
 *
 * Accepted edits made in webtrees after a change ID, oldest first. A client keeps
 * the last change ID it has seen and asks for everything after it. A GEDCOM import
 * does not create change rows, so do a full sync with /records after an import.
 */
final class ChangesController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree  = $this->tree($request);
        $after = $this->query($request, 'after') ?? '0';
        $limit = $this->limit($request);

        if (!ctype_digit($after)) {
            throw new ApiException(400, 'after must be a change ID (a whole number).');
        }

        $rows = DB::query()
            ->select('change_id', 'change_time', 'xref', 'old_gedcom', 'new_gedcom')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereEqual('status', ChangeStatus::Accepted->value)
            ->whereGreaterThan('change_id', (int) $after)
            ->orderBy(DB::ascending('change_id'))
            ->limit($limit)
            ->get();

        $changes = array_map(static fn (object $row): array => [
            'change_id' => (int) $row->change_id,
            'time'      => (string) $row->change_time,
            'xref'      => $row->xref,
            'type'      => GedcomParser::header($row->new_gedcom !== '' ? $row->new_gedcom : $row->old_gedcom)['type'],
            'action'    => match (true) {
                $row->old_gedcom === '' => 'created',
                $row->new_gedcom === '' => 'deleted',
                default                 => 'updated',
            },
        ], $rows);

        return Json::ok([
            'changes'    => $changes,
            'next_after' => $changes === [] ? (int) $after : $changes[count($changes) - 1]['change_id'],
            'more'       => count($changes) === $limit,
        ]);
    }
}
