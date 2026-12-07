<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\NameEdit;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * PUT /trees/{tree}/individuals/{xref}/names
 *
 * Replaces an individual's NAME entries with reviewed names, as a pending change.
 * Body: {"expected_version": "<sha1>", "names": [{given, surname, type, nick}],
 *        "original_text": "...", "review_note": "...", "dry_run": true|false}
 *
 * PUT, not POST: webtrees checks a session CSRF token on every POST before module
 * middleware runs. This API authenticates with its own token, not a session cookie.
 */
final class NamesController extends ApiController
{
    public function put(ServerRequestInterface $request): ResponseInterface
    {
        $tree     = $this->tree($request);
        $xref     = $this->xref($request);
        $body     = $this->jsonBody($request);
        $expected = $this->expectedVersion($body);
        $names    = NameEdit::validNames($body['names'] ?? null);
        $original = NameEdit::validText($body['original_text'] ?? null, 'original_text', true);
        $review   = NameEdit::validText($body['review_note'] ?? null, 'review_note', false);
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

        $this->requireModeratedWrites();
        $this->lockForEdit($tree, $xref, $expected);

        $user = Auth::user();
        $note = NameEdit::noteBlock($original, gmdate('Y-m-d'), $user->realName() . ' (' . $user->userName() . ')', $review);
        $edit = NameEdit::apply($gedcom['stored'], $names, $note);
        $this->requirePreviewVisible($edit, static fn (): array => NameEdit::apply($gedcom['visible'], $names, $note), ['old_names', 'new_names', 'carried', 'dropped']);

        $result = [
            'xref'      => $xref,
            'version'   => $expected,
            'old_names' => $edit['old_names'],
            'new_names' => $edit['new_names'],
            'carried'   => $edit['carried'],
            'dropped'   => $edit['dropped'],
            'note'      => $edit['note'],
        ];

        if ($dry_run) {
            return Json::ok(['dry_run' => true, 'status' => 'preview', ...$result]);
        }

        $record->updateRecord($edit['gedcom'], true);

        return Json::ok([
            'dry_run'   => false,
            'status'    => 'pending',
            'change_id' => $this->latestPendingChangeId($tree, $xref),
            ...$result,
        ]);
    }
}
