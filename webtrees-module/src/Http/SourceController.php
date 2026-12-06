<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi\Http;

use Fisharebest\Webtrees\Registry;
use OpenRoots\WebtreesApi\Json;
use OpenRoots\WebtreesApi\RecordSerializer;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * GET /trees/{tree}/sources/{xref}: one source, accepted data only.
 */
final class SourceController extends ApiController
{
    public function get(ServerRequestInterface $request): ResponseInterface
    {
        $tree   = $this->tree($request);
        $record = Registry::sourceFactory()->make($this->xref($request), $tree);
        $gedcom = $this->acceptedGedcom($record, 'Source');

        return Json::ok([
            ...RecordSerializer::source($gedcom),
            ...$this->webtreesFields($record),
            'gedcom' => $gedcom,
        ]);
    }
}
