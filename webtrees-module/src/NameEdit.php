<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

/**
 * Replaces the NAME entries of an individual's GEDCOM with a reviewed set of names.
 *
 * This class only works on text, so it can be tested without webtrees. The rules
 * come from docs/name-rules.md:
 * - the new names replace every old NAME entry, at the place of the first one;
 * - citations, notes and media under the old NAME entries move to the first new name;
 * - a person note keeps the original text, the date, who decided and any review note.
 */
final class NameEdit
{
    public const array TYPES = ['birth', 'adopted', 'married', 'aka'];

    private const int MAX_PART = 120;

    private const int MAX_TEXT = 500;

    /** Sub-structures of an old NAME entry that move to the first new name. */
    private const array CARRIED_TAGS = ['SOUR', 'NOTE', 'OBJE'];

    /**
     * Check and tidy the names a client sent.
     *
     * @param mixed $names a list of {given, surname, type, nick}
     *
     * @return list<array{given:string, surname:string, type:string|null, nick:string|null}>
     */
    public static function validNames(mixed $names): array
    {
        if (!is_array($names) || !array_is_list($names) || $names === [] || count($names) > 10) {
            throw new ApiException(422, 'names must be a list of 1 to 10 names.');
        }

        $valid = [];

        foreach ($names as $index => $name) {
            if (!is_array($name)) {
                throw new ApiException(422, 'Name ' . ($index + 1) . ' must be an object.');
            }

            $given   = self::part($name['given'] ?? '', 'given', $index);
            $surname = self::part($name['surname'] ?? '', 'surname', $index);
            $nick    = self::part($name['nick'] ?? '', 'nick', $index);
            $type    = $name['type'] ?? null;

            if (str_contains($nick, '"')) {
                throw new ApiException(422, 'Name ' . ($index + 1) . ': nick may not contain quotes.');
            }

            if ($type !== null && !in_array($type, self::TYPES, true)) {
                throw new ApiException(422, 'Name ' . ($index + 1) . ': type must be one of ' . implode(', ', self::TYPES) . ', or null.');
            }

            if ($given === '' && $surname === '') {
                throw new ApiException(422, 'Name ' . ($index + 1) . ' has neither a given name nor a surname.');
            }

            $valid[] = ['given' => $given, 'surname' => $surname, 'type' => $type, 'nick' => $nick === '' ? null : $nick];
        }

        return $valid;
    }

    /**
     * Check one line of free text: the original name text or the review note.
     */
    public static function validText(mixed $text, string $field, bool $required): string
    {
        if ($text === null && !$required) {
            return '';
        }

        if (!is_string($text)) {
            throw new ApiException(422, $field . ' must be text.');
        }

        if (mb_strlen($text) > self::MAX_TEXT || str_contains($text, '@') || preg_match('/[\x00-\x1f\x7f]/', $text) === 1) {
            throw new ApiException(422, $field . ' must be at most ' . self::MAX_TEXT . ' characters, without "@" or control characters.');
        }

        $text = trim(preg_replace('/ +/', ' ', $text) ?? '');

        if ($required && $text === '') {
            throw new ApiException(422, $field . ' is required.');
        }

        return $text;
    }

    /**
     * The GEDCOM lines for one name, in the same form as the Review page's Copy GEDCOM.
     *
     * @param array{given:string, surname:string, type:string|null, nick:string|null} $name
     */
    public static function nameBlock(array $name): string
    {
        $given = $name['given'];
        $nick  = $name['nick'];
        $shown = $nick !== null && !str_contains($given, '"' . $nick . '"') ? trim($given . ' "' . $nick . '"') : $given;
        $givn  = trim(preg_replace('/\s+/', ' ', preg_replace('/"[^"]*"/', '', $given) ?? '') ?? '');

        $lines = ['1 NAME ' . trim($shown . ' /' . $name['surname'] . '/')];

        if ($givn !== '') {
            $lines[] = '2 GIVN ' . $givn;
        }

        if ($name['surname'] !== '') {
            $lines[] = '2 SURN ' . $name['surname'];
        }

        if ($nick !== null) {
            $lines[] = '2 NICK ' . $nick;
        }

        if ($name['type'] !== null) {
            $lines[] = '2 TYPE ' . $name['type'];
        }

        return implode("\n", $lines);
    }

    /**
     * The person note that records the change (name-rules.md, principle 4).
     */
    public static function noteBlock(string $original, string $date, string $decided_by, string $review_note): string
    {
        $lines = [
            '1 NOTE Names split from the Ancestry text by Open Roots Review on ' . $date . '.',
            '2 CONT Original text: ' . $original,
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
     * @param list<array{given:string, surname:string, type:string|null, nick:string|null}> $names
     *
     * @return array{gedcom:string, old_names:list<string>, new_names:list<string>, carried:list<string>, dropped:list<string>, note:string}
     */
    public static function apply(string $gedcom, array $names, string $note): array
    {
        $gedcom = trim(str_replace(["\r\n", "\r"], "\n", $gedcom));
        $blocks = self::blocks($gedcom);
        $head   = array_shift($blocks);

        if ($head === null || preg_match('/^0 @[^@]+@ INDI\b/', $head) !== 1) {
            throw new ApiException(422, 'The record is not an individual.');
        }

        $old_names = [];
        $carried   = [];
        $dropped   = [];
        $first     = null;
        $kept      = [];

        foreach ($blocks as $block) {
            if (!str_starts_with($block, '1 NAME')) {
                $kept[] = $block;
                continue;
            }

            $first ??= count($kept);
            $old_names[] = $block;

            foreach (self::subBlocks($block) as $sub) {
                $tag = self::tag($sub);

                if ($tag === 'RESN') {
                    throw new ApiException(409, 'A name in webtrees carries a restriction (RESN). Edit it in webtrees.');
                }

                if (in_array($tag, self::CARRIED_TAGS, true)) {
                    $carried[] = $sub;
                } else {
                    $dropped[] = $sub;
                }
            }
        }

        $new_names = array_map(self::nameBlock(...), $names);

        if (array_map(self::withoutCarried(...), $old_names) === $new_names) {
            throw new ApiException(409, 'webtrees already has exactly these names.');
        }

        // Citations and notes of the old names support the original text, which now
        // shows as the first new name.
        $with_carried    = $new_names;
        $with_carried[0] = implode("\n", [$new_names[0], ...$carried]);

        array_splice($kept, $first ?? 0, 0, $with_carried);
        $kept[] = $note;

        return [
            'gedcom'    => implode("\n", [$head, ...$kept]),
            'old_names' => $old_names,
            'new_names' => $with_carried,
            'carried'   => $carried,
            'dropped'   => $dropped,
            'note'      => $note,
        ];
    }

    /**
     * Undo an earlier name edit on the record as it is now.
     *
     * Puts back the NAME entries from before the edit and removes the note the edit
     * added. Refuses when the names were changed again after the edit.
     *
     * @return array{gedcom:string, old_names:list<string>, new_names:list<string>}
     */
    public static function revert(string $current, string $before, string $after): array
    {
        $current = self::blocks(trim(str_replace(["\r\n", "\r"], "\n", $current)));
        $before  = self::blocks(trim(str_replace(["\r\n", "\r"], "\n", $before)));
        $after   = self::blocks(trim(str_replace(["\r\n", "\r"], "\n", $after)));
        $head    = array_shift($current);

        $is_name = static fn (string $block): bool => str_starts_with($block, '1 NAME');

        $now_names = array_values(array_filter($current, $is_name));

        if ($now_names !== array_values(array_filter($after, $is_name))) {
            throw new ApiException(409, 'The names changed in webtrees after this edit. Undo it by hand in webtrees.');
        }

        $old_names = array_values(array_filter($before, $is_name));
        $added     = array_values(array_filter(
            array_diff($after, $before),
            static fn (string $block): bool => str_starts_with($block, '1 NOTE Names split from the Ancestry text by Open Roots Review'),
        ));

        $kept  = [];
        $first = null;

        foreach ($current as $block) {
            if ($is_name($block)) {
                $first ??= count($kept);
            } elseif (!in_array($block, $added, true)) {
                $kept[] = $block;
            }
        }

        array_splice($kept, $first ?? 0, 0, $old_names);

        return [
            'gedcom'    => implode("\n", [$head, ...$kept]),
            'old_names' => $now_names,
            'new_names' => $old_names,
        ];
    }

    /**
     * Split a record into its level-0 line and its level-1 structures.
     *
     * @return list<string>
     */
    public static function blocks(string $gedcom): array
    {
        return preg_split('/\n(?=[01] )/', $gedcom) ?: [];
    }

    /**
     * The level-2 structures inside a level-1 structure, with their deeper lines.
     *
     * @return list<string>
     */
    private static function subBlocks(string $block): array
    {
        $parts = preg_split('/\n(?=2 )/', $block) ?: [];
        array_shift($parts);

        return $parts;
    }

    private static function withoutCarried(string $block): string
    {
        $parts = preg_split('/\n(?=2 )/', $block) ?: [];
        $first = array_shift($parts);
        $rest  = array_filter($parts, static fn (string $sub): bool => !in_array(self::tag($sub), self::CARRIED_TAGS, true));

        return implode("\n", [$first, ...$rest]);
    }

    private static function tag(string $line): string
    {
        return preg_match('/^\d+ (?:@[^@]+@ )?(\S+)/', $line, $match) === 1 ? $match[1] : '';
    }

    private static function part(mixed $value, string $field, int $index): string
    {
        if ($value === null) {
            return '';
        }

        if (!is_string($value)) {
            throw new ApiException(422, 'Name ' . ($index + 1) . ': ' . $field . ' must be text.');
        }

        // "/" marks the surname in GEDCOM and "@" starts a pointer, so neither may
        // appear inside a part. Control characters would break the line structure.
        if (mb_strlen($value) > self::MAX_PART || preg_match('/[\/@\x00-\x1f\x7f]/', $value) === 1) {
            throw new ApiException(422, 'Name ' . ($index + 1) . ': ' . $field . ' must be at most ' . self::MAX_PART . ' characters, without "/", "@" or control characters.');
        }

        return trim(preg_replace('/ +/', ' ', $value) ?? '');
    }
}
