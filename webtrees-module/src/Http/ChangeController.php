<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\DB;
use Fisharebest\Webtrees\Enums\ChangeStatus;
use Fisharebest\Webtrees\Registry;
use Fisharebest\Webtrees\Services\PendingChangesService;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\GedcomParser;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET    /trees/{tree}/changes/{change_id}: the state of one change.
 * DELETE /trees/{tree}/changes/{change_id}: withdraw a pending change this API made.
 */
final class ChangeController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree = $this->tree($request);
        $row  = $this->changeRow($tree, $request);

        return Json::ok(self::describe($row));
    }

    public function delete(ServerRequestInterface $request): ResponseInterface
    {
        $tree = $this->tree($request);
        $row  = $this->changeRow($tree, $request);

        if ((int) $row->user_id !== Auth::id()) {
            throw new ApiException(403, 'Only changes made through this API can be withdrawn here.');
        }

        if ($row->status !== ChangeStatus::Pending->value) {
            throw new ApiException(409, 'The change is ' . $row->status . ', not pending. An accepted change is undone with revert.');
        }

        // webtrees rejects a change together with every later pending change to the
        // same record, so refuse when someone else has edited on top of this one.
        $later = DB::query()
            ->select('change_id')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereEqual('xref', $row->xref)
            ->whereEqual('status', ChangeStatus::Pending->value)
            ->whereGreaterThan('change_id', (int) $row->change_id)
            ->limit(1)
            ->get();

        if ($later !== []) {
            throw new ApiException(409, 'Someone edited this person after this change. Reject the changes in webtrees instead.');
        }

        Registry::container()->get(PendingChangesService::class)
            ->rejectChange($tree, $row->xref, (string) $row->change_id);

        return Json::ok([...self::describe($row), 'status' => ChangeStatus::Rejected->value]);
    }

    /**
     * @return array<string,mixed>
     */
    public static function describe(object $row): array
    {
        return [
            'change_id'  => (int) $row->change_id,
            'xref'       => $row->xref,
            'type'       => GedcomParser::header($row->new_gedcom !== '' ? $row->new_gedcom : $row->old_gedcom)['type'],
            'status'     => $row->status,
            'time'       => (string) $row->change_time,
            'by_api'     => (int) $row->user_id === Auth::id(),
        ];
    }
}
