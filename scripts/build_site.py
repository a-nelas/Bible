"""Build the data files for the local study page (site/).

The page opens straight from disk (file://), where browsers block fetch() of
local JSON.  So every data file is written as a small JS file that calls
BD.put(key, data); the page loads them on demand with <script> tags.

Inputs:  Bibles/PT/<VER>.json, Bibles/EN-KJV/kjv.txt, data/commentary/sdabc/*.json
Outputs: site/data/books.js
         site/data/pt/<VER>/<NN-CODE>.js   one per book and version
         site/data/kjv/<NN-CODE>.js
         site/data/sdabc/<NN-CODE>.js
Run:     python -I scripts/build_site.py
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site" / "data"

CODES = """GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA
PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK
LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN
3JN JUD REV""".split()

VERSIONS = [
    ("ACF", "Almeida Corrigida Fiel"),
    ("ARA", "Almeida Revista e Atualizada"),
    ("ARC", "Almeida Revista e Corrigida"),
    ("ALM1911", "Almeida 1911"),
    ("BLIVRE", "Bíblia Livre"),
]


def js(key, data):
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return f"BD.put({json.dumps(key)},{body});\n"


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def stem(i):
    return f"{i + 1:02d}-{CODES[i]}"


def load_kjv():
    names, books = [], {}
    pat = re.compile(r"^(.+?) (\d+):(\d+)\t(.*)$")
    for line in (ROOT / "Bibles" / "EN-KJV" / "kjv.txt").read_text(encoding="utf-8").splitlines():
        m = pat.match(line)
        if not m:
            continue
        name, c, v, text = m.group(1), int(m.group(2)), int(m.group(3)), m.group(4)
        if name not in books:
            names.append(name)
            books[name] = []
        chs = books[name]
        while len(chs) < c:
            chs.append([])
        verses = chs[c - 1]
        while len(verses) < v:
            verses.append("")
        verses[v - 1] = text.strip()
    assert len(names) == 66, len(names)
    return names, [books[n] for n in names]


def main():
    kjv_names, kjv = load_kjv()
    for i, chapters in enumerate(kjv):
        write(SITE / "kjv" / f"{stem(i)}.js", js(f"kjv/{CODES[i]}", chapters))

    pt_meta = None
    pt_counts = {}
    for ver, _ in VERSIONS:
        books = json.loads((ROOT / "Bibles" / "PT" / f"{ver}.json").read_text(encoding="utf-8"))
        assert len(books) == 66
        if pt_meta is None:
            pt_meta = [(b["name"], b["abbrev"]) for b in books]
        pt_counts[ver] = [len(b["chapters"]) for b in books]
        for i, b in enumerate(books):
            write(SITE / "pt" / ver / f"{stem(i)}.js", js(f"pt/{ver}/{CODES[i]}", b["chapters"]))

    index = json.loads((ROOT / "data/commentary/sdabc/index.json").read_text(encoding="utf-8"))
    index = {e["code"]: e for e in index}
    for i, code in enumerate(CODES):
        data = json.loads((ROOT / "data/commentary/sdabc" / f"{stem(i)}.json").read_text(encoding="utf-8"))
        write(SITE / "sdabc" / f"{stem(i)}.js", js(f"sdabc/{code}", data))

    # Ellen G. White Comments (full text, EGW Estate EPUBs): published.
    egw_books = set()
    for path in sorted((ROOT / "data/commentary/egw").glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        egw_books.add(data["code"])
        write(SITE / "egw" / f"{path.stem}.js", js(f"egw/{data['code']}", data))

    # Portuguese edition (CPB): LOCAL ONLY. site/data/cpb/ and site/data/local.js are
    # git-ignored, so the public site never gets them.
    cpb_books = []
    for path in sorted((ROOT / "data/commentary/cpb").glob("[0-9]*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        cpb_books.append(data["code"])
        write(SITE / "cpb" / f"{path.stem}.js", js(f"cpb/{data['code']}", data))
    local = SITE / "local.js"
    if cpb_books:
        write(local, "window.LOCAL_META=" + json.dumps({"cpb": cpb_books}) + ";\n")
    elif local.exists():
        local.unlink()

    books = []
    for i, code in enumerate(CODES):
        books.append({
            "egw": code in egw_books,
            "code": code,
            "file": stem(i),
            "pt": pt_meta[i][0],
            "ptAbbr": pt_meta[i][1],
            "en": kjv_names[i],
            "chapters": len(kjv[i]),
            "notes": index[code]["notes"],
            "verses": index[code]["kjvVerses"],
        })
        for ver, _ in VERSIONS:
            if pt_counts[ver][i] != len(kjv[i]):
                print(f"chapter count differs: {code} {ver} {pt_counts[ver][i]} vs KJV {len(kjv[i])}")
    meta = {"books": books, "versions": [{"id": v, "name": n} for v, n in VERSIONS]}
    write(SITE / "books.js", "window.BIBLE_META=" + json.dumps(meta, ensure_ascii=False) + ";\n")
    size = sum(p.stat().st_size for p in SITE.rglob("*.js"))
    print(f"wrote {sum(1 for _ in SITE.rglob('*.js'))} files, {size // 1024} KB")


if __name__ == "__main__":
    main()
