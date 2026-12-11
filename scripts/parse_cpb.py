"""Parse the Portuguese edition of the SDA Bible Commentary (Comentário Bíblico
Adventista do Sétimo Dia, Casa Publicadora Brasileira, "Série Logos" vol. 1:
Gênesis a Deuteronômio) from its PDF text layer into per-verse JSON.

LOCAL USE ONLY: the output is not committed or published (see .gitignore).

Input:  SDA Commentary/PT-Logos/Série Logos Vol. 1 - ....pdf   (needs: pip install pypdf)
        Bibles/PT/*.json                                (vocabulary, ARA verse words)
Output: data/commentary/cpb/NN-CODE.json  (same shape as data/commentary/sdabc, plus
        "egwText": the Portuguese Ellen G. White comments printed at the end of the volume)
Run:    python -I scripts/parse_cpb.py
"""
import collections
import glob
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "commentary" / "cpb"
CACHE = OUT / "_pages_vol1.json"
BOOKS = [("GEN", 1, "Gênesis"), ("EXO", 2, "Êxodo"), ("LEV", 3, "Levítico"),
         ("NUM", 4, "Números"), ("DEU", 5, "Deuteronômio")]
REPORT = []

WORD = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿ]+")


def say(msg):
    REPORT.append(msg)


# --------------------------------------------------------------------------
# Input
# --------------------------------------------------------------------------

def load_pages():
    if CACHE.exists():
        return json.loads(CACHE.read_text(encoding="utf-8"))
    from pypdf import PdfReader
    pdf = glob.glob(str(ROOT / "SDA Commentary" / "**" / "Série Logos Vol. 1*.pdf"), recursive=True)[0]
    pages = [(p.extract_text() or "") for p in PdfReader(pdf).pages]
    OUT.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(pages, ensure_ascii=False), encoding="utf-8")
    return pages


def load_bibles():
    vocab = collections.Counter()
    ara = None
    for f in sorted((ROOT / "Bibles" / "PT").glob("*.json")):
        books = json.loads(f.read_text(encoding="utf-8"))
        for b in books:
            for ch in b["chapters"]:
                for v in ch:
                    vocab.update(w.lower() for w in WORD.findall(v))
        if f.stem == "ARA":
            ara = books
    return vocab, ara


# --------------------------------------------------------------------------
# Cleaning
# --------------------------------------------------------------------------

def squash(s):
    return re.sub(r"\s+", "", s)


HEADER = [
    re.compile(r"^[\dJIlO']{1,5}$"),                                   # page number (OCR: "J076")
    re.compile(r"^(\d+:\d+)?COMENTÁRIOBÍBLICOADVENT\w*(\d+:\d+)?$", re.I),
    re.compile(r"^(G[ÊE]NESIS|ÊXODO|EXODO|LEV[ÍI]TICO|N[ÚU]MEROS|DEUTERON[ÔO]MIO)(\d+:\d+)?$", re.I),
    re.compile(r"^\d+:\d+$"),
    re.compile(r"^COMENTÁRIOSDEELLENG\.WHITE-.*$", re.I),
]


def page_lines(text):
    lines = [ln.rstrip() for ln in text.split("\n")]
    # running heads and page numbers sit in the first two lines and the last one
    for _ in range(3):
        if lines and any(h.match(squash(lines[0])) for h in HEADER):
            lines.pop(0)
    while lines and (not lines[-1].strip() or HEADER[0].match(squash(lines[-1]))):
        lines.pop()
    return [ln for ln in lines if ln.strip()]


class Fixer:
    """Undo the letter spacing of bold text ("D isse à m ulher") and other OCR slips."""

    def __init__(self, bible_vocab, text_lines):
        self.bible = bible_vocab
        counts = collections.Counter(w.lower() for ln in text_lines for w in WORD.findall(ln))
        self.known = set(bible_vocab) | {w for w, n in counts.items() if n >= 4 and len(w) > 2}

    def word_ok(self, w):
        return w.lower() in self.known

    def despace(self, ln):
        """Fully letter-spaced bold headings: 'A d ã o  c o n h e c ia' (two spaces between
        words, one inside them) -> 'Adão conhecia'."""
        if "  " not in ln:
            return ln
        out = []
        for chunk in re.split(r"(\s{2,})", ln):
            toks = chunk.split(" ")
            m = re.match(r"^(.*?)([.,;:!?”)]*)$", chunk)
            letters = m.group(1).replace(" ", "")
            if len(toks) >= 2 and sum(map(len, toks)) / len(toks) <= 2.5 \
                    and WORD.fullmatch(letters) and self.word_ok(letters):
                out.append(letters + m.group(2))
            else:
                out.append(chunk)
        return "".join(out)

    SINGLE = set("aeoàéóôê")

    def real(self, piece):
        """Is this piece a word on its own (not a fragment of a letter-spaced word)?"""
        w = piece.lower()
        n = self.bible.get(w, 0)
        if len(w) == 1:
            return w in self.SINGLE
        if len(w) == 2:
            return n >= 200
        return n >= 3

    def join_spaced(self, s):
        toks = s.split(" ")
        out = []
        i = 0
        while i < len(toks):
            done = False
            lead = re.match(r"^([“\"‘(\[]*)(.*)$", toks[i])
            pre, first = lead.group(1), lead.group(2)
            # A join starts at a fragment ("D isse", "m ulher", "S enho r"; never at the "o"
            # of "o S enho r"), or at a capital letter whose join is a commoner word ("A dão").
            fragment = WORD.fullmatch(first) is not None and not self.real(first)
            capital = len(first) == 1 and first.isupper() and first.lower() in self.SINGLE
            nxt = toks[i + 1] if i + 1 < len(toks) else ""
            # "o rig ina l": a lone vowel followed by a fragment of 2+ letters
            vowel = len(first) == 1 and first in self.SINGLE and len(nxt) >= 2 \
                and WORD.fullmatch(nxt) is not None and not self.real(nxt)
            for k in ((4, 3, 2) if fragment or capital or vowel else ()):
                part = [first] + toks[i + 1:i + k]
                if len(part) < k or not all(WORD.fullmatch(p) for p in part[:-1]):
                    continue
                core = re.match(r"^([A-Za-zÀ-ÖØ-öø-ÿ]+)(.*)$", part[-1])
                if not core:
                    continue
                pieces = part[:-1] + [core.group(1)]
                cand = "".join(pieces)
                if not self.word_ok(cand):
                    continue
                # only when a piece is not a word of its own ("D", "isse", "m", "ulher", "ão")
                rest_real = all(self.real(p) for p in pieces[1:])
                if not capital and all(self.real(p) for p in pieces):
                    continue
                if capital and not fragment and rest_real and \
                        self.bible.get(cand.lower(), 0) <= self.bible.get(pieces[1].lower(), 0):
                    continue
                if vowel and not capital and len(cand) < 4:
                    continue
                out.append(pre + cand + core.group(2))
                i += k
                done = True
                break
            if not done:
                out.append(toks[i])
                i += 1
        return " ".join(self.join_tail(out))

    def join_tail(self, toks):
        """A last letter left on its own: 'origina l' -> 'original' (never 'com a' -> 'coma')."""
        out = []
        for t in toks:
            m = re.match(r"^([A-Za-zÀ-ÖØ-öø-ÿ])([.,;:!?”)]*)$", t)
            if m and out and WORD.fullmatch(out[-1]) and len(out[-1]) >= 3:
                cand = out[-1] + m.group(1)
                if self.word_ok(cand) and (m.group(1).lower() not in self.SINGLE or not self.real(out[-1])):
                    out[-1] = cand + m.group(2)
                    continue
            out.append(t)
        return out

    def fix(self, s):
        s = s.replace("­", "")
        s = re.sub(r"\s+", " ", s).strip()
        s = self.join_spaced(s)
        s = re.sub(r"\b[lI](?=(?:Co|Tm|Ts|Pe|Jo|Rs|Sm|Cr|Rs)\b)", "1", s)   # "lTm 2:14" -> "1Tm"
        s = re.sub(r"\bT[lI]\b", "T1", s)                                     # "Tl, 568" -> "T1"
        s = re.sub(r"(\d) :(\d)", r"\1:\2", s)
        s = re.sub(r"\s+([,;.:])(?=\s|$)", r"\1", s)
        s = re.sub(r"^[»«]-?\s*", "", s)
        return s


def join_lines(lines, fixer):
    """Lines -> paragraphs.  A paragraph ends at a short line that ends a sentence."""
    if not lines:
        return []
    lens = sorted(len(ln) for ln in lines if len(ln) > 20)
    full = lens[len(lens) * 3 // 4] if lens else 45
    paras, cur = [], ""
    for i, ln in enumerate(lines):
        ln = ln.strip()
        if cur.endswith("­"):
            cur = cur[:-1] + ln
        elif cur.endswith("-") and ln[:1].islower():
            word = re.search(r"(\w+)-$", cur)
            nxt = re.match(r"(\w+)", ln)
            if word and nxt and fixer.word_ok(word.group(1) + nxt.group(1)):
                cur = cur[:-1] + ln
            else:
                cur = cur + ln
        else:
            cur = (cur + " " + ln) if cur else ln
        if re.search(r"[.!?:”»)]$", ln) and len(ln) < full * 0.8:
            paras.append(cur)
            cur = ""
    if cur:
        paras.append(cur)
    return [p for p in (fixer.fix(p) for p in paras) if p]


# --------------------------------------------------------------------------
# Verse notes
# --------------------------------------------------------------------------

NOTE = re.compile(r"^(\d{1,3})(?:\s?[-–]\s?(\d{1,3}))?\.\s+(\S.*)$")


def pick_notes(lines, verse_words, maxv, lemma_weight=2.0):
    """Weighted longest increasing subsequence of 'N. Lema.' lines (as in clean_commentary)."""
    cands = []
    for i, line in enumerate(lines):
        m = NOTE.match(line.strip())
        if not m:
            continue
        v, v2 = int(m.group(1)), int(m.group(2)) if m.group(2) else None
        if not 1 <= v <= maxv or (v2 is not None and not v < v2 <= maxv):
            continue
        first = re.split(r"(?<=[.?!])\s", m.group(3), maxsplit=1)[0]
        words = [w.lower() for w in WORD.findall(first.replace(" ", "")) if len(w) >= 3] or \
                [w.lower() for w in WORD.findall(first) if len(w) >= 3]
        target = set()
        for x in range(v, (v2 or v) + 1):
            target |= verse_words.get(x, set())
        squashed = squash(first).lower()
        hits = sum(1 for w in target if len(w) >= 4 and w in squashed)
        score = 0.2
        if target and words:
            frac = min(1.0, hits / max(1, len([w for w in words if len(w) >= 4]) or 1))
            if hits:
                score += lemma_weight * max(frac, 0.5)
        prev = lines[i - 1].strip() if i else ""
        if not prev or re.search(r"[.!?:”»)]$", prev):
            score += 0.5
        if len(first.split()) <= 10:
            score += 0.3
        cands.append((i, v, v2, score))
    best, back = [0.0] * len(cands), [-1] * len(cands)
    for a in range(len(cands)):
        best[a] = cands[a][3]
        for b in range(a):
            if (cands[b][2] or cands[b][1]) < cands[a][1] and best[b] + cands[a][3] > best[a]:
                best[a], back[a] = best[b] + cands[a][3], b
    chosen = []
    if cands:
        k = max(range(len(cands)), key=lambda x: best[x])
        while k != -1:
            chosen.append(cands[k])
            k = back[k]
    return sorted(chosen)


def split_by(lines, chosen, note_re=None):
    """-> (lines before the first note, [(v, v2, lines)])."""
    note_re = note_re or NOTE
    if not chosen:
        return lines, []
    head = lines[:chosen[0][0]]
    notes = []
    for n, (i, v, v2, _) in enumerate(chosen):
        end = chosen[n + 1][0] if n + 1 < len(chosen) else len(lines)
        first = note_re.match(lines[i].strip()).group(3)
        notes.append((v, v2, [first] + lines[i + 1:end]))
    return head, notes


# --------------------------------------------------------------------------
# Ellen G. White reference lists
# --------------------------------------------------------------------------

def parse_egw_refs(lines, maxv):
    entries = []
    spec_re = re.compile(r"^((?:\d[\d ]*(?:\s*[-–]\s*\d[\d ]*)?\s*,?\s*)+?)\s*[-—–]+\s*(?=[A-Z])(.*)$")
    for raw in lines:
        line = re.sub(r"\s+", " ", raw.replace("­", "")).strip()
        m = spec_re.match(line)
        if m:
            spec, rest = m.group(1), m.group(2)
            verses = []
            for a, b in re.findall(r"(\d[\d ]*)(?:\s*[-–]\s*(\d[\d ]*))?", spec):
                a = int(a.replace(" ", ""))
                b = int(b.replace(" ", "")) if b.strip() else a
                verses.append([a, max(a, b)])
            if any(b > maxv for _, b in verses):
                verses = None
            entries.append({"verses": verses, "refs": rest})
        elif entries:
            entries[-1]["refs"] += " " + line
        else:
            entries.append({"verses": None, "refs": line})
    for e in entries:
        r = e["refs"]
        for _ in range(3):
            r = re.sub(r"\b([A-Z]) (?=[A-Z]\b)", r"\1", r)       # "G C" -> "GC", "M D C" -> "MDC"
        r = re.sub(r"\bT[lI]\b", "T1", r)
        r = re.sub(r"\s+([,;])", r"\1", r)
        r = re.sub(r"([,;])(?=\S)", r"\1 ", r)
        r = re.sub(r"(\d) (?=\d)", r"\1", r)
        e["refs"] = re.sub(r"\s+", " ", r).strip().rstrip(";")
    return [e for e in entries if e["refs"]]


# --------------------------------------------------------------------------
# Main body: Gênesis 1 ... Deuteronômio 34
# --------------------------------------------------------------------------

def is_chapter(s):
    m = re.match(r"^Cap[íi]tulo(\d+)$", squash(s))
    return int(m.group(1)) if m else None


def parse_body(lines, fixer, ara):
    books = []
    book = None
    cur = None          # current section: dict(kind, lines, ...)

    def close():
        if cur is None or book is None:
            return
        kind = cur["kind"]
        if kind == "intro":
            book["intro"] = join_lines(cur["lines"], fixer)
        elif kind == "chapter":
            book["chapters"].append(build_chapter(cur, fixer, ara, book["idx"]))
        elif kind == "additional" and book["chapters"]:
            # The CPB edition often prints an additional note in the middle of a chapter
            # (after the verse it explains); the verse notes go on after it.
            ch = book["chapters"][-1]
            ls = cur["lines"]
            verses = ara[book["idx"]]["chapters"][ch["chapter"] - 1]
            last = max([n.get("v2", n["v"]) for n in ch["notes"]] or [0])
            verse_words = {i + 1: {w.lower() for w in WORD.findall(v) if len(w) >= 4} for i, v in enumerate(verses)}
            chosen = [c for c in pick_notes(ls, verse_words, len(verses)) if c[1] > last]
            # resume only at a real verse note: its heading quotes the verse
            while chosen and chosen[0][3] < 1.5:
                chosen.pop(0)
            head, notes = split_by(ls, chosen) if chosen else (ls, [])
            ch["additional"].append({"title": cur["title"], "paras": join_lines(head, fixer)})
            for v, v2, nls in notes:
                note = {"v": v, "paras": join_lines(nls, fixer)}
                if v2:
                    note["v2"] = v2
                ch["notes"].append(note)
        elif kind == "egw" and book["chapters"]:
            ch = book["chapters"][-1]
            maxv = len(ara[book["idx"]]["chapters"][ch["chapter"] - 1])
            ch["egw"] = parse_egw_refs(cur["lines"], maxv)

    for ln in lines:
        s = squash(ln)
        if s == "Introdução":
            close()
            idx = len(books)
            code, num, name = BOOKS[idx]
            book = {"book": num, "code": code, "name": name, "idx": num - 1, "intro": [], "chapters": []}
            books.append(book)
            cur = {"kind": "intro", "lines": []}
            continue
        if book is None:
            continue
        if re.match(r"^O(Primeiro|Segundo|Terceiro|Quarto|Quinto)LivrodeMois[ée]s$", s, re.I) \
                or s in ("Chamado", "CHAMADO") or re.match(r"^(g[êe]nesis|[êe]xodo|lev[íi]tico|n[úu]meros|deuteron[ôo]mio)$", s, re.I):
            continue
        n = is_chapter(ln)
        if n is not None:
            close()
            cur = {"kind": "chapter", "chapter": n, "lines": []}
            continue
        if s.upper().startswith("NOTAADICIONAL"):
            close()
            ch = book["chapters"][-1]["chapter"] if book["chapters"] else 0
            cur = {"kind": "additional", "title": f"Nota adicional a {book['name']} {ch}", "lines": []}
            continue
        if s.upper() == "COMENTÁRIOSDEELLENG.WHITE":
            close()
            cur = {"kind": "egw", "lines": []}
            continue
        cur["lines"].append(ln)
    close()
    return books


def build_chapter(sec, fixer, ara, idx):
    n = sec["chapter"]
    verses = ara[idx]["chapters"][n - 1] if n <= len(ara[idx]["chapters"]) else []
    maxv = len(verses)
    lines = sec["lines"]
    ones = [i for i, ln in enumerate(lines[:40]) if re.match(r"^1\s+\S", ln.strip())]
    summary = []
    if len(ones) >= 2:
        summary = lines[ones[0]:ones[1]]
    verse_words = {i + 1: {w.lower() for w in WORD.findall(v) if len(w) >= 4} for i, v in enumerate(verses)}
    chosen = pick_notes(lines, verse_words, maxv)
    _, notes = split_by(lines, chosen)
    out = {"chapter": n, "intro": [], "notes": [], "additional": [], "egw": []}
    if summary:
        out["intro"] = [fixer.fix(" ".join(x.strip() for x in summary))]
    for v, v2, ls in notes:
        note = {"v": v, "paras": join_lines(ls, fixer)}
        if v2:
            note["v2"] = v2
        out["notes"].append(note)
    if not notes:
        say(f"{BOOKS[idx][0]} {n}: no verse notes found")
    return out


# --------------------------------------------------------------------------
# Ellen G. White comments at the end of the volume
# --------------------------------------------------------------------------

EGW_NOTE = re.compile(r"^(\d{1,3})(?:\s?[-–,]\s?(\d{1,3}))?\.\s+(\S.*)$")


def parse_egw_text(lines, fixer, books):
    """'CAPÍTULO 3' / '1-6. Uma sucessão de quedas. Se a humanidade...'"""
    book_i, chapter = 0, None
    sections = []   # (book_i, chapter, lines)
    for ln in lines:
        m = re.match(r"^CAP[ÍI]TULO(\d+)$", squash(ln))
        if m:
            n = int(m.group(1))
            if chapter is not None and n < chapter:
                book_i += 1
            chapter = n
            sections.append((book_i, n, []))
            continue
        if sections:
            sections[-1][2].append(ln)
        elif ln.strip():
            sections.append((0, 1, [ln]))   # Gênesis 1 has no heading on its page
            chapter = 1
    for b, n, ls in sections:
        if b >= len(books):
            say(f"EGW text: chapter {n} after the last book")
            continue
        book = books[b]
        ch = next((c for c in book["chapters"] if c["chapter"] == n), None)
        if ch is None:
            say(f"EGW text: {book['code']} {n} has no chapter")
            continue
        # Entries are not in verse order ("1-6", then "1", "5"...): every numbered line
        # that starts a paragraph and has a short heading counts.
        chosen = []
        for i, line in enumerate(ls):
            m = EGW_NOTE.match(line.strip())
            prev = ls[i - 1].strip() if i else ""
            # the heading may wrap: "7. Folhas de figueira não cobrem o | pecado. ..."
            heading = " ".join([m.group(3)] + [x.strip() for x in ls[i + 1:i + 3]]) if m else ""
            if m and (not prev or re.search(r"[.!?:”»)]$", prev)) \
                    and re.match(r"^[“\"]?[A-ZÀ-Ý][^.!?]{1,110}?[.!?]", fixer.fix(heading)):
                v = int(m.group(1))
                v2 = int(m.group(2)) if m.group(2) else None
                if v <= 180 and (v2 is None or v < v2 <= 180):
                    chosen.append((i, v, v2, 0))
        head, entries = split_by(ls, chosen, EGW_NOTE)
        out = []
        if head and join_lines(head, fixer):
            out.append({"verses": None, "title": "", "paras": join_lines(head, fixer)})
        for v, v2, body in entries:
            paras = join_lines(body, fixer)
            title = ""
            if paras:
                t = re.match(r"^(.{2,90}?[.!?])\s+(.*)$", paras[0])
                if t:
                    title, paras[0] = t.group(1).rstrip("."), t.group(2)
            out.append({"verses": [[v, v2 or v]], "title": title, "paras": [p for p in paras if p]})
        ch["egwText"] = ch.get("egwText", []) + out


def main():
    pages = load_pages()
    vocab, ara = load_bibles()
    start = next(i for i, t in enumerate(pages) if any(squash(ln) == "Introdução" for ln in t.split("\n")) and i > 150)
    supp = next(i for i in range(start, len(pages))
                if re.match(r"^Comentáriosde", squash(pages[i])) and "WHITE" in squash(pages[i]).upper()[:40])
    body_lines = [ln for p in pages[start:supp] for ln in page_lines(p)]
    supp_lines = [ln for p in pages[supp + 1:] for ln in page_lines(p)]
    supp_lines = [ln for ln in supp_lines if not re.match(r"^Comentáriosde$|^ELLENG\.WHITE$", squash(ln), re.I)]
    fixer = Fixer(vocab, body_lines + supp_lines)
    body_lines = [fixer.despace(ln) for ln in body_lines]
    supp_lines = [fixer.despace(ln) for ln in supp_lines]

    books = parse_body(body_lines, fixer, ara)
    parse_egw_text(supp_lines, fixer, books)

    OUT.mkdir(parents=True, exist_ok=True)
    for b in books:
        b.pop("idx")
        path = OUT / f"{b['book']:02d}-{b['code']}.json"
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(b, fh, ensure_ascii=False, indent=1)
        notes = sum(len(c["notes"]) for c in b["chapters"])
        egwt = sum(len(c.get("egwText", [])) for c in b["chapters"])
        print(f"{b['code']}: {len(b['chapters'])} chapters, {notes} notes, {egwt} EGW comments")
    (OUT / "report.txt").write_text("\n".join(REPORT) + "\n", encoding="utf-8")
    print(f"report: {len(REPORT)} lines")


if __name__ == "__main__":
    main()
