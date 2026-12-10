# Bible

A Bible study page: Portuguese text (ACF, ARA, ARC, Almeida 1911, Bíblia Livre) side by side
with the SDA Bible Commentary (English), Ellen G. White references and an optional KJV parallel.

Live: https://a-nelas.github.io/Bible/

## Use

- Pick a book and chapter, or type a reference in **Ir para…** (`Jo 3:16`, `Sl 23`, `1co13:4`).
- Click a verse to jump to its commentary note. References inside the commentary are links;
  hover one to preview the Portuguese text.
- `←` / `→` change chapter, `/` focuses the reference box.
- Works offline too: open `site/index.html` directly from disk.

## Layout

- `site/`: the static page (`index.html`, `app.js`, `style.css`) and its generated data
  (`site/data/`, one JS file per book, so the page also works from `file://`).
- `scripts/clean_commentary.py`: turns the OCR text of the commentary into per-verse JSON.
- `scripts/build_site.py`: builds `site/data/` from the Bibles, `kjv.txt` and the cleaned commentary.

The source files these scripts read (commentary scans/OCR, Bible JSON) are not in this repo.

## Sources

- Portuguese Bibles: [damarals/biblias](https://github.com/damarals/biblias) v1.0.0.
- KJV: public domain.
- *The Seventh-day Adventist Bible Commentary*, F. D. Nichol (ed.), Review and Herald, 1978.
  ACF, ARA, ARC and the commentary remain under their owners' copyright; this is a
  non-commercial personal study page.
