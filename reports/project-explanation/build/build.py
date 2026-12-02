"""Builds PropertySphere_Complete_Project_Explanation.{md,pdf}.
Pipeline: diagrams + data dictionary (from the live DB) -> concatenate content/*.md + generated appendices -> HTML -> Chromium PDF
(two passes so the table of contents carries real page numbers) -> verification with PyMuPDF.
Run:  python build.py          (needs: markdown, pymupdf, pypdf; Node + Playwright Chromium; PostgreSQL for the ER/dictionary)
"""
from __future__ import annotations

import datetime
import html
import json
import re
import subprocess
import sys
from pathlib import Path

import markdown
import pymupdf
from pypdf import PdfWriter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                      # reports/project-explanation
REPO = ROOT.parent.parent
OUT_MD = ROOT / "PropertySphere_Complete_Project_Explanation.md"
OUT_PDF = ROOT / "PropertySphere_Complete_Project_Explanation.pdf"
TMP = HERE / "tmp"
TMP.mkdir(exist_ok=True)


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def git(*a):
    return subprocess.run(["git", "-C", str(REPO), *a], capture_output=True, text=True).stdout.strip()


# ----------------------------------------------------------------------------------------------- generated appendices
def appendix_api() -> str:
    spec = json.loads((REPO / "docs/api/openapi.json").read_text(encoding="utf-8"))
    rows = ["| Method | Path | Summary | Access |", "|---|---|---|---|"]
    for path, item in spec["paths"].items():
        for method, op in item.items():
            sec = op.get("security")
            access = "public" if sec == [] else "webhook HMAC" if sec and "webhookSignature" in sec[0] else "bearer JWT"
            summ = op.get("summary", "").replace("|", "\\|")
            rows.append(f"| {method.upper()} | `{path}` | {summ} | {access} |")
    return "\n".join(rows)


def appendix_evidence() -> str:
    rows = ["| File | Size |", "|---|---|"]
    base = REPO / "evidence"
    for p in sorted(base.rglob("*")):
        if p.is_file() and "reports" not in p.parts:
            rows.append(f"| `evidence/{p.relative_to(base).as_posix()}` | {p.stat().st_size:,} B |")
    return "\n".join(rows)


COVERAGE = """| # | Requested section | Where |
|---|---|---|
| 1 | Cover | Cover page |
| 2 | Table of contents | Contents |
| 3 | Executive summary | 1 |
| 4–6 | Problem statement · business objectives · real-estate domain | 2.1 · 2.2 · 2.3 |
| 7–9 | User roles · functional · non-functional requirements | 3.1 · 3.2 · 3.3 |
| 10–14 | Architecture · diagram · service boundaries · technology and reasons · project structure | 4 · 4.1 · 4.2 · 4.4 · 4.5 |
| 15–17 | Database design · ER diagram · data dictionary | 5 · 5.1 · 5.6 and Appendix A |
| 18–20 | Property management · ownership · units | 6.1 |
| 21 | Listings | 6.2 |
| 22–24 | Property search · filters · location search | 6.3, 7.2 |
| 25–26 | Inquiries · site visits | 6.4 |
| 27–29 | Rental applications · review · approval/rejection | 6.5 |
| 30–33 | Lease lifecycle · activation · renewals · overlapping-lease prevention | 6.6 · 6.7 · 6.6 · 6.8 |
| 34–38 | Rent schedules · payments · arrears · deposits · reconciliation | 6.9 · 6.10 · 6.9, 7.3 · 6.10 · 6.10 |
| 39–41 | Maintenance · facility management · work orders | 6.12 |
| 42 | Documents | 6.11 |
| 43–44 | Maps integration · geospatial search | 7.1 · 7.2 |
| 45–49 | Analytics · occupancy · rental yield · maintenance cost · valuation assumptions | 7.3 |
| 50–54 | Authorization · ownership checks · tenant permissions · secure document access · audit history | 8.2 · 8.3 · 8.4 · 8.5 · 8.7 |
| 55–62 | Express · FastAPI · frontend · PostgreSQL · Redis · workers · integrations · real vs mocked | 9.1 – 9.8 |
| 63 | Security | 8 (summary 8.8) |
| 64–66 | Testing · concurrency testing · performance benchmarks | 10.1–10.2 · 10.3 · 10.4 |
| 67–71 | Docker · Windows local setup · Git · CI/CD · API documentation | 11.1 – 11.5 |
| 72–74 | Deployment · monitoring · backup and restore | 12.1 · 12.2 · 12.3 |
| 75–76 | Incident simulations · root-cause analyses | 13 |
| 77–80 | Assessments status · capstone verification · screenshots · demo video | 14.1 · 14.2 · 14.3 · 14.4 |
| 81–83 | Challenges · known limitations · future improvements | 15.1 · 15.2 · 15.3 |
| 84–88 | Interview preparation · 30-second · 2-minute · 5-minute · Q&A | 16 · 16.1 · 16.2 · 16.3 · 16.4 |
| 89 | Conclusion | 17 |
"""


LIST_RE = re.compile(r"^\s*(\d+\.|[-*])\s+")


def blank_before_lists(text: str) -> str:
    """Markdown needs a blank line before a list that follows a paragraph line; insert it (outside code fences / tables)."""
    out, fence, prev = [], False, ""
    for line in text.split("\n"):
        if line.strip().startswith("```"):
            fence = not fence
        if not fence and LIST_RE.match(line) and prev.strip() and not LIST_RE.match(prev) and not prev.lstrip().startswith(("|", "!", "#", ">")) and not prev.startswith(("    ", "\t")):
            out.append("")
        out.append(line)
        prev = line
    return "\n".join(out)


def assemble_markdown() -> str:
    parts = [p.read_text(encoding="utf-8") for p in sorted((ROOT / "content").glob("*.md"))]
    body = blank_before_lists("\n\n".join(parts))
    body += "\n\n---\n\n## Appendix A. Data dictionary (generated from the live schema)\n\n" + (ROOT / "generated/data-dictionary.md").read_text(encoding="utf-8")
    body += "\n\n---\n\n## Appendix B. API operations (generated from docs/api/openapi.json)\n\n" + appendix_api()
    body += "\n\n---\n\n## Appendix C. Evidence index\n\nFiles under `evidence/` produced by real runs (screenshots, test output, logs). Nothing here is fabricated or hand-edited.\n\n" + appendix_evidence()
    body += "\n\n---\n\n## Appendix D. Coverage map of the requested sections\n\n" + COVERAGE
    return body


# ----------------------------------------------------------------------------------------------- HTML
CSS = """
@page { size: A4; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; font-size: 10.2pt; line-height: 1.45; color: #0f172a; margin: 0; }
h1,h2,h3,h4 { font-family: 'Segoe UI', Arial, sans-serif; color: #0b2a6b; line-height: 1.2; }
h2 { font-size: 20pt; border-bottom: 3px solid #1d4ed8; padding-bottom: 6px; margin: 0 0 14px; page-break-before: always; }
h2.first { page-break-before: auto; }
h3 { font-size: 13.5pt; margin: 20px 0 6px; page-break-after: avoid; }
h4 { font-size: 11pt; margin: 14px 0 4px; page-break-after: avoid; color: #1e3a8a; }
p { margin: 6px 0; orphans: 3; widows: 3; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 12px; font-size: 8.8pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th { background: #1e3a8a; color: white; text-align: left; padding: 4px 6px; font-weight: 600; }
td { border: 1px solid #cbd5e1; padding: 3px 6px; vertical-align: top; }
tr:nth-child(even) td { background: #f8fafc; }
code { font-family: Consolas, 'Courier New', monospace; font-size: 8.6pt; background: #f1f5f9; padding: 0 3px; border-radius: 3px; word-break: break-word; }
pre { background: #0f172a; color: #e2e8f0; padding: 10px; border-radius: 6px; font-size: 8.4pt; line-height: 1.35; overflow: hidden; white-space: pre-wrap; page-break-inside: avoid; }
pre code { background: none; color: inherit; padding: 0; }
blockquote { border-left: 4px solid #1d4ed8; background: #eff6ff; margin: 10px 0; padding: 6px 12px; }
figure { margin: 12px 0; text-align: center; page-break-inside: avoid; }
figure img { max-width: 100%; max-height: 17cm; border: 1px solid #e2e8f0; }
figure img.shot { max-height: 11.5cm; }
figcaption { font-size: 8.8pt; color: #475569; margin-top: 4px; }
ul, ol { margin: 6px 0 6px 20px; padding: 0; }
li { margin: 2px 0; }
hr { border: 0; border-top: 1px solid #e2e8f0; margin: 14px 0; }
.toc { font-size: 10pt; }
.toc div { display: flex; align-items: baseline; }
.toc .t { flex: 0 1 auto; }
.toc .dots { flex: 1 1 auto; border-bottom: 1px dotted #94a3b8; margin: 0 6px; transform: translateY(-3px); }
.toc .n { flex: 0 0 auto; }
.toc .l2 { padding-left: 18px; font-size: 9.2pt; color: #334155; }
.toc .l1 { font-weight: 700; margin-top: 5px; }
.marker { color: white; font-size: 1pt; }
"""


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"<[^>]+>", "", s).lower()).strip("-")


def to_html(md_text: str, toc_pages: dict[str, int] | None):
    md = markdown.Markdown(extensions=["tables", "fenced_code", "sane_lists"])
    body = md.convert(md_text)
    heads = []

    def repl(m):
        level, text = int(m.group(1)), m.group(2)
        sid = f"s{len(heads)}-{slug(text)[:40]}"
        heads.append((level, re.sub(r"<[^>]+>", "", html.unescape(text)), sid))
        cls = ""
        return f'<h{level} id="{sid}"{cls}>{text}</h{level}>'

    body = re.sub(r"<h([234])>(.*?)</h\1>", repl, body)

    def fig(m):
        alt, src = html.unescape(m.group(1)), m.group(2)
        cls = ' class="shot"' if src.endswith(".png") else ""
        return f'<figure><img src="{src}" alt="{html.escape(alt)}"{cls}/><figcaption>{html.escape(alt)}</figcaption></figure>'

    def figs(m):  # a paragraph that contains only images (one or several consecutive ones) becomes captioned figures
        return "".join(fig(i) for i in re.finditer(r'<img alt="([^"]*)" src="([^"]+)" ?/>', m.group(0)))

    body = re.sub(r'<p>(?:\s*<img alt="[^"]*" src="[^"]+" ?/>\s*)+</p>', figs, body)

    toc_items = []
    for level, text, sid in heads:
        if level == 4:
            continue
        if level == 3 and not re.match(r"\d+\.\d+", text):
            continue
        pg = (toc_pages or {}).get(sid, "")
        cls = "l1" if level == 2 else "l2"
        toc_items.append(f'<div class="{cls}"><span class="t">{html.escape(text)}</span><span class="dots"></span><span class="n">{pg}</span></div>')
    toc = '<h2 class="first" id="contents" style="page-break-before:auto">Contents</h2><div class="toc">' + "".join(toc_items) + '</div><div class="marker">§§END-TOC§§</div>'
    return toc, body, heads


def page_html(toc: str, body: str) -> str:
    return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>PropertySphere — Complete Project Explanation</title><base href="{ROOT.as_uri()}/"><style>{CSS}</style></head><body>{toc}{body}</body></html>'


def cover_html(commit: str) -> str:
    today = datetime.date.today().isoformat()
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
    @page {{ size: A4; margin: 0 }} html,body {{ height:296mm; overflow:hidden }} body {{ margin:0; font-family:'Segoe UI',Arial,sans-serif; color:#0f172a }}
    .wrap {{ height: 296mm; overflow:hidden; padding: 38mm 24mm 20mm; background: linear-gradient(180deg,#0b2a6b 0,#0b2a6b 46%,#ffffff 46%); }}
    h1 {{ color:white; font-size: 40pt; margin:0 0 6px }} .sub {{ color:#bfdbfe; font-size:16pt; margin:0 0 6px }} .tag {{ color:#93c5fd; font-size:11pt }}
    .card {{ margin-top: 70mm; border:1px solid #cbd5e1; border-radius:10px; padding:16px 20px; background:#f8fafc }}
    .card h3 {{ margin:0 0 8px; color:#0b2a6b }} .card p, .card li {{ font-size:10.5pt; margin:3px 0 }}
    .meta {{ margin-top: 14px; font-size: 10pt; color:#475569 }}
    </style></head><body><div class="wrap">
    <div class="tag">PROJECT 13 · REAL ESTATE / PROPERTY &amp; RENTAL MANAGEMENT</div>
    <h1>PropertySphere</h1><div class="sub">Complete Project Explanation</div>
    <div class="tag">Property listings, rental lifecycle &amp; facility management platform</div>
    <div class="card"><h3>Status at a glance (honest)</h3><ul>
    <li><b>Built &amp; verified locally:</b> web UI, Express API, FastAPI analytics, PostgreSQL schema, workers, OpenAPI/Postman — 76 API · 20 analytics · 8 UI · 2 E2E tests, Newman 42 requests / 61 assertions, all passing.</li>
    <li><b>Written, not run:</b> Docker stack and GitHub Actions workflows (Docker not installed; no GitHub remote).</li>
    <li><b>Not done:</b> deployment (HTTPS, backups, monitoring). <b>Demo video:</b> recorded, 5 min 52 s, captions only (no voice-over).</li>
    <li><b>Simulated:</b> payments, e-signature, email (sandbox); local-disk document storage; no map tiles.</li></ul></div>
    <div class="meta">Document date {today} · built from commit <b>{commit}</b> · all data is synthetic.<br/>Source: reports/project-explanation/ (Markdown + build scripts) — regenerate with <code>python build/build.py</code>.</div>
    </div></body></html>"""


# ----------------------------------------------------------------------------------------------- render + verify
def render(html_path: Path, pdf_path: Path, with_header: bool):
    run(["node", str(HERE / "render.mjs"), str(html_path), str(pdf_path), "1" if with_header else "0"], cwd=str(HERE))


def find_pages(pdf: Path, heads) -> dict[str, int]:
    doc = pymupdf.open(str(pdf))
    texts = [re.sub(r"\s+", " ", p.get_text()) for p in doc]
    start = next((i for i, t in enumerate(texts) if "§§END-TOC§§" in t), 0) + 1
    pages = {}
    for level, text, sid in heads:
        if level == 4:
            continue
        needle = re.sub(r"\s+", " ", text)[:60]
        for i in range(start, len(texts)):
            if needle in texts[i]:
                pages[sid] = i + 1  # footer numbering starts at 1 on the first body page
                break
    return pages


def main():
    subprocess.run([sys.executable, str(HERE / "diagrams.py")], check=True)
    subprocess.run([sys.executable, str(HERE / "datadict.py")], check=True)
    md_text = assemble_markdown()
    OUT_MD.write_text(md_text, encoding="utf-8")
    commit = git("rev-parse", "--short", "HEAD")

    toc, body, heads = to_html(md_text, None)
    html_path = TMP / "body.html"
    html_path.write_text(page_html(toc, body), encoding="utf-8")
    render(html_path, TMP / "pass1.pdf", True)
    pages = find_pages(TMP / "pass1.pdf", heads)
    toc, body, heads = to_html(md_text, pages)
    html_path.write_text(page_html(toc, body), encoding="utf-8")
    render(html_path, TMP / "pass2.pdf", True)
    pages2 = find_pages(TMP / "pass2.pdf", heads)
    if pages2 != pages:  # TOC numbers changed the layout: iterate once more
        toc, body, heads = to_html(md_text, pages2)
        html_path.write_text(page_html(toc, body), encoding="utf-8")
        render(html_path, TMP / "pass2.pdf", True)
        pages3 = find_pages(TMP / "pass2.pdf", heads)
        assert pages3 == pages2, "table-of-contents page numbers did not converge"

    cover = TMP / "cover.html"
    cover.write_text(cover_html(commit), encoding="utf-8")
    render(cover, TMP / "cover.pdf", False)
    w = PdfWriter()
    w.append(str(TMP / "cover.pdf"))
    w.append(str(TMP / "pass2.pdf"))
    w.add_metadata({"/Title": "PropertySphere — Complete Project Explanation", "/Author": "PropertySphere project", "/Subject": "Project 13 explanation"})
    with open(OUT_PDF, "wb") as f:
        w.write(f)
    print(f"built {OUT_PDF.name}: {len(pymupdf.open(str(OUT_PDF)))} pages (incl. cover); md {len(md_text):,} chars; commit {commit}")


if __name__ == "__main__":
    main()
