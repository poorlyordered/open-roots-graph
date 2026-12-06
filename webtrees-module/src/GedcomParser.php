<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

/**
 * Turns the GEDCOM text of one record into plain arrays.
 *
 * Pure PHP with no webtrees dependencies, so it can be unit-tested on its own.
 */
final class GedcomParser
{
    private const string LINE_REGEX = '/^(\d+) (?:(@[^@]+@) )?(\S+)(?: (.*))?$/';

    /**
     * @return list<array{level:int, xref:string|null, tag:string, value:string}>
     */
    public static function lines(string $gedcom): array
    {
        $lines = [];

        foreach (preg_split('/\r\n|\r|\n/', $gedcom) ?: [] as $line) {
            if (preg_match(self::LINE_REGEX, $line, $match) === 1) {
                $lines[] = [
                    'level' => (int) $match[1],
                    'xref'  => $match[2] !== '' ? $match[2] : null,
                    'tag'   => $match[3],
                    'value' => $match[4] ?? '',
                ];
            }
        }

        return $lines;
    }

    /**
     * The level-0 line: record type and XREF (without the @ signs).
     *
     * @return array{xref:string, type:string}
     */
    public static function header(string $gedcom): array
    {
        $lines = self::lines($gedcom);
        $first = $lines[0] ?? null;

        if ($first === null || $first['level'] !== 0) {
            return ['xref' => '', 'type' => ''];
        }

        return [
            'xref' => trim((string) $first['xref'], '@'),
            'type' => $first['tag'],
        ];
    }

    /**
     * Level-1 structures of a record (facts, links, names), each with its sub-lines.
     *
     * @return list<array{tag:string, value:string, lines:list<array{level:int, xref:string|null, tag:string, value:string}>}>
     */
    public static function structures(string $gedcom): array
    {
        $structures = [];
        $current    = null;

        foreach (self::lines($gedcom) as $line) {
            if ($line['level'] === 0) {
                continue;
            }

            if ($line['level'] === 1) {
                if ($current !== null) {
                    $structures[] = $current;
                }

                $current = ['tag' => $line['tag'], 'value' => $line['value'], 'lines' => [$line]];

                continue;
            }

            if ($current !== null) {
                $current['lines'][] = $line;
            }
        }

        if ($current !== null) {
            $structures[] = $current;
        }

        return array_map(
            static fn (array $structure): array => [...$structure, 'value' => self::fullValue($structure['lines'], 0)],
            $structures,
        );
    }

    /**
     * A line's value with its CONT and CONC continuation lines joined on.
     *
     * @param list<array{level:int, xref:string|null, tag:string, value:string}> $lines
     */
    public static function fullValue(array $lines, int $index): string
    {
        $value = $lines[$index]['value'];
        $child = $lines[$index]['level'] + 1;

        for ($i = $index + 1, $count = count($lines); $i < $count; $i++) {
            $line = $lines[$i];

            if ($line['level'] < $child) {
                break;
            }

            if ($line['level'] === $child && $line['tag'] === 'CONT') {
                $value .= "\n" . $line['value'];
            } elseif ($line['level'] === $child && $line['tag'] === 'CONC') {
                $value .= $line['value'];
            }
        }

        return $value;
    }

    /**
     * Value of the first direct child line with this tag, e.g. DATE or PLAC under BIRT.
     *
     * @param list<array{level:int, xref:string|null, tag:string, value:string}> $lines
     */
    public static function childValue(array $lines, string $tag): string|null
    {
        $parent = $lines[0]['level'] ?? 0;

        foreach ($lines as $index => $line) {
            if ($index === 0) {
                continue;
            }

            if ($line['level'] <= $parent) {
                break;
            }

            if ($line['level'] === $parent + 1 && $line['tag'] === $tag) {
                return self::fullValue($lines, $index);
            }
        }

        return null;
    }

    /**
     * Source citations directly under a structure (level + 1 SOUR @Sx@ lines).
     *
     * @param list<array{level:int, xref:string|null, tag:string, value:string}> $lines
     *
     * @return list<array{source:string, page:string|null, quality:string|null, ancestry_record_id:string|null, text:string|null}>
     */
    public static function citations(array $lines): array
    {
        $parent    = $lines[0]['level'] ?? 0;
        $citations = [];
        $count     = count($lines);

        for ($i = 1; $i < $count; $i++) {
            $line = $lines[$i];

            if ($line['level'] !== $parent + 1 || $line['tag'] !== 'SOUR' || !self::isPointer($line['value'])) {
                continue;
            }

            $block = [$line];

            for ($j = $i + 1; $j < $count && $lines[$j]['level'] > $line['level']; $j++) {
                $block[] = $lines[$j];
            }

            $citations[] = [
                'source'             => trim($line['value'], '@'),
                'page'               => self::childValue($block, 'PAGE'),
                'quality'            => self::childValue($block, 'QUAY'),
                'ancestry_record_id' => self::childValue($block, '_APID'),
                'text'               => self::dataText($block),
            ];
        }

        return $citations;
    }

    /**
     * External IDs on a record: REFN (with TYPE), Ancestry _APID values, and webtrees/legacy UIDs.
     *
     * @return list<array{type:string, value:string}>
     */
    public static function externalIds(string $gedcom): array
    {
        $ids = [];

        foreach (self::structures($gedcom) as $structure) {
            if ($structure['tag'] === 'REFN') {
                $ids[] = [
                    'type'  => self::childValue($structure['lines'], 'TYPE') ?? 'REFN',
                    'value' => $structure['value'],
                ];
            } elseif (in_array($structure['tag'], ['_UID', 'UID', 'RIN', 'AFN', 'RFN'], true)) {
                $ids[] = ['type' => $structure['tag'], 'value' => $structure['value']];
            } elseif ($structure['tag'] === '_APID') {
                $ids[] = ['type' => 'ANCESTRY_APID', 'value' => $structure['value']];
            }
        }

        return $ids;
    }

    /**
     * Ancestry tree details from a GEDCOM header (HEAD > SOUR > _TREE).
     *
     * @return array{name:string|null, tree_id:string|null}|null
     */
    public static function ancestryTree(string $header_gedcom): array|null
    {
        $lines = self::lines($header_gedcom);

        foreach ($lines as $index => $line) {
            if ($line['tag'] === '_TREE') {
                $block = [$line];

                for ($j = $index + 1, $count = count($lines); $j < $count && $lines[$j]['level'] > $line['level']; $j++) {
                    $block[] = $lines[$j];
                }

                return [
                    'name'    => $line['value'] !== '' ? $line['value'] : null,
                    'tree_id' => self::childValue($block, 'RIN'),
                ];
            }
        }

        return null;
    }

    public static function isPointer(string $value): bool
    {
        return preg_match('/^@[^@#]+@$/', $value) === 1;
    }

    /**
     * @param list<array{level:int, xref:string|null, tag:string, value:string}> $block
     */
    private static function dataText(array $block): string|null
    {
        foreach ($block as $index => $line) {
            if ($line['tag'] === 'TEXT') {
                return self::fullValue($block, $index);
            }
        }

        return null;
    }
}
