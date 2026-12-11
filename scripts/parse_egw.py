"""Parse the Ellen G. White Comments EPUBs (SDA Bible Commentary vols. 1-7, EGW
supplement, published by the Ellen G. White Estate) into per-verse JSON.

Input:  SDA Commentary/EN-EGW/SDA Bible Commentary, vol. N (EGW) ....epub
Output: data/commentary/egw/NN-CODE.json
        {"code", "name", "chapters": {"3": [{"verses": [[1, 6]], "title", "paras", "page"}]}}
Run:    python -I scripts/parse_egw.py
"""
import glob
import html
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "commentary" / "egw"

CODES = """GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA
PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK
LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN
3JN JUD REV""".split()
NAMES = """Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|1 Samuel|2 Samuel|
1 Kings|2 Kings|1 Chronicles|2 Chronicles|Ezra|Nehemiah|Esther|Job|Psalms|Proverbs|
Ecclesiastes|Song of Solomon|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|
Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|
John|Acts|Romans|1 Corinthians|2 Corinthians|Galatians|Ephesians|Philippians|Colossians|
1 Thessalonians|2 Thessalonians|1 Timothy|2 Timothy|Titus|Philemon|Hebrews|James|1 Peter|
2 Peter|1 John|2 John|3 John|Jude|Revelation""".replace("\n", "").split("|")
INDEX = {n: i for i, n in enumerate(NAMES)}
INDEX["Psalm"] = INDEX["Psalms"]

PAGEBREAK = re.compile(r'<span[^>]*class="pagebreak"[^>]*>\[?(\d+)\]?</span>')
TAG = re.compile(r"<[^>]+>")
# "1-3 (Psalm 33:6, 9). A Reservoir of Means" / "(2 Peter 1:4). Partakers" / "17-19."
HEAD = re.compile(r"^(?P<spec>[\d\s,–-]*)\s*(?:\((?P<xref>[^)]*)\))?\s*\.?\s*(?P<title>.*)$")


def text(fragment):
    t = PAGEBREAK.sub("", fragment)
    t = html.unescape(TAG.sub("", t))
    return re.sub(r"\s+", " ", t).strip()


def parse_spec(spec):
    """'1-6' -> [[1, 6]]; '1, 3' -> [[1, 1], [3, 3]]; '24, 25-27' -> ..."""
    out = []
    for a, b in re.findall(r"(\d+)(?:\s*[-–]\s*(\d+))?", spec):
        a = int(a)
        b = int(b) if b else a
        out.append([a, max(a, b)])
    return out


def content_files(z):
    names = [n for n in z.namelist() if re.search(r"content\d+\.xhtml$", n)]
    return sorted(names, key=lambda n: int(re.search(r"(\d+)\.xhtml$", n).group(1)))


def main():
    books = {}
    stats = {"entries": 0, "continuations": 0, "orphans": 0}
    files = sorted(glob.glob(str(ROOT / "SDA Commentary" / "**" / "*(EGW)*.epub"), recursive=True),
                   key=lambda f: int(re.search(r"vol\. (\d+)", f).group(1)))
    for f in files:
        vol = int(re.search(r"vol\. (\d+)", f).group(1))
        z = zipfile.ZipFile(f)
        book = chapter = None
        entry = None
        page = None
        for name in content_files(z):
            doc = z.read(name).decode("utf-8")
            for m in re.finditer(r"<(h1|h2|p)\b([^>]*)>(.*?)</\1>", doc, re.S):
                tag, attrs, inner = m.groups()
                if tag == "h1":
                    title = text(inner)
                    book = INDEX.get(title)
                    chapter, entry = None, None
                    continue
                if book is None:
                    continue
                if tag == "h2":
                    t = re.search(r'title="[^"]*? (\d+):\d+"', inner)
                    c = re.search(r"(\d+)", text(inner))
                    chapter = int(t.group(1)) if t else (int(c.group(1)) if c else None)
                    entry = None
                    continue
                if 'class="thoughtbreak"' in attrs or chapter is None:
                    continue
                # Page the paragraph starts on: the last page break before its text.
                start_page = page
                lead_break = re.match(r"\s*(?:<[^>]+>\s*)*<span[^>]*class=\"pagebreak\"[^>]*>\[?(\d+)", inner)
                if lead_break:
                    start_page = int(lead_break.group(1))
                breaks = PAGEBREAK.findall(inner)
                lead = re.match(r"\s*<strong>(.*?)</strong>\s*(.*)$", inner, re.S)
                if lead and text(lead.group(1)):
                    head = text(lead.group(1))
                    hm = HEAD.match(head) if "bible-kjv" in lead.group(1) else None
                    spec, xref, title = (hm.group("spec"), hm.group("xref"), hm.group("title")) if hm \
                        else ("", None, head)
                    body = text(lead.group(2)).lstrip("—–- ").strip()
                    verses = parse_spec(spec)
                    if not verses:
                        # A heading with no verse number: another heading for the verses
                        # above, or (at the start of a chapter) a comment on the whole chapter.
                        verses = entry["verses"] if entry else None
                    entry = {"verses": verses, "title": title.strip().rstrip("."), "paras": [body] if body else []}
                    if xref:
                        entry["xref"] = xref.strip()
                    if start_page:
                        entry["page"] = f"{vol}BC {start_page}"
                    books.setdefault(book, {}).setdefault(chapter, []).append(entry)
                    stats["entries"] += 1
                else:
                    t = text(inner)
                    if t and entry is None:
                        entry = {"verses": None, "title": "", "paras": []}
                        if start_page:
                            entry["page"] = f"{vol}BC {start_page}"
                        books.setdefault(book, {}).setdefault(chapter, []).append(entry)
                    if t:
                        entry["paras"].append(t)
                        stats["continuations"] += 1
                if breaks:
                    page = int(breaks[-1])

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.json"):
        old.unlink()
    for i, chapters in sorted(books.items()):
        data = {"code": CODES[i], "name": NAMES[i],
                "chapters": {str(c): v for c, v in sorted(chapters.items())}}
        path = OUT / f"{i + 1:02d}-{CODES[i]}.json"
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    print(f"books {len(books)} | {stats}")


if __name__ == "__main__":
    main()
