<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/familys/{xref}: one family, accepted data only.
 */
final class FamilyController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree   = $this->tree($request);
        $record = Registry::familyFactory()->make($this->xref($request), $tree);
        $gedcom = $this->acceptedGedcom($record, 'Family');

        return Json::ok([
            ...RecordSerializer::family($gedcom['visible']),
            // Hash the full accepted text, so it matches /records and changes
            // whenever the record changes, even in facts this user cannot see.
            'version' => RecordSerializer::version($gedcom['stored']),
            ...$this->webtreesFields($record),
            'gedcom' => $gedcom['visible'],
        ]);
    }
}
