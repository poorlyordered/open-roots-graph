<?php

/**
 * Unit tests for the GEDCOM parser and serializer. No webtrees or PHPUnit needed.
 *
 * Run: php webtrees-module/tests/unit.php
 */

declare(strict_types=1);

use OpenRoots\WebtreesApi\GedcomParser;
use OpenRoots\WebtreesApi\RecordSerializer;

require __DIR__ . '/../src/GedcomParser.php';
require __DIR__ . '/../src/RecordSerializer.php';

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
 * Split the sample file into records keyed by XREF (or HEAD).
 *
 * @return array<string,string>
 */
function records(string $path): array
{
    $text    = (string) file_get_contents($path);
    $records = [];

    foreach (preg_split('/\n(?=0 )/', trim(str_replace("\r\n", "\n", $text))) ?: [] as $record) {
        $header = GedcomParser::header($record);
        $records[$header['xref'] !== '' ? $header['xref'] : $header['type']] = $record;
    }

    return $records;
}

$records = records(__DIR__ . '/../../examples/ancestry-style-sample.ged');

// Header: Ancestry tree details.
check('ancestry tree', ['name' => 'Example_Family_Tree', 'tree_id' => '100000001'], GedcomParser::ancestryTree($records['HEAD']));
check('no ancestry tree', null, GedcomParser::ancestryTree("0 HEAD\n1 SOUR Other"));

// Individual with citations, a long note, and an Ancestry REFN.
$alex = RecordSerializer::individual($records['I100000000001']);
check('xref', 'I100000000001', $alex['xref']);
check('type', 'INDI', $alex['type']);
check('name display', 'Alex Morgan Example', $alex['names'][0]['display']);
check('given', 'Alex Morgan', $alex['names'][0]['given']);
check('sex', 'M', $alex['sex']);
check('spouse_in', ['F1'], $alex['spouse_in']);
check('fact tags', ['BIRT', 'RESI', 'OCCU', 'EVEN', 'DEAT'], array_column($alex['facts'], 'tag'));
check('birth date', '1 JAN 1900', $alex['facts'][0]['date']);
check('birth place', 'Springfield, Example County, Illinois, USA', $alex['facts'][0]['place']);
check('birth citation source', 'S1000000001', $alex['facts'][0]['citations'][0]['source']);
check('birth citation apid', '1,7602::111111111', $alex['facts'][0]['citations'][0]['ancestry_record_id']);
check('birth citation page', 'Year: 1900; Census Place: Springfield, Example County, Illinois', $alex['facts'][0]['citations'][0]['page']);
check('occupation value', 'Farmer', $alex['facts'][2]['value']);
check('note with CONC and CONT', "First line of a long note that continues on the same line\nand onto a second line.", $alex['notes'][0]['text']);
check('external ids', [['type' => 'Ancestry', 'value' => '100000000001']], $alex['external_ids']);
check('version is stable', RecordSerializer::version($records['I100000000001']), $alex['version']);
check('version ignores CRLF', $alex['version'], RecordSerializer::version(str_replace("\n", "\r\n", $records['I100000000001'])));
check('fact gedcom', "1 OCCU Farmer", $alex['facts'][2]['gedcom']);

// Two names, one typed.
$jordan = RecordSerializer::individual($records['I100000000002']);
check('second name type', 'married', $jordan['names'][1]['type']);
check('approximate date kept raw', 'ABT 1905', $jordan['facts'][0]['date']);

// Child link with pedigree.
$casey = RecordSerializer::individual($records['I100000000003']);
check('child_of', [['family' => 'F1', 'pedigree' => 'birth']], $casey['child_of']);
check('citation without page', null, $casey['facts'][0]['citations'][0]['page']);
check('restriction', 'confidential', $casey['restriction']);
check('restriction is not a fact', ['BIRT'], array_column($casey['facts'], 'tag'));
check('no restriction', null, $alex['restriction']);

// Family.
$family = RecordSerializer::family($records['F1']);
check('husband', 'I100000000001', $family['husband']);
check('wife', 'I100000000002', $family['wife']);
check('children', ['I100000000003'], $family['children']);
check('marriage', 'MARR', $family['facts'][0]['tag']);
check('marriage citation page', 'Marriage record 42', $family['facts'][0]['citations'][0]['page']);

// Source.
$source = RecordSerializer::source($records['S1000000001']);
check('source title', '1900 Example Census', $source['title']);
check('source author', 'Example Archives', $source['author']);
check('source repository', [['repository' => 'R1', 'call_number' => 'EX-1900']], $source['repositories']);
check('source apid', [['type' => 'ANCESTRY_APID', 'value' => '1,7602::0']], $source['external_ids']);

// Edge cases.
check('empty record', ['xref' => '', 'type' => ''], GedcomParser::header(''));
check('pointer check', true, GedcomParser::isPointer('@I1@'));
check('not a pointer', false, GedcomParser::isPointer('Some text'));
check('record-level citation', 'S9', RecordSerializer::individual("0 @I9@ INDI\n1 NAME A /B/\n1 SOUR @S9@\n2 PAGE p. 4")['citations'][0]['source']);

echo $failures === 0 ? "OK: {$checks} checks passed\n" : "{$failures} of {$checks} checks failed\n";

exit($failures === 0 ? 0 : 1);
