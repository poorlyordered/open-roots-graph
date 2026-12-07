<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Enums\ChangeStatus;
use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\FactEdit;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\NameEdit;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * PUT /trees/{tree}/changes/{change_id}/revert
 *
 * Undoes an accepted name or fact change that this API made: the old NAME entries
 * (or BIRT/DEAT entries) go back and the note the change added is removed, as a new
 * pending change. Refused when they were changed again after it. A source record the
 * change created stays. Body: {"dry_run": true|false}
 */
final class RevertController extends ApiController
{
    public function put(ServerRequestInterface $request): ResponseInterface
    {
        $tree    = $this->tree($request);
        $row     = $this->changeRow($tree, $request);
        $dry_run = ($this->jsonBody($request)['dry_run'] ?? false) === true;

        if ((int) $row->user_id !== Auth::id()) {
            throw new ApiException(403, 'Only changes made through this API can be reverted here.');
        }

        if ($row->status !== ChangeStatus::Accepted->value) {
            throw new ApiException(409, 'The change is ' . $row->status . ', not accepted. A pending change is withdrawn instead.');
        }

        if ($row->old_gedcom === '' || $row->new_gedcom === '') {
            throw new ApiException(409, 'Only edits of an existing record can be reverted here.');
        }

        $record = Registry::individualFactory()->make($row->xref, $tree);
        $gedcom = $this->acceptedGedcom($record, 'Individual');

        if ($record->isPendingAddition()) {
            throw new ApiException(409, 'The person has a pending change in webtrees. Accept or reject it there first.');
        }

        if (!$record->canEdit()) {
            throw new ApiException(403, 'The API user may not edit this person. It needs the Editor role on the tree.');
        }

        $this->requireModeratedWrites();
        $this->lockForEdit($tree, $row->xref, RecordSerializer::version($gedcom['stored']));

        // A fact edit is recognised by the note it adds; anything else is a name edit.
        if (FactEdit::isFactEdit($row->old_gedcom, $row->new_gedcom)) {
            $kind   = 'facts';
            $undo   = FactEdit::revert(...);
            $fields = ['old_facts', 'new_facts'];
        } else {
            $kind   = 'names';
            $undo   = NameEdit::revert(...);
            $fields = ['old_names', 'new_names'];
        }

        $edit = $undo($gedcom['stored'], $row->old_gedcom, $row->new_gedcom);
        $this->requirePreviewVisible($edit, fn (): array => $undo($gedcom['visible'], $this->privatized($record, $row->old_gedcom), $this->privatized($record, $row->new_gedcom)), $fields);

        $result = [
            'xref'    => $row->xref,
            'reverts' => (int) $row->change_id,
            'kind'    => $kind,
        ];

        foreach ($fields as $field) {
            $result[$field] = $edit[$field];
        }

        if ($dry_run) {
            return Json::ok(['dry_run' => true, 'status' => 'preview', ...$result]);
        }

        $record->updateRecord($edit['gedcom'], true);

        return Json::ok([
            'dry_run'   => false,
            'status'    => 'pending',
            'change_id' => $this->latestPendingChangeId($tree, $row->xref),
            ...$result,
        ]);
    }
}
