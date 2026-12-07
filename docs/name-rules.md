# Name rules

These rules say how a person's name moves from the research graph (Neo4j) into the decided tree (webtrees).

Ancestry exports often hold notes inside the name field, for example "(Birth Name ...)", "Nee ...", nicknames in quotes, or markers like "4th Ggm". GEDCOM and webtrees have a proper place for each of these things. The rules below put each piece in its place.

The examples use invented names. Real family data does not go in this repository, because the repository is public.

## Principles

1. **The graph keeps the original text.** Never rewrite the name that came from Ancestry in Neo4j. A structured split is a new claim that sits next to the original text.
2. **webtrees gets the decided version.** Only a split that the user has approved goes into webtrees. It goes in as a pending change: Review › Names › Apply to webtrees shows the change, then sends it, and the change waits in webtrees' Pending changes until it is accepted there.
3. **Never split silently.** The import flags every name that matches a pattern in this document. A flagged name goes on a review list. If a rule below is marked **Decided**, propose that split. If a name is unclear, ask.
4. **Keep a record of the change.** Each split person gets a note in webtrees with this content:
   - the original Ancestry text, exactly as it was
   - the date of the split
   - who decided it
   - any assumption that was made
5. **Follow the published standards.** The rules below follow GEDCOM 7, the webtrees documentation and common professional practice. The sources are listed at the end.
6. **The first name entry is the one that shows.** webtrees shows the first NAME of a person in charts, lists and search results. The order of the NAME entries therefore matters.

## Which name shows first

| Person | First name entry | Other entries | Status |
|---|---|---|---|
| Any woman with a known birth surname | Birth name (`TYPE birth`, or no type) | Each married name (`TYPE married`), in order of marriage when known | **Decided** |
| A woman whose married name is not written anywhere | Birth name | A married name with her husband's surname, with a note that it is assumed | **Decided** |
| A person who was adopted | Adopted name (`TYPE adopted`) | Birth name (`TYPE birth`) | **Decided** |
| A woman who was adopted | Adopted name | Birth name, then married names | **Decided** |
| A woman with an unknown birth surname | Given name with an empty surname, for example `Mary //` (webtrees shows the surname as unknown) | Each married name (`TYPE married`) | **Decided** |
| Anyone else | The name as recorded | Variants (`TYPE aka`) | Proposed |

## Patterns

Each pattern below shows how to recognise the case, what to do with it, and an example.

### Decided by the user

**"Nee" marks the maiden name.** This is the convention that was used to build the tree. The surname after "Nee" is the birth surname. The surname before "Nee" is a married surname. A surname in parentheses after the maiden name is another married surname.

> `Mary (Molly) Jones Nee Smith (Brown)` →
> `Mary "Molly" /Smith/` (birth, NICK Molly), `Mary /Jones/` (married), `Mary /Brown/` (married)

**"(Birth Name X)" and "(Adopted Name)".** The text in parentheses gives the birth name. The rest of the name is the adopted name.

> `John Paul (Peter Gray Birth Name) White (Adopted Name)` →
> `John Paul /White/` (adopted), `Peter /Gray/` (birth)

If the birth name is given only partly, for example as an initial, ask for the full form.

**Record the adoption itself, not only the names.** Give the person a link to the birth family marked `PEDI birth`. When the adoptive parents are known, add a link to their family marked `PEDI adopted`, and an adoption event (`ADOP`) that points to that family:

```
1 FAMC @F1@
2 PEDI birth
1 FAMC @F2@
2 PEDI adopted
1 ADOP
2 FAMC @F2@
3 ADOP BOTH
```

When the adoptive parents are not known, still record that the adoption happened, with `1 ADOP Y` and a note saying the adoptive parents are not yet identified.

GEDCOM 7 has no `adopted` name type. webtrees adds it, so it is safe inside webtrees, but another program may show it as "other" after an export.

**"(Infant Adoption X)".** X is the adopted surname. Keep the given name, but write in the note that keeping it is an assumption.

> `Paul (Infant Adoption Green) Gray` →
> `Paul /Green/` (adopted), `Paul /Gray/` (birth)

**Several surnames separated by ";".** The first surname is the adopted or birth surname. The surnames after it are married surnames, in order. Check each married surname against the person's marriages in the graph. Record in the note any married surname that has no marriage behind it.

> `Ann Marie (Birth Name Ruth Gray) Hill ; Stone; Baker` →
> `Ann Marie /Hill/` (adopted), `Ruth /Gray/` (birth), `Ann Marie /Stone/` (married), `Ann Marie /Baker/` (married)

**A nickname in quotes.** Keep the nickname in quotes in the name, and also put it in `NICK`. Keep it out of `GIVN`. The webtrees FAQ recommends both places: the quoted form shows the nickname in the displayed name, and `NICK` keeps it as data.

> `Mary Ann "Polly" Smith` → `1 NAME Mary Ann "Polly" /Smith/`, `2 GIVN Mary Ann`, `2 NICK Polly`

**Unknown parts.** Leave an unknown part empty. Do not invent a placeholder such as "Unknown", "NN" or "?" in the name. Explain the gap in a note.

### Proposed, waiting for the user's OK

**A given name in parentheses.** This is usually a nickname or the name the person used. Treat it as a nickname, written as above, when the text is a short form of the name, for example "(Judy)" after "Judith". Ask when the name in parentheses is a different name, for example "(Sarah)" after "Lucinda". That could be a middle name the person went by, or it could be a mistake.

**A surname in parentheses.** The meaning varies: it can be a maiden name, a married name or an alias. Always ask. Suggest an answer from the person's families in the graph:
- If a parent has that surname, it is probably the birth surname.
- If a spouse has that surname, it is probably a married surname.

**A full name in parentheses.** An example is `Robert (Thomas Gray) White`. This can be a birth name, an alias or a confusion with another person. Always ask.

**Suffix.** Jr, Sr, II, III, IV and V go to `NSFX`. Remove the suffix from the given name and the surname.

> `John Smith Jr` → `John /Smith/`, NSFX Jr

**Prefix.** Dr, Rev, Capt and similar titles go to `NPFX`. Keep only the highest or preferred title. A woman listed as "Mrs" with a husband's surname has an unknown birth surname. Record her as described under "Which name shows first": an empty birth surname first, then the married name.

**Two forms separated by "\\" or "/".** Examples are `Maria \ Marie` and `Hatfield\Fraley`. The first form is the main name. Each other form becomes an extra name with `TYPE aka`.

**Research markers.** Examples are a number in front of the name ("6."), "4th Ggm", "(1) Dna", "*" and "?". These are notes, not parts of the name. Remove them from the name. Keep them in the person's note. A "?" for an unknown given name becomes an empty given name.

**Stray punctuation.** Remove a period that follows a whole word, for example `Emma. S.` → `Emma S.`. Keep periods after initials. Remove a trailing comma or period after a surname. Do not expand initials or abbreviations: "Jas." stays "Jas.", not "James".

### Places

Place names follow the same principles: keep the original text in the graph, and put the decided form in webtrees.

**Format.** Write places from the smallest part to the largest, separated by commas: `Town, Name County, State, USA`. Write the word "County" in full. Write the state in full. End every place with the country.

> `Muncie, Delaware, Indiana, USA` → `Muncie, Delaware County, Indiana, USA`
> `Milwaukee, Wisconsin USA` → `Milwaukee, Milwaukee County, Wisconsin, USA`

**As at the time.** Use the town, county, state and country as they were when the event happened, not the modern ones.

**Leave out levels that are not known.** Do not guess a town. A place that is known only to the county or state starts at that level, for example `Adams County, Wisconsin, USA` or `Texas, USA`. A township is written as `Name Township`.

**Places that are not part of a county.** An independent city, such as the City of St. Louis, has no county: `St. Louis, Missouri, USA`. Do not mix it up with the county of the same name.

**Buildings and details go elsewhere.** A hospital, church, cemetery or street goes in the event's `ADDR`, not in the place. A census district or similar record detail goes in a note on the event.

> `Janesville, Rock, Wisconsin - Mercy Hospital` → `2 PLAC Janesville, Rock County, Wisconsin, USA`, `2 ADDR Mercy Hospital`

**Corrections.** Fix a misspelt town name. Ask before changing a county or state that looks wrong, and before filling in a place that has no state.

## Checklist for each copied person

1. Does the name match any pattern above? If yes, put it on the review list.
2. Apply the decided rules. Ask about anything else.
3. Put the name entries in the order given in "Which name shows first".
4. Add the note with the original text.
5. After the import, check that every name entry can be found with search.

## Sources

- Elizabeth Shown Mills, Evidence Explained, [A Dozen Conventions](https://evidenceexplained.com/node/1506): maiden names in parentheses, nicknames in quotes, no placeholder for an unknown maiden name, abbreviations kept as written.
- [GEDCOM 7 name types](https://gedcom.io/terms/v7/enumset-NAME-TYPE) and the [GEDCOM technical FAQs](https://gedcom.io/techfaqs): NICK, AKA names, adoption with `ADOP` and `FAMC`.
- [webtrees FAQ: nicknames](https://webtrees.net/faq/nicknames): put the nickname in the name and in NICK.
- New Zealand Society of Genealogists, [Recording conventions](https://genealogy.org.nz/filescust/CMS/Getting%20It%20Right/2-2%20Recording%20conventions.pdf): women by maiden name, unknown surnames, nicknames, variants, places as they were at the time.
- FamilySearch community answers on [women's names](https://community.familysearch.org/en/discussion/comment/498330) and [infant adoption](https://community.familysearch.org/en/discussion/comment/498319/).
