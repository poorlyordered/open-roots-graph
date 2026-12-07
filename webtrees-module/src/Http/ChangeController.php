<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\DB;
use Fisharebest\Webtrees\Enums\ChangeStatus;
use Fisharebest\Webtrees\Registry;
use Fisharebest\Webtrees\Services\PendingChangesService;
use Fisharebest\Webtrees\Tree;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\FactEdit;
use OpenRoots\WebtreesApi\GedcomParser;
use OpenRoots\WebtreesApi\Json;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET    /trees/{tree}/changes/{change_id}: the state of one change.
 * DELETE /trees/{tree}/changes/{change_id}: withdraw a pending change this API made.
 *        Withdrawing a fact change also withdraws a new source it created, unless
 *        another pending change cites it; the response lists those in also_withdrawn.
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

        // A new source that a pending fact change cites goes with that change.
        if ($row->old_gedcom === '' && $this->pendingCiters($tree, $row->xref, (int) $row->change_id) !== []) {
            throw new ApiException(409, 'A pending change cites this new source. Withdraw that change instead; the source goes with it.');
        }

        $service = Registry::container()->get(PendingChangesService::class);
        $service->rejectChange($tree, $row->xref, (string) $row->change_id);

        $also = [];

        if (FactEdit::isFactEdit($row->old_gedcom, $row->new_gedcom)) {
            foreach ($this->newSourcesOf($tree, $row) as $source) {
                if ($this->pendingCiters($tree, $source->xref, (int) $source->change_id) === []) {
                    $service->rejectChange($tree, $source->xref, (string) $source->change_id);
                    $also[] = (int) $source->change_id;
                }
            }
        }

        return Json::ok([...self::describe($row), 'status' => ChangeStatus::Rejected->value, 'also_withdrawn' => $also]);
    }

    /**
     * Pending creations of SOUR records, by this API, that a fact change cites.
     *
     * @return list<object>
     */
    private function newSourcesOf(Tree $tree, object $row): array
    {
        $cited = array_diff(FactEdit::citedSources($row->new_gedcom), FactEdit::citedSources($row->old_gedcom));

        if ($cited === []) {
            return [];
        }

        return DB::query()
            ->select('change_id', 'xref')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereIn('xref', array_values($cited))
            ->whereEqual('status', ChangeStatus::Pending->value)
            ->whereEqual('old_gedcom', '')
            ->whereEqual('user_id', Auth::id())
            ->get();
    }

    /**
     * Other pending changes whose new text points at a record.
     *
     * @return list<int>
     */
    private function pendingCiters(Tree $tree, string $xref, int $except): array
    {
        $rows = DB::query()
            ->select('change_id')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereEqual('status', ChangeStatus::Pending->value)
            ->whereNotEqual('change_id', $except)
            ->whereLike('new_gedcom', '%@' . addcslashes($xref, '%_\\') . '@%')
            ->get();

        return array_map(static fn (object $row): int => (int) $row->change_id, $rows);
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
