<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

/**
 * Sets the date and place of an individual's birth or death, with a citation, from
 * a reviewed research proposal.
 *
 * This class only works on text, so it can be tested without webtrees. The rules:
 * - the first BIRT or DEAT gets the new DATE and PLAC; other sub-lines stay;
 * - a missing BIRT or DEAT is added;
 * - the citation goes under each changed fact;
 * - a person note records the date, who decided, the reason and any review note.
 */
final class FactEdit
{
    public const array TAGS = ['BIRT', 'DEAT'];

    public const string NOTE_PREFIX = '1 NOTE Facts researched by Open Roots on ';

    private const int MAX_PLACE = 200;

    private const int MAX_LINE = 248;

    private const int MAX_TEXT = 500;

    /**
     * Check and tidy the changes a client sent.
     *
     * @return list<array{tag:string, date:string|null, place:string|null}>
     */
    public static function validChanges(mixed $changes): array
    {
        if (!is_array($changes) || !array_is_list($changes) || $changes === [] || count($changes) > 2) {
            throw new ApiException(422, 'changes must be a list of 1 or 2 changes.');
        }

        $valid = [];

        foreach ($changes as $index => $change) {
            $label = 'Change ' . ($index + 1);

            if (!is_array($change)) {
                throw new ApiException(422, $label . ' must be an object.');
            }

            $tag = $change['tag'] ?? null;

            if (!in_array($tag, self::TAGS, true)) {
                throw new ApiException(422, $label . ': tag must be one of ' . implode(', ', self::TAGS) . '.');
            }

            if (isset($valid[$tag])) {
                throw new ApiException(422, $label . ': ' . $tag . ' appears twice.');
            }

            $date  = self::date($change['date'] ?? null, $label);
            $place = self::place($change['place'] ?? null, $label);

            if ($date === null && $place === null) {
                throw new ApiException(422, $label . ' has neither a date nor a place.');
            }

            $valid[$tag] = ['tag' => $tag, 'date' => $date, 'place' => $place];
        }

        return array_values($valid);
    }

    /**
     * Check the citation: an existing source, or a new one, with a page and a reason.
     *
     * @return array{source_xref:string|null, new_source:array{title:string, author:string, publication:string, url:string}|null, page:string, note:string}
     */
    public static function validCitation(mixed $citation): array
    {
        if (!is_array($citation) || array_is_list($citation)) {
            throw new ApiException(422, 'citation must be an object.');
        }

        $xref = $citation['source_xref'] ?? null;
        $new  = $citation['new_source'] ?? null;

        if (($xref === null) === ($new === null)) {
            throw new ApiException(422, 'citation needs exactly one of source_xref and new_source.');
        }

        if ($xref !== null && (!is_string($xref) || preg_match('/^[A-Za-z0-9:_.-]{1,20}$/', $xref) !== 1)) {
            throw new ApiException(422, 'citation.source_xref is not a record ID.');
        }

        if ($new !== null) {
            if (!is_array($new) || array_is_list($new)) {
                throw new ApiException(422, 'citation.new_source must be an object.');
            }

            $new = [
                'title'       => self::line($new['title'] ?? null, 'citation.new_source.title', true, self::MAX_LINE),
                'author'      => self::line($new['author'] ?? null, 'citation.new_source.author', false, self::MAX_LINE),
                'publication' => self::line($new['publication'] ?? null, 'citation.new_source.publication', false, self::MAX_LINE),
                'url'         => self::url($new['url'] ?? null),
            ];
        }

        return [
            'source_xref' => $xref,
            'new_source'  => $new,
            'page'        => self::line($citation['page'] ?? null, 'citation.page', true, self::MAX_LINE),
            'note'        => self::line($citation['note'] ?? null, 'citation.note', false, self::MAX_TEXT),
        ];
    }

    /**
     * Check one line of free text, such as the reason or the review note.
     */
    public static function validText(mixed $text, string $field, bool $required): string
    {
        return self::line($text, $field, $required, self::MAX_TEXT);
    }

    /**
     * The new SOUR record, as webtrees' createRecord() expects it ("0 @@ SOUR").
     *
     * @param array{title:string, author:string, publication:string, url:string} $source
     */
    public static function sourceRecord(array $source): string
    {
        $lines = ['0 @@ SOUR', '1 TITL ' . $source['title']];

        if ($source['author'] !== '') {
            $lines[] = '1 AUTH ' . $source['author'];
        }

        if ($source['publication'] !== '') {
            $lines[] = '1 PUBL ' . $source['publication'];
        }

        // GEDCOM 5.5.1 has no URL tag for a source record; a note keeps the link.
        if ($source['url'] !== '') {
            $lines[] = '1 NOTE ' . $source['url'];
        }

        return implode("\n", $lines);
    }

    /**
     * The citation lines under a fact.
     */
    public static function citationBlock(string $source_xref, string $page, string $note): string
    {
        $lines = ['2 SOUR @' . $source_xref . '@', '3 PAGE ' . $page];

        if ($note !== '') {
            $lines[] = '3 NOTE ' . $note;
        }

        return implode("\n", $lines);
    }

    /**
     * The person note that records the change.
     */
    public static function noteBlock(string $date, string $decided_by, string $reason, string $review_note): string
    {
        $lines = [
            self::NOTE_PREFIX . $date . '.',
            '2 CONT Reason: ' . $reason,
            '2 CONT Decided by: ' . $decided_by,
        ];

        if ($review_note !== '') {
            $lines[] = '2 CONT Review note: ' . $review_note;
        }

        return implode("\n", $lines);
    }

    /**
     * Build the new record text.
     *
     * @param list<array{tag:string, date:string|null, place:string|null}> $changes
     *
     * @return array{gedcom:string, old_facts:list<string>, new_facts:list<string>, note:string}
     */
    public static function apply(string $gedcom, array $changes, string $citation, string $note): array
    {
        $gedcom = trim(str_replace(["\r\n", "\r"], "\n", $gedcom));
        $blocks = NameEdit::blocks($gedcom);
        $head   = array_shift($blocks);

        if ($head === null || preg_match('/^0 @[^@]+@ INDI\b/', $head) !== 1) {
            throw new ApiException(422, 'The record is not an individual.');
        }

        $old_facts = [];
        $new_facts = [];

        foreach ($changes as $change) {
            $tag   = $change['tag'];
            $found = array_keys(array_filter($blocks, static fn (string $block): bool => self::tag($block) === $tag));

            if (count($found) > 1) {
                throw new ApiException(409, 'The person has more than one ' . $tag . ' in webtrees. Edit it in webtrees.');
            }

            if ($found === []) {
                $fact = self::factBlock('1 ' . $tag, [], $change, $citation);
                array_splice($blocks, self::insertAt($blocks, $tag), 0, [$fact]);
                $new_facts[] = $fact;

                continue;
            }

            $index = $found[0];
            $old   = $blocks[$index];
            $subs  = preg_split('/\n(?=2 )/', $old) ?: [];
            $first = array_shift($subs);

            foreach ($subs as $sub) {
                if (self::tag($sub) === 'RESN') {
                    throw new ApiException(409, 'The ' . $tag . ' in webtrees carries a restriction (RESN). Edit it in webtrees.');
                }
            }

            $fact = self::factBlock($first, $subs, $change, $citation);

            if ($fact === $old) {
                throw new ApiException(409, 'webtrees already has this ' . $tag . ' with this citation.');
            }

            $blocks[$index] = $fact;
            $old_facts[]    = $old;
            $new_facts[]    = $fact;
        }

        $blocks[] = $note;

        return [
            'gedcom'    => implode("\n", [$head, ...$blocks]),
            'old_facts' => $old_facts,
            'new_facts' => $new_facts,
            'note'      => $note,
        ];
    }

    /**
     * Undo an earlier fact edit on the record as it is now.
     *
     * Puts back the BIRT and DEAT entries from before the edit (or removes the ones it
     * added) and removes the note it added. Refuses when those facts were changed again.
     *
     * @return array{gedcom:string, old_facts:list<string>, new_facts:list<string>}
     */
    public static function revert(string $current, string $before, string $after): array
    {
        $current = NameEdit::blocks(trim(str_replace(["\r\n", "\r"], "\n", $current)));
        $before  = NameEdit::blocks(trim(str_replace(["\r\n", "\r"], "\n", $before)));
        $after   = NameEdit::blocks(trim(str_replace(["\r\n", "\r"], "\n", $after)));
        $head    = array_shift($current);
        array_shift($before);
        array_shift($after);

        $is_fact = static fn (string $block): bool => in_array(self::tag($block), self::TAGS, true);
        $added   = array_values(array_filter(self::extra($after, $before), $is_fact));
        $removed = array_values(array_filter(self::extra($before, $after), $is_fact));
        $notes   = array_values(array_filter(self::extra($after, $before), static fn (string $block): bool => str_starts_with($block, self::NOTE_PREFIX)));

        if ($added === [] || $notes === []) {
            throw new ApiException(409, 'This change is not an Open Roots fact edit.');
        }

        foreach ($added as $block) {
            if (!in_array($block, $current, true)) {
                throw new ApiException(409, 'The ' . self::tag($block) . ' changed in webtrees after this edit. Undo it by hand in webtrees.');
            }
        }

        $old_facts = [];
        $new_facts = [];
        $kept      = [];

        // The same note may be on the record more than once (two edits on one day
        // with the same reason): remove only as many copies as this edit added.
        $notes_left = array_count_values($notes);

        foreach ($current as $block) {
            if (($notes_left[$block] ?? 0) > 0) {
                $notes_left[$block]--;

                continue;
            }

            if (!in_array($block, $added, true)) {
                $kept[] = $block;

                continue;
            }

            $old_facts[] = $block;
            $previous    = array_values(array_filter($removed, static fn (string $old): bool => self::tag($old) === self::tag($block)));

            if ($previous !== []) {
                $kept[]      = $previous[0];
                $new_facts[] = $previous[0];
            }
        }

        return [
            'gedcom'    => implode("\n", [$head, ...$kept]),
            'old_facts' => $old_facts,
            'new_facts' => $new_facts,
        ];
    }

    /**
     * Whether a change's new text was made by apply(): it adds the Open Roots fact note.
     */
    public static function isFactEdit(string $before, string $after): bool
    {
        $added = self::extra(NameEdit::blocks(trim($after)), NameEdit::blocks(trim($before)));

        foreach ($added as $block) {
            if (str_starts_with($block, self::NOTE_PREFIX)) {
                return true;
            }
        }

        return false;
    }

    /**
     * The blocks of $after that are not in $before, counting repeats: a block that is
     * in $before once and in $after twice was added once.
     *
     * @param list<string> $after
     * @param list<string> $before
     *
     * @return list<string>
     */
    private static function extra(array $after, array $before): array
    {
        $left  = array_count_values($before);
        $extra = [];

        foreach ($after as $block) {
            if (($left[$block] ?? 0) > 0) {
                $left[$block]--;
            } else {
                $extra[] = $block;
            }
        }

        return $extra;
    }

    /**
     * The SOUR records a fact edit cites, as xrefs.
     *
     * @return list<string>
     */
    public static function citedSources(string $gedcom): array
    {
        preg_match_all('/^\d+ SOUR @([^@]+)@$/m', $gedcom, $matches);

        return array_values(array_unique($matches[1]));
    }

    /**
     * @param list<string>                                             $subs
     * @param array{tag:string, date:string|null, place:string|null} $change
     */
    private static function factBlock(string $first, array $subs, array $change, string $citation): string
    {
        $new = [];

        if ($change['date'] !== null) {
            $new['DATE'] = '2 DATE ' . $change['date'];
        }

        if ($change['place'] !== null) {
            $new['PLAC'] = '2 PLAC ' . $change['place'];
        }

        // Replace DATE and PLAC where they are (the old PLAC's map lines go with it);
        // put missing ones first, in GEDCOM's usual order.
        $out = [];

        foreach ($subs as $sub) {
            $tag = self::tag($sub);

            if (isset($new[$tag])) {
                $out[] = $new[$tag];
                unset($new[$tag]);
            } else {
                $out[] = $sub;
            }
        }

        // "1 BIRT Y" only says the event happened; with a date or place it is not needed.
        $first = preg_replace('/^(1 (?:BIRT|DEAT)) Y$/', '$1', $first) ?? $first;

        $out = [...array_values($new), ...$out];

        if (!in_array($citation, $out, true)) {
            $out[] = $citation;
        }

        return implode("\n", [$first, ...$out]);
    }

    /**
     * Where a missing fact goes: births after the names and sex, deaths after the
     * birth or christening.
     *
     * @param list<string> $blocks
     */
    private static function insertAt(array $blocks, string $tag): int
    {
        $after = $tag === 'BIRT' ? ['NAME', 'SEX'] : ['NAME', 'SEX', 'BIRT', 'CHR', 'BAPM'];
        $at    = 0;

        foreach ($blocks as $index => $block) {
            if (in_array(self::tag($block), $after, true)) {
                $at = $index + 1;
            }
        }

        return $at;
    }

    private static function date(mixed $value, string $label): string|null
    {
        if ($value === null) {
            return null;
        }

        if (!is_string($value)) {
            throw new ApiException(422, $label . ': date must be text.');
        }

        $value = strtoupper(trim(preg_replace('/\s+/', ' ', $value) ?? ''));

        // A GEDCOM date such as "12 MAR 1850", "ABT 1850" or "BET 1849 AND 1851":
        // letters, digits, spaces and the few marks GEDCOM uses, with a year in it.
        if (strlen($value) > 60 || preg_match('/^[A-Z0-9 \/().-]+$/', $value) !== 1 || preg_match('/\d/', $value) !== 1) {
            throw new ApiException(422, $label . ': date must be a GEDCOM date such as "12 MAR 1850" or "ABT 1850".');
        }

        return $value;
    }

    private static function place(mixed $value, string $label): string|null
    {
        if ($value === null) {
            return null;
        }

        if (!is_string($value) || mb_strlen($value) > self::MAX_PLACE || str_contains($value, '@') || preg_match('/[\x00-\x1f\x7f]/', $value) === 1) {
            throw new ApiException(422, $label . ': place must be at most ' . self::MAX_PLACE . ' characters, without "@" or control characters.');
        }

        $parts = array_map(static fn (string $part): string => trim(preg_replace('/ +/', ' ', $part) ?? ''), explode(',', $value));

        if (in_array('', $parts, true)) {
            throw new ApiException(422, $label . ': place has an empty part.');
        }

        return implode(', ', $parts);
    }

    private static function line(mixed $text, string $field, bool $required, int $max): string
    {
        if ($text === null && !$required) {
            return '';
        }

        if (!is_string($text)) {
            throw new ApiException(422, $field . ' must be text.');
        }

        if (mb_strlen($text) > $max || str_contains($text, '@') || preg_match('/[\x00-\x1f\x7f]/', $text) === 1) {
            throw new ApiException(422, $field . ' must be at most ' . $max . ' characters, without "@" or control characters.');
        }

        $text = trim(preg_replace('/ +/', ' ', $text) ?? '');

        if ($required && $text === '') {
            throw new ApiException(422, $field . ' is required.');
        }

        return $text;
    }

    private static function url(mixed $value): string
    {
        if ($value === null || $value === '') {
            return '';
        }

        if (!is_string($value) || strlen($value) > self::MAX_TEXT || preg_match('#^https://[^\s@/]+\.[^\s@/]+(?:/\S*)?$#', $value) !== 1) {
            throw new ApiException(422, 'citation.new_source.url must be a public https:// address without spaces or "@".');
        }

        return $value;
    }

    private static function tag(string $line): string
    {
        return preg_match('/^\d+ (?:@[^@]+@ )?(\S+)/', $line, $match) === 1 ? $match[1] : '';
    }
}
