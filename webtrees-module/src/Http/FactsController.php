<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Enums\AccessLevel;
use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\FactEdit;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * PUT /trees/{tree}/individuals/{xref}/facts
 *
 * Sets the date and place of a birth or death, cited to a source, as a pending change.
 * Body: {"expected_version": "<sha1>",
 *        "changes": [{"tag": "BIRT"|"DEAT", "date": "12 MAR 1850", "place": "..."}],
 *        "citation": {"source_xref": "S1"} or {"new_source": {title, author, publication, url}},
 *                    plus "page" (where in the source) and "note" (why it matches),
 *        "reason": "...", "review_note": "...", "dry_run": true|false}
 *
 * A new source is created as its own pending record, so a moderator sees and accepts
 * it in webtrees too. PUT, not POST: see NamesController.
 */
final class FactsController extends ApiController
{
    public function put(ServerRequestInterface $request): ResponseInterface
    {
        $tree     = $this->tree($request);
        $xref     = $this->xref($request);
        $body     = $this->jsonBody($request);
        $expected = $this->expectedVersion($body);
        $changes  = FactEdit::validChanges($body['changes'] ?? null);
        $citation = FactEdit::validCitation($body['citation'] ?? null);
        $reason   = FactEdit::validText($body['reason'] ?? null, 'reason', true);
        $review   = FactEdit::validText($body['review_note'] ?? null, 'review_note', false);
        $dry_run  = ($body['dry_run'] ?? false) === true;

        $record = Registry::individualFactory()->make($xref, $tree);
        $gedcom = $this->acceptedGedcom($record, 'Individual');

        if (RecordSerializer::version($gedcom['stored']) !== $expected) {
            throw new ApiException(409, 'The person changed in webtrees since the page read it. Reload and review again.');
        }

        if ($record->isPendingAddition()) {
            throw new ApiException(409, 'The person already has a pending change in webtrees. Accept or reject it there first.');
        }

        if (!$record->canEdit()) {
            throw new ApiException(403, 'The API user may not edit this person. It needs the Editor role on the tree.');
        }

        $source = null;

        if ($citation['source_xref'] !== null) {
            $source = Registry::sourceFactory()->make($citation['source_xref'], $tree);

            // An accepted source the API user may see; a pending or hidden one cannot be cited.
            if ($source === null || !$source->canShow() || $source->privatizeGedcom(AccessLevel::Hidden) === '') {
                throw new ApiException(422, 'citation.source_xref is not a source the API user can see in webtrees.');
            }
        }

        $this->requireModeratedWrites();
        $this->lockForEdit($tree, $xref, $expected);

        $user = Auth::user();
        $note = FactEdit::noteBlock(gmdate('Y-m-d'), $user->realName() . ' (' . $user->userName() . ')', $reason, $review);

        // The preview cites the new source by a placeholder until it exists.
        $cite_xref = $source?->xref() ?? 'NEW';
        $cite      = FactEdit::citationBlock($cite_xref, $citation['page'], $citation['note']);
        $edit      = FactEdit::apply($gedcom['stored'], $changes, $cite, $note);
        $this->requirePreviewVisible($edit, static fn (): array => FactEdit::apply($gedcom['visible'], $changes, $cite, $note), ['old_facts', 'new_facts']);

        $result = [
            'xref'      => $xref,
            'version'   => $expected,
            'old_facts' => $edit['old_facts'],
            'new_facts' => $edit['new_facts'],
            'note'      => $edit['note'],
            'source'    => $source !== null
                ? ['xref' => $source->xref(), 'title' => strip_tags($source->fullName()), 'new' => false]
                : ['xref' => null, 'title' => $citation['new_source']['title'] ?? '', 'new' => true, 'gedcom' => FactEdit::sourceRecord($citation['new_source'] ?? [])],
        ];

        if ($dry_run) {
            return Json::ok(['dry_run' => true, 'status' => 'preview', ...$result]);
        }

        $source_change = null;

        if ($source === null) {
            $created   = $tree->createRecord(FactEdit::sourceRecord($citation['new_source']));
            $cite_xref = $created->xref();
            $cite      = FactEdit::citationBlock($cite_xref, $citation['page'], $citation['note']);
            $edit      = FactEdit::apply($gedcom['stored'], $changes, $cite, $note);

            $source_change       = $this->latestPendingChangeId($tree, $cite_xref);
            $result['source']    = ['xref' => $cite_xref, 'title' => $citation['new_source']['title'], 'new' => true, 'change_id' => $source_change];
            $result['new_facts'] = $edit['new_facts'];
        }

        $record->updateRecord($edit['gedcom'], true);

        return Json::ok([
            'dry_run'    => false,
            'status'     => 'pending',
            'change_id'  => $this->latestPendingChangeId($tree, $xref),
            'change_ids' => array_values(array_filter([$source_change, $this->latestPendingChangeId($tree, $xref)])),
            ...$result,
        ]);
    }
}
