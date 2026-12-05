"""Public, fictional records only. Never substitute a GEDCOM-derived profile here."""
PERSON = {
    "id": "demo-alex-example",
    "name": "Alex Example (fictional)",
    "birth_date": "1900",
    "birth_place": "Example Township",
    "death_date": "",
    "death_place": "",
}
SOURCE = {
    "key": "demo-ledger",
    "title": "Fictional Example Township birth ledger",
    "url": "synthetic://example/birth-ledger",
    "repository": "Bundled synthetic training fixture",
    "record_locator": "Demo volume 1, page 12, entry 7",
    "relevance": "Fictional entry: Alex Example, born 1 January 1900 in Example Township. This is invented test evidence, not a historical record.",
}
GOALS = {
    "resolve_birth": "Compare the fictional person's birth information with the supplied fictional ledger. Propose a source-backed refinement if warranted.",
    "research_plan": "Write a genealogy research plan for this fictional person. Separate facts, hypotheses, conflicts and next steps.",
    "find_sources": "Find relevant public genealogy research guides or record collections for researching a hypothetical person born around 1900. Do not search for this fictional person as if real.",
}
