<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Enums\AccessLevel;
use Fisharebest\Webtrees\GedcomRecord;
use Fisharebest\Webtrees\Tree;
use OpenRoots\WebtreesApi\ApiException;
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
