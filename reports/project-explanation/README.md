# Complete Project Explanation

- `PropertySphere_Complete_Project_Explanation.pdf` — the deliverable (cover, table of contents with verified page numbers, 17 chapters, 4 appendices, diagrams, screenshots, interview preparation).
- `PropertySphere_Complete_Project_Explanation.md` — editable source (concatenation of `content/*.md` + generated appendices).
- `content/` — hand-written chapters. `diagrams/` and `generated/` — produced by the build from the code and the live database schema.
- `build/` — reproducible pipeline: `python build/build.py` (needs `markdown pymupdf pypdf`, Node + Playwright Chromium, and the dev PostgreSQL for the ER diagram and data dictionary). It renders twice so the table of contents carries real page numbers, merges an unnumbered cover, and asserts the numbers converge.

Verification performed on the built PDF: opens with PyMuPDF (54 pages); all 92 table-of-contents entries land on the page they name (checked against each page's footer number); no placeholder text; every diagram and screenshot rendered (visually inspected); selectable text.
Honesty: the document states throughout that nothing is deployed, Docker/CI have not been run, no demo video exists and integrations are sandboxes.
Screenshots come from repeated E2E runs on the dev database, so the lists contain many test rows.
