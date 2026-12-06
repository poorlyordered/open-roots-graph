<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

/**
 * Builds the JSON shape of individuals, families and sources from their GEDCOM text.
 *
 * Pure PHP with no webtrees dependencies. The controllers add the webtrees-only
 * parts (tree name, last change, pending flag).
 */
final class RecordSerializer
{
    /** Level-1 tags reported in their own fields rather than as facts. */
    private const array NON_FACT_TAGS = [
        'NAME', 'SEX', 'FAMC', 'FAMS', 'HUSB', 'WIFE', 'CHIL', 'SOUR', 'NOTE', 'OBJE',
        'REFN', 'CHAN', '_UID', 'UID', 'RIN', 'AFN', 'RFN', '_APID', 'RESN',
    ];

    /**
     * @return array<string,mixed>
     */
    public static function individual(string $gedcom): array
    {
        $structures = GedcomParser::structures($gedcom);
        $names      = [];
        $child_of   = [];
        $spouse_in  = [];
        $sex        = 'U';

        foreach ($structures as $structure) {
            switch ($structure['tag']) {
                case 'NAME':
                    $names[] = [
                        'value'   => $structure['value'],
                        'display' => trim(preg_replace('/\s+/', ' ', str_replace('/', '', $structure['value'])) ?? ''),
                        'given'   => GedcomParser::childValue($structure['lines'], 'GIVN'),
                        'surname' => GedcomParser::childValue($structure['lines'], 'SURN'),
                        'suffix'  => GedcomParser::childValue($structure['lines'], 'NSFX'),
                        'type'    => GedcomParser::childValue($structure['lines'], 'TYPE'),
                    ];
                    break;

                case 'SEX':
                    $sex = $structure['value'] !== '' ? $structure['value'] : 'U';
                    break;

                case 'FAMC':
                    if (GedcomParser::isPointer($structure['value'])) {
                        $child_of[] = [
                            'family'   => trim($structure['value'], '@'),
                            'pedigree' => GedcomParser::childValue($structure['lines'], 'PEDI'),
                        ];
                    }
                    break;

                case 'FAMS':
                    if (GedcomParser::isPointer($structure['value'])) {
                        $spouse_in[] = trim($structure['value'], '@');
                    }
                    break;
            }
        }

        return [
            ...self::common($gedcom, $structures),
            'names'     => $names,
            'sex'       => $sex,
            'child_of'  => $child_of,
            'spouse_in' => $spouse_in,
            'facts'     => self::facts($structures),
        ];
    }

    /**
     * @return array<string,mixed>
     */
    public static function family(string $gedcom): array
    {
        $structures = GedcomParser::structures($gedcom);
        $husband    = null;
        $wife       = null;
        $children   = [];

        foreach ($structures as $structure) {
            if (!GedcomParser::isPointer($structure['value'])) {
                continue;
            }

            $xref = trim($structure['value'], '@');

            match ($structure['tag']) {
                'HUSB'  => $husband ??= $xref,
                'WIFE'  => $wife ??= $xref,
                'CHIL'  => $children[] = $xref,
                default => null,
            };
        }

        return [
            ...self::common($gedcom, $structures),
            'husband'  => $husband,
            'wife'     => $wife,
            'children' => $children,
            'facts'    => self::facts($structures),
        ];
    }

    /**
     * @return array<string,mixed>
     */
    public static function source(string $gedcom): array
    {
        $structures   = GedcomParser::structures($gedcom);
        $fields       = ['TITL' => null, 'AUTH' => null, 'PUBL' => null, 'ABBR' => null, 'TEXT' => null];
        $repositories = [];

        foreach ($structures as $structure) {
            if (array_key_exists($structure['tag'], $fields) && $fields[$structure['tag']] === null) {
                $fields[$structure['tag']] = $structure['value'];
            }

            if ($structure['tag'] === 'REPO' && GedcomParser::isPointer($structure['value'])) {
                $repositories[] = [
                    'repository'  => trim($structure['value'], '@'),
                    'call_number' => GedcomParser::childValue($structure['lines'], 'CALN'),
                ];
            }
        }

        return [
            ...self::common($gedcom, $structures),
            'title'        => $fields['TITL'],
            'author'       => $fields['AUTH'],
            'publication'  => $fields['PUBL'],
            'abbreviation' => $fields['ABBR'],
            'text'         => $fields['TEXT'],
            'repositories' => $repositories,
        ];
    }

    /**
     * A version string that changes whenever the record's GEDCOM changes.
     */
    public static function version(string $gedcom): string
    {
        return sha1(str_replace(["\r\n", "\r"], "\n", $gedcom));
    }

    /**
     * @param list<array{tag:string, value:string, lines:list<array<string,mixed>>}> $structures
     *
     * @return array<string,mixed>
     */
    private static function common(string $gedcom, array $structures): array
    {
        $header    = GedcomParser::header($gedcom);
        $notes       = [];
        $media       = [];
        $restriction = null;
        $citations = GedcomParser::citations([['level' => 0, 'xref' => null, 'tag' => $header['type'], 'value' => ''], ...self::topLevelLines($structures)]);

        foreach ($structures as $structure) {
            if ($structure['tag'] === 'NOTE') {
                $notes[] = GedcomParser::isPointer($structure['value'])
                    ? ['note' => trim($structure['value'], '@'), 'text' => null]
                    : ['note' => null, 'text' => $structure['value']];
            } elseif ($structure['tag'] === 'OBJE' && GedcomParser::isPointer($structure['value'])) {
                $media[] = trim($structure['value'], '@');
            } elseif ($structure['tag'] === 'RESN') {
                $restriction ??= $structure['value'];
            }
        }

        return [
            'xref'         => $header['xref'],
            'type'         => $header['type'],
            'version'      => self::version($gedcom),
            'external_ids' => GedcomParser::externalIds($gedcom),
            'citations'    => $citations,
            'notes'        => $notes,
            'media'        => $media,
            'restriction'  => $restriction,
        ];
    }

    /**
     * @param list<array{tag:string, value:string, lines:list<array<string,mixed>>}> $structures
     *
     * @return list<array<string,mixed>>
     */
    private static function facts(array $structures): array
    {
        $facts = [];

        foreach ($structures as $structure) {
            if (in_array($structure['tag'], self::NON_FACT_TAGS, true)) {
                continue;
            }

            $lines   = $structure['lines'];
            $facts[] = [
                'tag'       => $structure['tag'],
                'value'     => $structure['value'] !== '' ? $structure['value'] : null,
                'type'      => GedcomParser::childValue($lines, 'TYPE'),
                'date'      => GedcomParser::childValue($lines, 'DATE'),
                'place'     => GedcomParser::childValue($lines, 'PLAC'),
                'citations' => GedcomParser::citations($lines),
                'gedcom'    => self::linesToGedcom($lines),
            ];
        }

        return $facts;
    }

    /**
     * All lines of the record below level 0, flattened.
     *
     * @param list<array{tag:string, value:string, lines:list<array<string,mixed>>}> $structures
     *
     * @return list<array<string,mixed>>
     */
    private static function topLevelLines(array $structures): array
    {
        return array_merge(...array_map(static fn (array $structure): array => $structure['lines'], $structures));
    }

    /**
     * @param list<array<string,mixed>> $lines
     */
    private static function linesToGedcom(array $lines): string
    {
        return implode("\n", array_map(
            static fn (array $line): string => $line['level'] . ' ' . ($line['xref'] !== null ? $line['xref'] . ' ' : '') . $line['tag'] . ($line['value'] !== '' ? ' ' . $line['value'] : ''),
            $lines,
        ));
    }
}
