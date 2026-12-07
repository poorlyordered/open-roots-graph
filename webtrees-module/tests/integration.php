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

/**
 * A write request with a JSON body.
 *
 * @return array{status:int, json:mixed}
 */
function send(string $method, string $route, string $token, array|null $body = null): array
{
    global $base;

    $url     = $base . '/index.php?' . http_build_query(['route' => '/api/openroots/v1' . $route]);
    $headers = ['User-Agent: OpenRootsGraph-tests/0.1', 'Authorization: Bearer ' . $token, 'Content-Type: application/json'];
    $context = stream_context_create(['http' => ['method' => $method, 'header' => $headers, 'ignore_errors' => true, 'timeout' => 30,
        'content' => $body === null ? '' : json_encode($body)]]);
    $raw     = file_get_contents($url, false, $context);
    $status  = (int) (preg_match('/^HTTP\/\S+ (\d+)/', $http_response_header[0] ?? '', $m) ? $m[1] : 0);

    return ['status' => $status, 'json' => json_decode((string) $raw, true)];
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

// Name writes. Every write is a pending change; the accepted record stays as it was.
$jordan  = api('/trees/demo/individuals/I100000000002', $token)['json'];
$names   = [
    ['given' => 'Jordan', 'surname' => 'Sample', 'type' => 'birth', 'nick' => 'Jo'],
    ['given' => 'Jordan', 'surname' => 'Example', 'type' => 'married'],
];
$request = ['expected_version' => $jordan['version'], 'names' => $names, 'original_text' => 'Jordan (Jo) Example Nee Sample'];
$names_route = '/trees/demo/individuals/I100000000002/names';

check('names POST is refused (CSRF applies to POST)', true, send('POST', $names_route, $token, $request)['status'] !== 200);
check('names no token 401', 401, send('PUT', $names_route, 'wrong-token', $request)['status']);
check('names stale version 409', 409, send('PUT', $names_route, $token, [...$request, 'expected_version' => str_repeat('0', 40)])['status']);
check('names bad name 422', 422, send('PUT', $names_route, $token, [...$request, 'names' => [['given' => 'A', 'surname' => 'B/C']]])['status']);
check('names not json 400', 400, send('PUT', $names_route, $token)['status']);

$preview = send('PUT', $names_route, $token, [...$request, 'dry_run' => true]);
check('preview 200', 200, $preview['status']);
check('preview status', 'preview', $preview['json']['status'] ?? null);
check('preview new names', "1 NAME Jordan \"Jo\" /Sample/\n2 GIVN Jordan\n2 SURN Sample\n2 NICK Jo\n2 TYPE birth", explode("\n2 SOUR", $preview['json']['new_names'][0] ?? '')[0]);
check('preview note keeps the original text', true, str_contains($preview['json']['note'] ?? '', 'Original text: Jordan (Jo) Example Nee Sample'));
check('preview writes nothing', false, api('/trees/demo/individuals/I100000000002', $token)['json']['has_pending'] ?? null);

$applied = send('PUT', $names_route, $token, $request);
check('apply 200', 200, $applied['status']);
check('apply is pending', 'pending', $applied['json']['status'] ?? null);
$change_id = $applied['json']['change_id'] ?? 0;
$after_apply = api('/trees/demo/individuals/I100000000002', $token)['json'];
check('apply leaves accepted data alone', $jordan['version'], $after_apply['version'] ?? null);
check('apply marks pending', true, $after_apply['has_pending'] ?? null);
check('change status pending', 'pending', api('/trees/demo/changes/' . $change_id, $token)['json']['status'] ?? null);
check('change made by the api', true, api('/trees/demo/changes/' . $change_id, $token)['json']['by_api'] ?? null);
check('second apply while pending 409', 409, send('PUT', $names_route, $token, $request)['status']);
check('revert of a pending change 409', 409, send('PUT', '/trees/demo/changes/' . $change_id . '/revert', $token, ['dry_run' => true])['status']);
check('unknown change 404', 404, api('/trees/demo/changes/999999', $token)['status']);

$withdrawn = send('DELETE', '/trees/demo/changes/' . $change_id, $token);
check('withdraw 200', 200, $withdrawn['status']);
check('withdraw rejects', 'rejected', $withdrawn['json']['status'] ?? null);
check('withdraw clears pending', false, api('/trees/demo/individuals/I100000000002', $token)['json']['has_pending'] ?? null);
check('withdraw twice 409', 409, send('DELETE', '/trees/demo/changes/' . $change_id, $token)['status']);

// Apply again, then stand in for a moderator who accepts the change in webtrees.
// (webtrees has no command for this; the test database is a throwaway copy.)
$applied   = send('PUT', $names_route, $token, $request);
$change_id = $applied['json']['change_id'] ?? 0;
$db        = new PDO('sqlite:data/test.sqlite');
$new       = $db->query('SELECT new_gedcom FROM "change" WHERE change_id = ' . (int) $change_id)->fetchColumn();
$db->prepare("UPDATE individuals SET i_gedcom = ? WHERE i_id = 'I100000000002'")->execute([$new]);
$db->exec("UPDATE \"change\" SET status = 'accepted' WHERE change_id = " . (int) $change_id);
$accepted = api('/trees/demo/individuals/I100000000002', $token)['json'];
check('accepted change shows the split names', ['Jordan "Jo" Sample', 'Jordan Example'], array_column($accepted['names'] ?? [], 'display'));
check('withdraw of an accepted change 409', 409, send('DELETE', '/trees/demo/changes/' . $change_id, $token)['status']);

$revert_preview = send('PUT', '/trees/demo/changes/' . $change_id . '/revert', $token, ['dry_run' => true]);
check('revert preview 200', 200, $revert_preview['status']);
check('revert preview names', ['1 NAME Jordan /Sample/', '1 NAME Jordan /Example/'], array_map(static fn (string $b): string => explode("\n", $b)[0], $revert_preview['json']['new_names'] ?? []));
$reverted = send('PUT', '/trees/demo/changes/' . $change_id . '/revert', $token, ['dry_run' => false]);
check('revert 200', 200, $reverted['status']);
check('revert is pending', 'pending', $reverted['json']['status'] ?? null);
check('revert pending change exists', true, api('/trees/demo/individuals/I100000000002', $token)['json']['has_pending'] ?? null);
check('withdraw the revert', 200, send('DELETE', '/trees/demo/changes/' . ($reverted['json']['change_id'] ?? 0), $token)['status']);

// The API refuses to write while its user accepts edits automatically.
exec('php index.php user-setting apiuser auto_accept 1 2>&1', $ignored, $exit_code);
check('auto-accept set', 0, $exit_code);
$latest = api('/trees/demo/individuals/I100000000002', $token)['json'];
check('auto-accept refused 409', 409, send('PUT', $names_route, $token, [...$request, 'expected_version' => $latest['version'] ?? ''])['status']);
exec('php index.php user-setting apiuser auto_accept 0 2>&1');

// An Editor may edit, but does not see confidential Casey. Link Alex's name to Casey
// for a moment (in the throwaway database): a preview would then show a link the read
// routes hide, so it is refused. Hidden parts outside the names do not block an edit:
// Alex's confidential fact stays hidden and the plain preview still works.
$alex_db     = new PDO('sqlite:data/test.sqlite');
$alex_stored = (string) $alex_db->query("SELECT i_gedcom FROM individuals WHERE i_id = 'I100000000001'")->fetchColumn();
$set_alex    = static fn (string $text) => $alex_db->prepare("UPDATE individuals SET i_gedcom = ? WHERE i_id = 'I100000000001'")->execute([$text]);
$config = 'data/openroots-api.ini.php';
file_put_contents($config, str_replace('user = "apiuser"', 'user = "editoruser"', (string) file_get_contents($config)));
check('acting user is now the editor', 'editoruser', api('/status', $token)['json']['user'] ?? null);
$alex_request = ['names' => [['given' => 'Alex', 'surname' => 'Morgan', 'type' => 'birth']], 'original_text' => 'Alex Morgan', 'dry_run' => true];
$set_alex(preg_replace('/^(1 NAME[^\n]*)$/m', "$1\n2 ASSO @I100000000003@", $alex_stored, 1));
$editor_alex = api('/trees/demo/individuals/I100000000001', $token)['json'];
check('editor preview of a name linked to a hidden person 403', 403, send('PUT', '/trees/demo/individuals/I100000000001/names', $token, [...$alex_request, 'expected_version' => $editor_alex['version'] ?? ''])['status']);
$set_alex($alex_stored);
check('editor preview with a hidden fact outside the names 200', 200, send('PUT', '/trees/demo/individuals/I100000000001/names', $token, [...$alex_request, 'expected_version' => $alex['json']['version'] ?? ''])['status']);
check('editor preview of a fully visible person 200', 200, send('PUT', $names_route, $token, [...$request, 'names' => [['given' => 'Jordan', 'surname' => 'Sample', 'type' => 'birth']], 'expected_version' => $latest['version'] ?? '', 'dry_run' => true])['status']);
file_put_contents($config, str_replace('user = "editoruser"', 'user = "apiuser"', (string) file_get_contents($config)));

// Source search, for citing an existing source.
$found = api('/trees/demo/sources', $token, ['q' => 'census']);
check('source search 200', 200, $found['status']);
check('source search finds the census', [['xref' => 'S1000000001', 'title' => '1900 Example Census']], $found['json']['results'] ?? null);
check('source search needs 2 characters', 400, api('/trees/demo/sources', $token, ['q' => 'c'])['status']);

// Fact writes: Jordan's birth, "ABT 1905" in the sample, gets an exact date and a citation.
$facts_route = '/trees/demo/individuals/I100000000002/facts';
$jordan      = api('/trees/demo/individuals/I100000000002', $token)['json'];
$fact_req    = [
    'expected_version' => $jordan['version'] ?? '',
    'changes'          => [['tag' => 'BIRT', 'date' => '3 FEB 1905']],
    'citation'         => ['source_xref' => 'S1000000002', 'page' => 'entry 17', 'note' => 'Parents and county match.'],
    'reason'           => 'The birth index gives an exact date in the same county.',
];

check('facts stale version 409', 409, send('PUT', $facts_route, $token, [...$fact_req, 'expected_version' => str_repeat('0', 40)])['status']);
check('facts bad tag 422', 422, send('PUT', $facts_route, $token, [...$fact_req, 'changes' => [['tag' => 'MARR', 'date' => '1925']]])['status']);
check('facts without citation 422', 422, send('PUT', $facts_route, $token, [...$fact_req, 'citation' => null])['status']);
check('facts without reason 422', 422, send('PUT', $facts_route, $token, [...$fact_req, 'reason' => ''])['status']);
check('facts unknown source 422', 422, send('PUT', $facts_route, $token, [...$fact_req, 'citation' => [...$fact_req['citation'], 'source_xref' => 'S999']])['status']);

$fact_preview = send('PUT', $facts_route, $token, [...$fact_req, 'dry_run' => true]);
check('facts preview 200', 200, $fact_preview['status']);
check('facts preview old birth', ["1 BIRT\n2 DATE ABT 1905\n2 PLAC River City, Example County, Missouri, USA"], $fact_preview['json']['old_facts'] ?? null);
check('facts preview new birth', ["1 BIRT\n2 DATE 3 FEB 1905\n2 PLAC River City, Example County, Missouri, USA\n2 SOUR @S1000000002@\n3 PAGE entry 17\n3 NOTE Parents and county match."], $fact_preview['json']['new_facts'] ?? null);
check('facts preview note', true, str_contains($fact_preview['json']['note'] ?? '', 'Reason: The birth index gives an exact date in the same county.'));
check('facts preview writes nothing', false, api('/trees/demo/individuals/I100000000002', $token)['json']['has_pending'] ?? null);

// Cite a new source: it becomes its own pending record, and goes away with the fact change.
$new_source = ['new_source' => ['title' => 'Example County birth register', 'url' => 'https://example.org/register'], 'page' => 'vol. 2, p. 40'];
$with_new   = send('PUT', $facts_route, $token, [...$fact_req, 'citation' => $new_source]);
check('facts with a new source 200', 200, $with_new['status']);
check('facts with a new source pending', 'pending', $with_new['json']['status'] ?? null);
check('two pending changes', 2, count($with_new['json']['change_ids'] ?? []));
$source_xref   = $with_new['json']['source']['xref'] ?? '';
$source_change = $with_new['json']['source']['change_id'] ?? 0;
check('new source is cited', true, str_contains($with_new['json']['new_facts'][0] ?? '', '2 SOUR @' . $source_xref . '@'));
check('new source change pending', ['pending', 'SOUR'], [api('/trees/demo/changes/' . $source_change, $token)['json']['status'] ?? null, api('/trees/demo/changes/' . $source_change, $token)['json']['type'] ?? null]);
check('new source cannot be withdrawn alone', 409, send('DELETE', '/trees/demo/changes/' . $source_change, $token)['status']);
$fact_withdrawn = send('DELETE', '/trees/demo/changes/' . ($with_new['json']['change_id'] ?? 0), $token);
check('fact withdraw 200', 200, $fact_withdrawn['status']);
check('fact withdraw takes the new source', [(int) $source_change], $fact_withdrawn['json']['also_withdrawn'] ?? null);
check('new source change rejected', 'rejected', api('/trees/demo/changes/' . $source_change, $token)['json']['status'] ?? null);

// Write with the existing source, accept it as a moderator would, then revert.
$fact_applied = send('PUT', $facts_route, $token, $fact_req);
check('facts apply pending', 'pending', $fact_applied['json']['status'] ?? null);
check('facts apply one change', 1, count($fact_applied['json']['change_ids'] ?? []));
$fact_change = (int) ($fact_applied['json']['change_id'] ?? 0);
$db          = new PDO('sqlite:data/test.sqlite');
$new         = $db->query('SELECT new_gedcom FROM "change" WHERE change_id = ' . $fact_change)->fetchColumn();
$db->prepare("UPDATE individuals SET i_gedcom = ? WHERE i_id = 'I100000000002'")->execute([$new]);
$db->exec("UPDATE \"change\" SET status = 'accepted' WHERE change_id = " . $fact_change);
$birth = array_values(array_filter(api('/trees/demo/individuals/I100000000002', $token)['json']['facts'] ?? [], static fn (array $f): bool => $f['tag'] === 'BIRT'))[0] ?? [];
check('accepted birth date', '3 FEB 1905', $birth['date'] ?? null);

$fact_revert = send('PUT', '/trees/demo/changes/' . $fact_change . '/revert', $token, ['dry_run' => true]);
check('fact revert preview 200', 200, $fact_revert['status']);
check('fact revert kind', 'facts', $fact_revert['json']['kind'] ?? null);
check('fact revert restores ABT 1905', ["1 BIRT\n2 DATE ABT 1905\n2 PLAC River City, Example County, Missouri, USA"], $fact_revert['json']['new_facts'] ?? null);
$fact_reverted = send('PUT', '/trees/demo/changes/' . $fact_change . '/revert', $token, ['dry_run' => false]);
check('fact revert pending', 'pending', $fact_reverted['json']['status'] ?? null);
check('withdraw the fact revert', 200, send('DELETE', '/trees/demo/changes/' . ($fact_reverted['json']['change_id'] ?? 0), $token)['status']);

// As the Editor: a birth linked to the hidden person cannot be previewed.
file_put_contents($config, str_replace('user = "apiuser"', 'user = "editoruser"', (string) file_get_contents($config)));
$set_alex(preg_replace('/^(1 BIRT)$/m', "$1\n2 ASSO @I100000000003@", $alex_stored, 1));
$editor_alex = api('/trees/demo/individuals/I100000000001', $token)['json'];
$alex_facts  = [...$fact_req, 'expected_version' => $editor_alex['version'] ?? '', 'changes' => [['tag' => 'BIRT', 'place' => 'Springfield, Example County, Illinois, USA']], 'dry_run' => true];
check('editor fact preview linked to a hidden person 403', 403, send('PUT', '/trees/demo/individuals/I100000000001/facts', $token, $alex_facts)['status']);
$set_alex($alex_stored);
check('editor fact preview of the death 200', 200, send('PUT', '/trees/demo/individuals/I100000000001/facts', $token, [...$alex_facts, 'expected_version' => $alex['json']['version'] ?? '', 'changes' => [['tag' => 'DEAT', 'date' => '2 JAN 1970']]])['status']);
file_put_contents($config, str_replace('user = "editoruser"', 'user = "apiuser"', (string) file_get_contents($config)));

// Jordan's accepted record changed above; later checks need the current version.
$latest = api('/trees/demo/individuals/I100000000002', $token)['json'];

// Switch the API to a plain member of the tree. The config file is read on every request.
$config = 'data/openroots-api.ini.php';
file_put_contents($config, str_replace('user = "apiuser"', 'user = "memberuser"', (string) file_get_contents($config)));
check('acting user is now the member', 'memberuser', api('/status', $token)['json']['user'] ?? null);

$member_alex = api('/trees/demo/individuals/I100000000001', $token);
check('member sees Alex', 200, $member_alex['status']);
check('member does not see the confidential fact', false, in_array('EVEN', array_column($member_alex['json']['facts'] ?? [], 'tag'), true));
check('confidential fact not in raw gedcom', false, str_contains($member_alex['json']['gedcom'] ?? '', 'Confidential example detail'));
check('member version matches the admin version', $alex['json']['version'] ?? null, $member_alex['json']['version'] ?? null);
check('member may not edit 403', 403, send('PUT', $names_route, $token, [...$request, 'expected_version' => $latest['version'] ?? '', 'dry_run' => true])['status']);
check('member cannot see restricted Casey', 404, api('/trees/demo/individuals/I100000000003', $token)['status']);
$member_search = api('/trees/demo/search', $token, ['q' => 'example']);
check('member search hides restricted Casey', ['I100000000001', 'I100000000002'], (function (array $xrefs): array { sort($xrefs); return $xrefs; })(array_column($member_search['json']['results'] ?? [], 'xref')));

// Ordinary webtrees pages still work alongside the module.
$home = file_get_contents($base . '/index.php', false, stream_context_create(['http' => ['ignore_errors' => true, 'header' => ['User-Agent: OpenRootsGraph-tests/0.1']]]));
check('webtrees home page still renders', true, is_string($home) && str_contains($home, '<html'));

// A command-line install must seed webtrees' default tree, user and privacy rows:
// the tree home page stores its default blocks under tree -1 and fails without it.
// The tree is private, so the anonymous page above cannot show this; check the rows.
$db = new PDO('sqlite:' . getcwd() . '/data/test.sqlite');
check('webtrees seeded the default tree', 'DEFAULT_TREE', $db->query('SELECT gedcom_name FROM gedcom WHERE gedcom_id = -1')->fetchColumn());
check('webtrees seeded the default user', 'DEFAULT_USER', $db->query('SELECT user_name FROM user WHERE user_id = -1')->fetchColumn());
check('new tree got the default privacy rules', 5, (int) $db->query("SELECT COUNT(*) FROM default_resn WHERE gedcom_id = (SELECT gedcom_id FROM gedcom WHERE gedcom_name = 'demo')")->fetchColumn());
check('webtrees logged no errors', 0, (int) $db->query("SELECT COUNT(*) FROM log WHERE log_type = 'error'")->fetchColumn());

echo $failures === 0 ? "OK: {$checks} checks passed\n" : "{$failures} of {$checks} checks failed\n";

exit($failures === 0 ? 0 : 1);
