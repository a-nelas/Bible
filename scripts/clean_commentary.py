"""Clean the SDA Bible Commentary OCR text (archive.org *_djvu.htm files) and
split it into per-verse notes.

Usage:
    python -I scripts/clean_commentary.py

Reads:   SDA Commentary/TXT/SdaBc-*_djvu.htm, kjv.txt (for verse counts)
Writes:  data/commentary/sdabc/NN-CODE.json   one file per Bible book
         data/commentary/sdabc/index.json     list of books + stats
         data/commentary/report.txt           parsing problems to review
         data/commentary/ocr_word_fixes.json  word-level OCR fixes applied
"""
import glob
import html
import json
import os
import re
import sys
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TXT_DIR = os.path.join(ROOT, "SDA Commentary", "TXT")
KJV = os.path.join(ROOT, "kjv.txt")
OUT_DIR = os.path.join(ROOT, "data", "commentary", "sdabc")
REPORT = os.path.join(ROOT, "data", "commentary", "report.txt")
FIXES = os.path.join(ROOT, "data", "commentary", "ocr_word_fixes.json")

CODES = ("GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO "
         "ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT "
         "MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE "
         "2PE 1JN 2JN 3JN JUD REV").split()

report_lines = []


def report(msg):
    report_lines.append(msg)


# --------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------

def load_pre(path):
    raw = open(path, encoding="utf-8", errors="replace").read()
    m = re.search(r"<pre[^>]*>(.*?)</pre>", raw, re.S)
    return html.unescape(m.group(1)) if m else ""


def load_kjv():
    """Book names (in order), {book: {chapter: max_verse}} and
    {book: {chapter: {verse: set(words)}}} from kjv.txt."""
    counts, words, order = {}, {}, []
    with open(KJV, encoding="utf-8") as f:
        for line in f:
            ref, _, text = line.rstrip("\n").partition("\t")
            m = re.match(r"^(.*) (\d+):(\d+)$", ref)
            if not m:
                continue
            name, c, v = m.group(1), int(m.group(2)), int(m.group(3))
            if name not in order:
                order.append(name)
            b = order.index(name) + 1
            counts.setdefault(b, {})
            counts[b][c] = max(counts[b].get(c, 0), v)
            words.setdefault(b, {}).setdefault(c, {})[v] = set(re.findall(r"[a-z]+", text.lower()))
    return order, counts, words


# --------------------------------------------------------------------------
# Line-level cleanup (before structure detection)
# --------------------------------------------------------------------------

# Logos export footer: "Nichol, F. D. (1978). The Seventh-day Adventist Bible Commentary :
# The Holy Bible with exegetical and expository comment. Commentary Reference Series (Ps 1:1).
# Washington, D.C.: Review and Herald Publishing Association."  Page breaks can cut it in two,
# so besides the whole citation we also remove a leading part and a trailing part.
_CIT = [r"Ni[ce]hol[.,]", r"\S{1,3}", r"D\.", r"\(1978\)\.", r"The", r"Seventh-day", r"Adventist", r"Bible",
        r"Commentary\s*:", r"The", r"Holy", r"Bible", r"with", r"exegetical", r"and", r"expository",
        r"comment\.", r"Commentary", r"Reference", r"Series", r"\([^)\n]{1,30}\)\.", r"Washington,",
        r"D\.C\.:", r"Review", r"and", r"Herald", r"Publishing", r"Association\."]


def _head(i):  # tokens i.. as an optional chain: "A(?:\s+B(?:\s+C)?)?"
    return _CIT[i] + (r"(?:\s+" + _head(i + 1) + ")?" if i + 1 < len(_CIT) else "")


def _tail(i):  # tokens ..end, starting anywhere from i on
    return r"(?:" + _CIT[i] + r"\s+)?" + _tail(i + 1) if i < len(_CIT) - 4 else r"\s+".join(_CIT[i:])


CITATION_FULL = re.compile(r"[^\n]{0,8}?" + r"\s+".join(_CIT))
CITATION_HEAD = re.compile(r"[^\s]{0,3}" + _head(0))
CITATION_TAIL = re.compile(_tail(12))  # from "with exegetical ..." onward


def pre_clean(text):
    text = text.replace("\r", "")
    text = CITATION_FULL.sub("\n", text)
    text = CITATION_HEAD.sub("\n", text)
    text = CITATION_TAIL.sub("\n", text)
    lines = []
    for line in text.split("\n"):
        line = re.sub(r"[ \t ]+", " ", line).strip()
        # stray footnote markers / page numbers: lines made only of digits
        if re.fullmatch(r"[\d ]{1,6}", line):
            line = ""
        # scanned map/figure debris such as "• ■."
        if line and sum(ch.isalnum() for ch in line) < len(line) / 2 and len(line) < 40:
            line = ""
        lines.append(line)
    return lines


# --------------------------------------------------------------------------
# OCR fixes on prose
# --------------------------------------------------------------------------

def build_word_fixes(all_text):
    """Find OCR confusions (rn->m, rm->nn, rm->mi) by checking that the corrected
    word is common elsewhere in the same corpus."""
    words = Counter(re.findall(r"\b[a-z]{2,}\b", all_text))
    fixes = {}
    for w, n in words.items():
        cands = set()
        for a, b in (("nn", "rm"), ("mi", "rm"), ("mi", "rn")):
            i = w.find(a)
            while i != -1:
                cands.add(w[:i] + b + w[i + 2:])
                i = w.find(a, i + 1)
        if w.endswith("m"):
            cands.add(w[:-1] + "rn")
        best = None
        for c in cands:
            if words.get(c, 0) >= 5 and (best is None or words[c] > words[best]):
                best = c
        if best and words[best] >= 5:
            fixes[w] = best
    # real words that must never be changed
    for keep in ("am", "him", "them", "seem", "form", "term", "arm", "harm", "warm", "dam", "ham",
                 "him", "hem", "item", "stem", "mm", "inn", "annals", "manna", "anna", "manner",
                 "cannot", "minister", "mind", "mine", "mighty", "milk", "mile", "miles", "mist",
                 "admit", "omit", "limit", "vomit", "summit", "remit", "permit", "submit",
                 "tim", "dim", "rim", "aim", "claim", "slim", "swim", "him", "whim", "trim",
                 "gum", "sum", "drum", "plum", "bum", "hum", "rum", "mum", "come", "cam",
                 # Hebrew/Greek transliterations and names that look like OCR errors
                 "yam", "tom", "ami", "ann", "um", "nomi", "hom"):
        fixes.pop(keep, None)
    fixes.update({"tiling": "thing", "tilings": "things", "bom": "born", "modem": "modern",
                  "womi": "worm"})
    return fixes


def apply_case(src, repl):
    if src[:1].isupper():
        return repl[:1].upper() + repl[1:]
    return repl


def fix_ocr(s, word_fixes):
    # "eh. 1:4" -> "ch. 1:4"
    s = re.sub(r"\b([Ee])hs?\.(?= ?\d)", lambda m: ("C" if m.group(1) == "E" else "c") + m.group(0)[1:], s)
    # split numbers in references: "1 :4" "2: 1" "3 :2 1" "1-1 1" ", 1 1,"
    s = re.sub(r"(\d) ?: ?(\d)", r"\1:\2", s)
    s = re.sub(r"([:\-–]\d*1) (\d)\b", r"\1\2", s)
    s = re.sub(r"([,;(] ?)1 (\d+)(?=[,;:)\s.])", r"\g<1>1\2", s)
    s = re.sub(r"\( (?=\d)", "(", s)
    s = re.sub(r"\b((?:chs?|vs?|pp?)\. )1 (\d)\b", r"\g<1>1\2", s)
    s = re.sub(r"\b1 (\d)(?=:\d)", r"1\1", s)
    s = re.sub(r"(\d) \.(?=\s|$)", r"\1.", s)
    s = re.sub(r"(\d) ([,;)])", r"\1\2", s)
    # "I labakkuk" -> "Habakkuk", "I leb." -> "Heb."
    s = re.sub(r"\bI l(?=abakkuk|eb\.|ebrew|abiru|ezekiah|erod|aggai|osea)", "H", s)
    # glued words: "ofHis" -> "of His"
    s = re.sub(r"\b(of|in|to|on|and|the|by|for|at|from|with)([A-Z][a-z])", r"\1 \2", s)
    # "Heb.yeleq" -> "Heb. yeleq"
    s = re.sub(r"\b(Heb|Gr|Aram|Lat|Akkad)\.(?=[A-Za-z‘’])", r"\1. ", s)
    # "tire" is OCR for "the", except the KJV headdress "the tire(s)" / "round tires"
    s = re.sub(r"(?<!the )(?<!round )\btire\b", "the", s)
    s = re.sub(r"(?<!the )(?<!round )\bTire\b", "The", s)

    def word_sub(m):
        w = m.group(0)
        r = word_fixes.get(w.lower())
        return apply_case(w, r) if r else w

    s = re.sub(r"\b[A-Za-z]{2,}\b", word_sub, s)
    return s


# --------------------------------------------------------------------------
# Reflow: lines -> paragraphs
# --------------------------------------------------------------------------

def reflow(lines, word_fixes):
    paras, cur = [], []
    for line in lines:
        if line:
            cur.append(line)
        elif cur:
            paras.append(" ".join(cur))
            cur = []
    if cur:
        paras.append(" ".join(cur))
    merged = []
    for p in paras:
        # page breaks split sentences: join when the next part starts in lower case,
        # when the previous part has an unclosed "(", or ends in an abbreviation
        # before a reference ("(Isa." + "40:11; ...")
        if merged and (re.match(r"^[a-z(]", p)
                       or merged[-1].count("(") > merged[-1].count(")")
                       or re.search(r"\b(?:[A-Z][a-z]{0,5}|chs?|vs?|pp?)\.$", merged[-1]) and re.match(r"^\d", p)
                       or not re.search(r"[.?!:;”’\")\]]$", merged[-1]) and re.match(r"^[a-z0-9(“‘]", p)):
            merged[-1] = merged[-1] + " " + p
        else:
            merged.append(p)
    # rejoin words hyphenated across lines: "proph- ets"
    merged = [re.sub(r"([a-z])- ([a-z])", r"\1\2", p) for p in merged]
    return [fix_ocr(p, word_fixes) for p in merged]


# --------------------------------------------------------------------------
# Ellen G. White references
# --------------------------------------------------------------------------

def parse_egw(lines, maxv=None):
    """Turn reference lines like '12-146T 409' into
    [{"verses": [[12,14]], "refs": "6T 409"}].  verses=None means whole chapter."""
    entries = []
    for raw in lines:
        if not raw:
            continue
        line = raw
        line = re.sub(r"^[Il](?=[\dIl]*[\s,\-–]|[\dIl]*[A-Z])", "1", line)  # "I GC311" -> "1 GC311"
        line = re.sub(r"^(1)[Il]", r"\g<1>1", line)                          # "II" -> "11"
        line = re.sub(r"^II(?=\s)", "11", line)
        m = re.match(r"^((?:\d[\d ]*(?:\s*[-–]\s*\d[\d ]*)?\s*,?\s*)+)(.*)$", line)
        spec, rest = (m.group(1), m.group(2)) if m else ("", line)
        if spec and re.match(r"^T(?=\b|\d)", rest):  # "12-146T 409": last digit is the volume
            spec, rest = spec.rstrip()[:-1], spec.rstrip()[-1] + rest
        spec = re.sub(r"(\d) (?=\d)", r"\1", spec.strip().rstrip(","))
        rest = rest.strip().lstrip(",").strip()
        # wrapped line continuing the previous entry ("147, 303; 5T 339")
        if entries and re.search(r"(\b\d?[A-Z][A-Za-z]{0,3}|[,;])$", entries[-1]["refs"]):
            entries[-1]["refs"] += " " + (raw if not spec else (spec + " " + rest)).strip()
            continue
        verses = []
        for part in filter(None, (x.strip() for x in spec.split(","))):
            r = re.match(r"^(\d+)(?:\s*[-–]\s*(\d+))?$", part)
            if r:
                a = int(r.group(1))
                b = int(r.group(2)) if r.group(2) else a
                verses.append([a, b])
        entries.append({"verses": verses or None, "refs": rest if verses else line})
    for e in entries:
        r = re.sub(r"\s+", " ", e["refs"]).strip()
        r = re.sub(r"\b[Il]T\b", "1T", r)                    # "IT 31" -> "1T 31" (Testimonies vol. 1)
        r = re.sub(r"(\d) (?=\d)", r"\1", r)                 # "7T 1 1 1" -> "7T 111"
        r = re.sub(r"\s+([,;])", r"\1", r)
        r = re.sub(r"([,;])(?=\S)", r"\1 ", r)
        r = re.sub(r"\b(\d?[A-Z][A-Za-z]{0,3})(\d)", r"\1 \2", r)  # "GC311" -> "GC 311"
        e["refs"] = r
        if e["verses"] and maxv and any(b > maxv for _, b in e["verses"]):
            report(f"EGW verse list beyond the chapter, kept as chapter-wide: {e['verses']} {r}")
            e["verses"] = None
    return entries


# --------------------------------------------------------------------------
# Structure
# --------------------------------------------------------------------------

HEADING = re.compile(r"^(?:C ?H ?A ?P ?T ?E ?R|P ?S ?A ?L ?M)\s+(\d+)$")  # OCR: "C HAPTER 51"
EGW = re.compile(r"^ELLEN\s+G\.\s+WHITE\s+COMMENTS$")
ADDITIONAL = re.compile(r"^ADDITIONAL\s+NOTES?\b.*$")
NOTE = re.compile(r"^((?:\d|[Il](?=\d|\.))[\dIl]{0,2}(?: \d)?)(?:\s?[-–]\s?(\d{1,3}))?\.\s+(\S.*)$")
SUMMARY = re.compile(r"^1\s+[A-Z][a-z]+\s+[a-z]")  # KJV chapter argument "1 He sheweth ..."


def note_number(tok):
    return int(tok.replace(" ", "").replace("I", "1").replace("l", "1"))


def lemma_words(text):
    first = re.split(r"(?<=[.?!])\s", text, maxsplit=1)[0]
    return first, [w for w in re.findall(r"[a-z]+", first.lower()) if len(w) >= 3]


def split_notes(body, verse_words, maxv):
    """Pick which 'N. Lemma.' lines really start verse notes.

    Candidates are scored, then the best-scoring strictly increasing sequence of
    verse numbers is kept (weighted longest increasing subsequence).  This drops
    numbered lists inside essays and wrapped lines that begin with a number."""
    cands = []
    for i, line in enumerate(body):
        m = NOTE.match(line)
        if not m:
            continue
        v = note_number(m.group(1))
        v2 = int(m.group(2)) if m.group(2) else None
        if not (1 <= v <= maxv) or (v2 is not None and not v < v2 <= maxv):
            continue
        first, words = lemma_words(m.group(3))
        kjv = set()
        for x in range(v, (v2 or v) + 1):
            kjv |= verse_words.get(x, set())
        score = 0.2
        frac = sum(w in kjv for w in words) / len(words) if words and kjv else 0
        if frac >= 0.5:
            score += 2.0 * frac   # lemma is quoted from this KJV verse (strongest signal)
        if i == 0 or not body[i - 1]:
            score += 0.5          # starts a paragraph
        if len(first.split()) <= 8:
            score += 0.3          # short lemma, typical of a verse note
        cands.append((i, v, v2, score, m.group(3)))

    best = [0.0] * len(cands)
    prev = [-1] * len(cands)
    for a in range(len(cands)):
        best[a] = cands[a][3]
        for b in range(a):
            if cands[b][1] < cands[a][1] and (cands[b][2] or cands[b][1]) < cands[a][1] \
                    and best[b] + cands[a][3] > best[a]:
                best[a], prev[a] = best[b] + cands[a][3], b
    chosen = []
    if cands:
        k = max(range(len(cands)), key=lambda x: best[x])
        while k != -1:
            chosen.append(cands[k])
            k = prev[k]
        chosen.reverse()

    starts = {c[0]: c for c in chosen}
    intro, notes = [], []
    for i, line in enumerate(body):
        if i in starts:
            _, v, v2, _, rest = starts[i]
            notes.append({"v": v, "v2": v2, "lines": [rest]})
        elif notes:
            notes[-1]["lines"].append(line)
        else:
            intro.append(line)
    return intro, notes


def parse_book(lines, book_idx, maxv, kjv_words, single_chapter, word_fixes):
    code = CODES[book_idx - 1]
    chapters = {}
    intro_lines = []
    state = "intro"   # intro -> body -> (additional | egw) -> next chapter
    ch = None
    last_v = 0        # greedy verse tracking, only used to spot missing chapter headings
    buf = []          # lines of the current block
    seen_outline = False
    # chapters that have a real heading somewhere in the file; only the others may be inferred
    with_heading = {int(h.group(1)) for h in map(HEADING.match, lines) if h}

    def can_infer(n):
        return n in maxv and n not in chapters and n not in with_heading

    carry = []  # prose found after an EGW list: it introduces the next chapter

    def new_chapter(n, how):
        nonlocal ch, last_v, state, buf, carry
        flush()
        if n in chapters:
            report(f"{code} {n}: duplicate chapter text, kept the later copy")
        chapters[n] = {"body": carry + [""], "additional": [], "egwLines": [], "how": how}
        ch, last_v, state, buf, carry = n, 0, "body", [], []

    def flush():
        nonlocal buf
        if state == "intro":
            intro_lines.extend(buf)
        elif ch is not None:
            c = chapters[ch]
            if state == "body":
                c["body"].extend(buf)
            elif state == "additional":
                c["additional"][-1]["lines"].extend(buf)
            elif state == "egw":
                c["egwLines"].extend(buf)
            elif state == "after":
                carry.extend(buf)
        buf = []

    for i, line in enumerate(lines):
        h = HEADING.match(line)
        if h:
            n = int(h.group(1))
            if ch is not None and n > ch + 1:
                report(f"{code}: heading jumps from {ch} to {n}")
            new_chapter(n, "heading")
            continue
        if single_chapter and state == "intro":
            m = NOTE.match(line)
            if m and m.group(3).startswith("Outline"):
                seen_outline = True
            elif SUMMARY.match(line) or (seen_outline and m and note_number(m.group(1)) == 1):
                new_chapter(1, "single")
                if not m:
                    buf.append(line)
                    continue
        if state == "intro":
            buf.append(line)
            continue
        if EGW.match(line):
            flush()
            state = "egw"
            continue
        if ADDITIONAL.match(line):
            flush()
            chapters[ch]["additional"].append({"title": line.title(), "lines": []})
            state = "additional"
            continue
        if state in ("egw", "after") and SUMMARY.match(line) and can_infer(ch + 1):
            report(f"{code}: no heading for chapter {ch + 1}, started it at the chapter summary")
            new_chapter(ch + 1, "inferred")
            buf.append(line)
            continue
        if state == "egw" and len(re.findall(r"\b[a-z]{4,}\b", line)) >= 4 \
                and not re.match(r"^[\dIl(]", line):
            flush()           # prose after the reference list: the EGW block is over
            state = "after"
        m = NOTE.match(line)
        if m and state in ("body", "egw", "after"):
            v = note_number(m.group(1))
            if (state in ("egw", "after") or v < last_v) and v <= 3 and can_infer(ch + 1):
                # verse numbers restarted and this chapter has no heading in the file
                report(f"{code}: no heading for chapter {ch + 1}, started it at note {v}.")
                new_chapter(ch + 1, "inferred")
            if state == "body" and last_v < v <= maxv.get(ch, 200):
                last_v = v
        buf.append(line)
    flush()
    if carry and ch is not None:  # prose after the last chapter's EGW list
        chapters[ch]["additional"].append({"title": "", "lines": carry})

    # ---- assemble output ----
    out_ch = []
    for n in sorted(chapters):
        c = chapters[n]
        intro, notes = split_notes(c["body"], kjv_words.get(n, {}), maxv.get(n, 200))
        notes = [{"v": nt["v"], **({"v2": nt["v2"]} if nt["v2"] else {}),
                  "paras": reflow(nt["lines"], word_fixes)} for nt in notes]
        out_ch.append({
            "chapter": n,
            "intro": reflow(intro, word_fixes),
            "notes": notes,
            "additional": [{"title": a["title"], "paras": reflow(a["lines"], word_fixes)} for a in c["additional"]],
            "egw": parse_egw(c["egwLines"], maxv.get(n)),
        })
        nv = maxv.get(n)
        if nv is None:
            report(f"{code} {n}: chapter does not exist in KJV")
        elif not notes:
            report(f"{code} {n}: no verse notes found")
    missing = [c for c in maxv if c not in chapters]
    if missing:
        report(f"{code}: missing chapters {missing}")
    return {"book": book_idx, "code": code, "intro": reflow(intro_lines, word_fixes), "chapters": out_ch}


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main():
    names, counts, kjv_words = load_kjv()
    files = {}
    for p in glob.glob(os.path.join(TXT_DIR, "SdaBc-*_djvu.htm")):
        m = re.search(r"\((\d{2})(?:-(\d{2}))?\)", os.path.basename(p))
        if m:
            files[int(m.group(1))] = p

    raw = {k: pre_clean(load_pre(p)) for k, p in files.items()}
    word_fixes = build_word_fixes("\n".join("\n".join(v) for v in raw.values()))

    # 2 John and 3 John share one file
    if 63 in raw:
        lines = raw.pop(63)
        cut = next(i for i, l in enumerate(lines) if re.match(r"^The Third Epistle of JOHN", l))
        raw[63], raw[64] = lines[:cut], lines[cut:]

    os.makedirs(OUT_DIR, exist_ok=True)
    index = []
    for b in range(1, 67):
        if b not in raw:
            report(f"{CODES[b - 1]}: no commentary file")
            continue
        single = len(counts[b]) == 1
        book = parse_book(raw[b], b, counts[b], kjv_words[b], single, word_fixes)
        book["name"] = names[b - 1]
        path = os.path.join(OUT_DIR, f"{b:02d}-{book['code']}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(book, f, ensure_ascii=False, indent=1)
        n_notes = sum(len(c["notes"]) for c in book["chapters"])
        covered = sum(len({n["v"] for n in c["notes"]}) for c in book["chapters"])
        total_v = sum(counts[b].values())
        index.append({"book": b, "code": book["code"], "name": book["name"], "file": os.path.basename(path),
                      "chapters": len(book["chapters"]), "kjvChapters": len(counts[b]),
                      "notes": n_notes, "versesWithNotes": covered, "kjvVerses": total_v,
                      "egwEntries": sum(len(c["egw"]) for c in book["chapters"])})

    with open(os.path.join(OUT_DIR, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
    with open(FIXES, "w", encoding="utf-8") as f:
        json.dump(dict(sorted(word_fixes.items())), f, ensure_ascii=False, indent=1)
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(report_lines) + "\n")

    print(f"{'book':5} {'ch':>7} {'notes':>6} {'verses w/ note':>15} {'egw':>5}")
    for e in index:
        flag = "" if e["chapters"] == e["kjvChapters"] else "  <-- chapters"
        print(f"{e['code']:5} {e['chapters']:>3}/{e['kjvChapters']:<3} {e['notes']:>6} "
              f"{e['versesWithNotes']:>6}/{e['kjvVerses']:<6} ({100 * e['versesWithNotes'] / e['kjvVerses']:4.0f}%) {e['egwEntries']:>5}{flag}")
    print(f"\nword fixes: {len(word_fixes)}   report lines: {len(report_lines)}")


if __name__ == "__main__":
    sys.exit(main())
