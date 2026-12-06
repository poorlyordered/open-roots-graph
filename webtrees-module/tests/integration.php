<?php

/**
 * HTTP checks against a running webtrees with the module installed and
 * examples/ancestry-style-sample.ged imported as tree "demo".
 *
 * Run by tests/integration.sh: php integration.php <base-url> <token>
 */

declare(strict_types=1);

[, $base, $token] = $argv + [null, 'http://127.0.0.1:8080', ''];

$failures = 0;
$checks   = 0;

function check(string $label, mixed $expected, mixed $actual): void
{
    global $failures, $checks;

    $checks++;

    if ($expected !== $actual) {
        $failures++;
        echo "FAIL: {$label}\n  expected: " . var_export($expected, true) . "\n  actual:   " . var_export($actual, true) . "\n";
    }
}

/**
 * @return array{status:int, json:mixed, headers:array<string>}
 */
function api(string $route, string|null $token, array $query = []): array
{
    global $base;

    $url     = $base . '/index.php?' . http_build_query(['route' => '/api/openroots/v1' . $route, ...$query]);
    // webtrees rejects requests with no User-Agent (BadBotBlocker).
    $headers = ['User-Agent: OpenRootsGraph-tests/0.1', ...($token === null ? [] : ['Authorization: Bearer ' . $token])];
    $context = stream_context_create(['http' => ['header' => $headers, 'ignore_errors' => true, 'timeout' => 30]]);
    $body    = file_get_contents($url, false, $context);
    $status  = (int) (preg_match('/^HTTP\/\S+ (\d+)/', $http_response_header[0] ?? '', $m) ? $m[1] : 0);

    return ['status' => $status, 'json' => json_decode((string) $body, true), 'headers' => $http_response_header ?? [], 'body' => $body];
}

// Authentication.
check('no token is 401', 401, api('/status', null)['status']);
check('wrong token is 401', 401, api('/status', 'wrong-token')['status']);
$status = api('/status', $token);
check('status 200', 200, $status['status']);
check('acting user', 'apiuser', $status['json']['user'] ?? null);
check('json content type', true, in_array('content-type: application/json; charset=UTF-8', array_map('strtolower', $status['headers']), true) || (bool) preg_grep('/^content-type: application\/json/i', $status['headers']));
check('no-store', true, (bool) preg_grep('/^cache-control: no-store/i', $status['headers']));
check('no login cookie left', [], array_values(preg_grep('/^set-cookie:.*wt_user/i', $status['headers'])));

// Trees: "demo" is private, so this also checks the tree is resolved as the API user.
$trees = api('/trees', $token);
check('trees lists demo', ['demo'], array_column($trees['json']['trees'] ?? [], 'name'));
$tree = api('/trees/demo', $token);
check('tree 200', 200, $tree['status']);
check('tree counts', ['individuals' => 3, 'families' => 1, 'sources' => 2], $tree['json']['counts'] ?? null);
check('ancestry tree id', ['name' => 'Example_Family_Tree', 'tree_id' => '100000001'], $tree['json']['ancestry'] ?? null);
check('unknown tree 404', 404, api('/trees/nope', $token)['status']);

// Individual.
$alex = api('/trees/demo/individuals/I100000000001', $token);
check('individual 200', 200, $alex['status']);
check('individual name', 'Alex Morgan Example', $alex['json']['names'][0]['display'] ?? null);
check('individual apid', '1,7602::111111111', $alex['json']['facts'][0]['citations'][0]['ancestry_record_id'] ?? null);
check('individual refn', [['type' => 'Ancestry', 'value' => '100000000001']], $alex['json']['external_ids'] ?? null);
check('individual tree', 'demo', $alex['json']['tree'] ?? null);
check('individual not pending', false, $alex['json']['has_pending'] ?? null);
check('individual gedcom', true, str_starts_with($alex['json']['gedcom'] ?? '', '0 @I100000000001@ INDI'));
check('family xref as individual 404', 404, api('/trees/demo/individuals/F1', $token)['status']);
check('missing individual 404', 404, api('/trees/demo/individuals/I999', $token)['status']);
check('bad xref 400', 400, api('/trees/demo/individuals/' . rawurlencode('a b'), $token)['status']);

// Family and source.
$family = api('/trees/demo/families/F1', $token);
check('family children', ['I100000000003'], $family['json']['children'] ?? null);
$source = api('/trees/demo/sources/S1000000001', $token);
check('source title', '1900 Example Census', $source['json']['title'] ?? null);

// Record list with paging, and versions matching the record endpoint.
$page1 = api('/trees/demo/records', $token, ['type' => 'INDI', 'limit' => 2]);
check('records page 1', ['I100000000001', 'I100000000002'], array_column($page1['json']['records'] ?? [], 'xref'));
check('records next_after', 'I100000000002', $page1['json']['next_after'] ?? null);
$page2 = api('/trees/demo/records', $token, ['type' => 'INDI', 'limit' => 2, 'after' => 'I100000000002']);
check('records page 2', ['I100000000003'], array_column($page2['json']['records'] ?? [], 'xref'));
check('records end', true, array_key_exists('next_after', $page2['json'] ?? []) && $page2['json']['next_after'] === null);
check('version matches record', $alex['json']['version'] ?? null, $page1['json']['records'][0]['version'] ?? null);
check('bad type 400', 400, api('/trees/demo/records', $token, ['type' => 'NOTE'])['status']);

// Changes: none yet, because a GEDCOM import does not log changes.
$changes = api('/trees/demo/changes', $token);
check('changes 200', 200, $changes['status']);
check('no changes after import', [], $changes['json']['changes'] ?? null);
check('bad after 400', 400, api('/trees/demo/changes', $token, ['after' => 'x'])['status']);

// Search. Casey (I100000000003) is restricted to managers (RESN confidential).
// A command-line import indexes her name as "Private"; the test script rewrote
// her index entry as an admin web upload would leave it.
$search = api('/trees/demo/search', $token, ['q' => 'example']);
check('search finds the Examples', ['I100000000001', 'I100000000002', 'I100000000003'], (function (array $xrefs): array { sort($xrefs); return $xrefs; })(array_column($search['json']['results'] ?? [], 'xref')));
check('short query 400', 400, api('/trees/demo/search', $token, ['q' => 'e'])['status']);

// The admin sees the confidential fact.
check('admin sees confidential fact', true, in_array('EVEN', array_column($alex['json']['facts'] ?? [], 'tag'), true));

// Switch the API to a plain member of the tree. The config file is read on every request.
$config = 'data/openroots-api.ini.php';
file_put_contents($config, str_replace('user = "apiuser"', 'user = "memberuser"', (string) file_get_contents($config)));
check('acting user is now the member', 'memberuser', api('/status', $token)['json']['user'] ?? null);

$member_alex = api('/trees/demo/individuals/I100000000001', $token);
check('member sees Alex', 200, $member_alex['status']);
check('member does not see the confidential fact', false, in_array('EVEN', array_column($member_alex['json']['facts'] ?? [], 'tag'), true));
check('confidential fact not in raw gedcom', false, str_contains($member_alex['json']['gedcom'] ?? '', 'Confidential example detail'));
check('member version matches the admin version', $alex['json']['version'] ?? null, $member_alex['json']['version'] ?? null);
check('member cannot see restricted Casey', 404, api('/trees/demo/individuals/I100000000003', $token)['status']);
$member_search = api('/trees/demo/search', $token, ['q' => 'example']);
check('member search hides restricted Casey', ['I100000000001', 'I100000000002'], (function (array $xrefs): array { sort($xrefs); return $xrefs; })(array_column($member_search['json']['results'] ?? [], 'xref')));

// Ordinary webtrees pages still work alongside the module.
$home = file_get_contents($base . '/index.php', false, stream_context_create(['http' => ['ignore_errors' => true, 'header' => ['User-Agent: OpenRootsGraph-tests/0.1']]]));
check('webtrees home page still renders', true, is_string($home) && str_contains($home, '<html'));

echo $failures === 0 ? "OK: {$checks} checks passed\n" : "{$failures} of {$checks} checks failed\n";

exit($failures === 0 ? 0 : 1);
