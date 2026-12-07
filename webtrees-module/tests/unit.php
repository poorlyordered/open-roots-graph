<?php

/**
 * Unit tests for the GEDCOM parser and serializer. No webtrees or PHPUnit needed.
 *
 * Run: php webtrees-module/tests/unit.php
 */

declare(strict_types=1);

use OpenRoots\WebtreesApi\ApiException;
use OpenRoots\WebtreesApi\GedcomParser;
use OpenRoots\WebtreesApi\NameEdit;
use OpenRoots\WebtreesApi\RecordSerializer;

require __DIR__ . '/../src/ApiException.php';
require __DIR__ . '/../src/GedcomParser.php';
require __DIR__ . '/../src/NameEdit.php';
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

// Name edits (invented names only).
function refused(callable $call): string
{
    try {
        $call();
    } catch (ApiException $exception) {
        return $exception->status . ' ' . $exception->getMessage();
    }

    return 'not refused';
}

$names = NameEdit::validNames([
    ['given' => 'Mary  ', 'surname' => 'Smith', 'type' => 'birth', 'nick' => 'Molly'],
    ['given' => 'Mary', 'surname' => 'Jones', 'type' => 'married'],
]);
check('valid names tidied', ['given' => 'Mary', 'surname' => 'Smith', 'type' => 'birth', 'nick' => 'Molly'], $names[0]);
check('missing nick is null', null, $names[1]['nick']);
check('name block', "1 NAME Mary \"Molly\" /Smith/\n2 GIVN Mary\n2 SURN Smith\n2 NICK Molly\n2 TYPE birth", NameEdit::nameBlock($names[0]));
check('quoted nick not repeated', "1 NAME Mary Ann \"Polly\" /Smith/\n2 GIVN Mary Ann\n2 SURN Smith\n2 NICK Polly",
    NameEdit::nameBlock(['given' => 'Mary Ann "Polly"', 'surname' => 'Smith', 'type' => null, 'nick' => 'Polly']));
check('unknown surname', "1 NAME Mary //\n2 GIVN Mary", NameEdit::nameBlock(['given' => 'Mary', 'surname' => '', 'type' => null, 'nick' => null]));
check('slash refused', true, str_starts_with(refused(static fn () => NameEdit::validNames([['given' => 'A', 'surname' => 'B/C']])), '422'));
check('at sign refused', true, str_starts_with(refused(static fn () => NameEdit::validNames([['given' => '@I1@', 'surname' => 'B']])), '422'));
check('newline refused', true, str_starts_with(refused(static fn () => NameEdit::validNames([['given' => "A\n1 SEX M", 'surname' => 'B']])), '422'));
check('bad type refused', true, str_starts_with(refused(static fn () => NameEdit::validNames([['given' => 'A', 'surname' => 'B', 'type' => 'maiden']])), '422'));
check('empty name refused', true, str_starts_with(refused(static fn () => NameEdit::validNames([['given' => ' ', 'surname' => '']])), '422'));
check('no names refused', true, str_starts_with(refused(static fn () => NameEdit::validNames([])), '422'));
check('note text required', true, str_starts_with(refused(static fn () => NameEdit::validText('  ', 'original_text', true)), '422'));
check('note text no at sign', true, str_starts_with(refused(static fn () => NameEdit::validText('a@b', 'original_text', true)), '422'));

$note   = NameEdit::noteBlock('Mary (Molly) Jones Nee Smith', '2026-01-02', 'Test User (tester)', '');
check('note block', "1 NOTE Names split from the Ancestry text by Open Roots Review on 2026-01-02.\n2 CONT Original text: Mary (Molly) Jones Nee Smith\n2 CONT Decided by: Test User (tester)", $note);
check('note with review note', true, str_ends_with(NameEdit::noteBlock('x', '2026-01-02', 'u', 'An assumption.'), "\n2 CONT Review note: An assumption."));

$before = "0 @I7@ INDI\n1 NAME Mary (Molly) Jones Nee /Smith/\n2 GIVN Mary (Molly) Jones Nee\n2 SURN Smith\n2 SOUR @S1@\n3 PAGE p. 9\n1 SEX F\n1 NAME Polly /Jones/\n2 TYPE aka\n2 NOTE Seen once.\n1 BIRT\n2 DATE 1880\n1 CHAN\n2 DATE 1 JAN 2020";
$edit   = NameEdit::apply($before, $names, $note);
check('apply result', "0 @I7@ INDI\n"
    . "1 NAME Mary \"Molly\" /Smith/\n2 GIVN Mary\n2 SURN Smith\n2 NICK Molly\n2 TYPE birth\n2 SOUR @S1@\n3 PAGE p. 9\n2 NOTE Seen once.\n"
    . "1 NAME Mary /Jones/\n2 GIVN Mary\n2 SURN Jones\n2 TYPE married\n"
    . "1 SEX F\n1 BIRT\n2 DATE 1880\n1 CHAN\n2 DATE 1 JAN 2020\n" . $note, $edit['gedcom']);
check('apply old names', 2, count($edit['old_names']));
check('apply carried citations and notes', ["2 SOUR @S1@\n3 PAGE p. 9", '2 NOTE Seen once.'], $edit['carried']);
check('apply dropped parts', ['2 GIVN Mary (Molly) Jones Nee', '2 SURN Smith', '2 TYPE aka'], $edit['dropped']);
check('apply with CRLF', $edit['gedcom'], NameEdit::apply(str_replace("\n", "\r\n", $before), $names, $note)['gedcom']);
check('no names yet: names go first', "0 @I8@ INDI\n1 NAME Mary //\n2 GIVN Mary\n1 SEX F\n" . $note,
    NameEdit::apply("0 @I8@ INDI\n1 SEX F", NameEdit::validNames([['given' => 'Mary', 'surname' => '']]), $note)['gedcom']);
check('same names refused', true, str_starts_with(refused(static fn () => NameEdit::apply($edit['gedcom'], $names, $note)), '409'));
check('restricted name refused', true, str_starts_with(refused(static fn () => NameEdit::apply("0 @I9@ INDI\n1 NAME A /B/\n2 RESN locked", $names, $note)), '409'));
check('family refused', true, str_starts_with(refused(static fn () => NameEdit::apply("0 @F1@ FAM\n1 HUSB @I1@", $names, $note)), '422'));

// Revert: the accepted record is the edit plus a newer CHAN and another fact added later.
$accepted = str_replace("1 CHAN\n2 DATE 1 JAN 2020", "1 CHAN\n2 DATE 3 MAR 2026", $edit['gedcom']) . "\n1 OCCU Teacher";
$revert   = NameEdit::revert($accepted, $before, $edit['gedcom']);
check('revert restores names and drops the note', "0 @I7@ INDI\n"
    . "1 NAME Mary (Molly) Jones Nee /Smith/\n2 GIVN Mary (Molly) Jones Nee\n2 SURN Smith\n2 SOUR @S1@\n3 PAGE p. 9\n"
    . "1 NAME Polly /Jones/\n2 TYPE aka\n2 NOTE Seen once.\n"
    . "1 SEX F\n1 BIRT\n2 DATE 1880\n1 CHAN\n2 DATE 3 MAR 2026\n1 OCCU Teacher", $revert['gedcom']);
check('revert refused after a later name change', true, str_starts_with(refused(static fn () => NameEdit::revert(
    str_replace('1 NAME Mary /Jones/', '1 NAME Mary /Brown/', $accepted), $before, $edit['gedcom'])), '409'));

echo $failures === 0 ? "OK: {$checks} checks passed\n" : "{$failures} of {$checks} checks failed\n";

exit($failures === 0 ? 0 : 1);
