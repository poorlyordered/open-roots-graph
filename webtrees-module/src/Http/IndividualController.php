<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/individuals/{xref}: one individual, accepted data only.
 */
final class IndividualController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree   = $this->tree($request);
        $record = Registry::individualFactory()->make($this->xref($request), $tree);
        $gedcom = $this->acceptedGedcom($record, 'Individual');

        return Json::ok([
            ...RecordSerializer::individual($gedcom),
            ...$this->webtreesFields($record),
            'gedcom' => $gedcom,
        ]);
    }
}
