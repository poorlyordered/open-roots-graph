<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Closure;
use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Contracts\UserInterface;
use Fisharebest\Webtrees\DB;
use Fisharebest\Webtrees\Enums\ChangeStatus;
use Fisharebest\Webtrees\Enums\AccessLevel;
use Fisharebest\Webtrees\GedcomRecord;
use Fisharebest\Webtrees\Tree;
use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ServerRequestInterface;

/**
 * Shared helpers for the API's controllers.
 */
abstract class ApiController
{
    protected const int DEFAULT_LIMIT = 500;

    protected const int MAX_LIMIT = 5000;

    protected function tree(ServerRequestInterface $request): Tree
    {
        $tree = $request->getAttribute('tree');

        if (!$tree instanceof Tree) {
            throw new ApiException(404, 'Tree not found.');
        }

        return $tree;
    }

    protected function xref(ServerRequestInterface $request): string
    {
        $xref = $request->getAttribute('xref');

        if (!is_string($xref) || preg_match('/^[A-Za-z0-9:_.-]{1,20}$/', $xref) !== 1) {
            throw new ApiException(400, 'Invalid record ID.');
        }

        return $xref;
    }

    protected function query(ServerRequestInterface $request, string $name): string|null
    {
        $value = $request->getQueryParams()[$name] ?? null;

        return is_string($value) && $value !== '' ? $value : null;
    }

    protected function limit(ServerRequestInterface $request): int
    {
        $limit = $this->query($request, 'limit');

        if ($limit === null) {
            return self::DEFAULT_LIMIT;
        }

        if (!ctype_digit($limit) || (int) $limit < 1) {
            throw new ApiException(400, 'limit must be a positive whole number.');
        }

        return min((int) $limit, self::MAX_LIMIT);
    }

    /**
     * The JSON object in a write request's body.
     *
     * @return array<string,mixed>
     */
    protected function jsonBody(ServerRequestInterface $request): array
    {
        $body = (string) $request->getBody();

        if (strlen($body) > 65536) {
            throw new ApiException(413, 'The request body is too large.');
        }

        $data = json_decode($body, true);

        if (!is_array($data) || array_is_list($data)) {
            throw new ApiException(400, 'The request body must be a JSON object.');
        }

        return $data;
    }

    protected function expectedVersion(array $body): string
    {
        $version = $body['expected_version'] ?? null;

        if (!is_string($version) || preg_match('/^[0-9a-f]{40}$/', $version) !== 1) {
            throw new ApiException(422, 'expected_version must be the record version you read (40 hex characters).');
        }

        return $version;
    }

    /**
     * Writes from this API always wait for a moderator in webtrees' Pending changes page.
     * webtrees applies an edit at once when the acting user has "automatically accept
     * changes" set, so refuse to write for such a user.
     */
    protected function requireModeratedWrites(): void
    {
        if (Auth::user()->getPreference(UserInterface::PREF_AUTO_ACCEPT_EDITS) === '1') {
            throw new ApiException(409, 'The API user has "automatically accept changes" turned on. Turn it off, so that edits from Open Roots wait in Pending changes.');
        }
    }

    /**
     * Locks the person's row until webtrees commits this request's transaction (every
     * request runs in one), then checks, under the lock, that the row still has the
     * version the caller read and that no change is pending. A second write, or an
     * accept in webtrees, waits for the lock, so nothing can change the person between
     * this check and updateRecord(). Locking reads also see the latest committed rows.
     */
    protected function lockForEdit(Tree $tree, string $xref, string $expected): void
    {
        $rows = DB::query()
            ->select('i_gedcom')
            ->from('individuals')
            ->whereEqual('i_file', $tree->id())
            ->whereEqual('i_id', $xref)
            ->forUpdate()
            ->get();

        if ($rows === []) {
            throw new ApiException(404, 'Individual not found.');
        }

        if (RecordSerializer::version((string) $rows[0]->i_gedcom) !== $expected) {
            throw new ApiException(409, 'The person changed in webtrees since the page read it. Reload and review again.');
        }

        $pending = DB::query()
            ->select('change_id')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereEqual('xref', $xref)
            ->whereEqual('status', ChangeStatus::Pending->value)
            ->limit(1)
            ->forUpdate()
            ->get();

        if ($pending !== []) {
            throw new ApiException(409, 'The person already has a pending change in webtrees. Accept or reject it there first.');
        }
    }

    /**
     * The preview is built from the full record, which the write needs. Build it again
     * from the part the API user may see; if any shown field differs, privacy rules
     * hide something the preview would show (a private name, or a citation of a
     * private source), so refuse rather than show it. Hidden parts the preview does
     * not show, such as links to private relatives, do not block the edit.
     *
     * @param array<string, mixed>  $preview
     * @param Closure(): array<string, mixed> $from_visible
     * @param list<string>          $fields
     */
    protected function requirePreviewVisible(array $preview, Closure $from_visible, array $fields): void
    {
        try {
            $visible = $from_visible();
        } catch (ApiException) {
            $visible = [];
        }

        foreach ($fields as $field) {
            if (($visible[$field] ?? null) !== $preview[$field]) {
                throw new ApiException(403, 'Privacy rules hide part of these names or their citations from the API user, so Open Roots cannot preview or rewrite them. Edit them in webtrees.');
            }
        }
    }

    /**
     * One row of webtrees' change table in this tree.
     */
    protected function changeRow(Tree $tree, ServerRequestInterface $request): object
    {
        $change_id = $request->getAttribute('change_id');

        if (!is_string($change_id) || !ctype_digit($change_id) || strlen($change_id) > 18) {
            throw new ApiException(400, 'Invalid change ID.');
        }

        $rows = DB::query()
            ->select('change_id', 'change_time', 'xref', 'old_gedcom', 'new_gedcom', 'status', 'user_id')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereEqual('change_id', (int) $change_id)
            ->limit(1)
            ->get();

        if ($rows === []) {
            throw new ApiException(404, 'Change not found.');
        }

        return $rows[0];
    }

    /**
     * The change this user made most recently to a record, while it is still pending.
     */
    protected function latestPendingChangeId(Tree $tree, string $xref): int
    {
        $rows = DB::query()
            ->select('change_id')
            ->from('change')
            ->whereEqual('gedcom_id', $tree->id())
            ->whereEqual('xref', $xref)
            ->whereEqual('status', ChangeStatus::Pending->value)
            ->whereEqual('user_id', Auth::id())
            ->orderBy(DB::descending('change_id'))
            ->limit(1)
            ->get();

        if ($rows === []) {
            throw new ApiException(500, 'webtrees did not record the change.');
        }

        return (int) $rows[0]->change_id;
    }

    /**
     * Some text of a record (such as a stored version from the change table), with the
     * acting user's fact-level and linked-record privacy applied, as for the record.
     */
    protected function privatized(GedcomRecord $record, string $text): string
    {
        $class = $record::class;

        return (new $class($record->xref(), $text, null, $record->tree()))->privatizeGedcom(Auth::accessLevel($record->tree()));
    }

    /**
     * The accepted GEDCOM of a record, with the acting user's privacy rules applied.
     *
     * Pending (unapproved) edits are left out: the API reports only decided data,
     * plus a flag saying whether a pending change exists.
     *
     * @return array{stored:string, visible:string} stored = the full accepted text,
     *         used only for the version hash; visible = what the user may see
     */
    protected function acceptedGedcom(GedcomRecord|null $record, string $kind): array
    {
        if ($record === null || !$record->canShow()) {
            throw new ApiException(404, $kind . ' not found.');
        }

        // Hidden returns the stored text without pending edits or privacy filtering.
        $stored = $record->privatizeGedcom(AccessLevel::Hidden);

        if ($stored === '') {
            throw new ApiException(404, $kind . ' exists only as a pending change.');
        }

        // Rebuild the record from the accepted text alone, then apply the user's
        // fact-level and linked-record privacy to it.
        $class    = $record::class;
        $accepted = new $class($record->xref(), $stored, null, $record->tree());
        $visible  = $accepted->privatizeGedcom(Auth::accessLevel($record->tree()));

        if ($visible === '') {
            throw new ApiException(404, $kind . ' not found.');
        }

        return ['stored' => $stored, 'visible' => $visible];
    }

    /**
     * The webtrees-only fields every record response carries.
     *
     * @return array<string,mixed>
     */
    protected function webtreesFields(GedcomRecord $record): array
    {
        return [
            'tree'        => $record->tree()->name(),
            'has_pending' => $record->isPendingAddition(),
            'last_change' => $record->lastChangeTimestamp()->format(DATE_ATOM),
            'url'         => $record->url(),
        ];
    }
}
