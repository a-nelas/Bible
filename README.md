# Bible

A Bible study page: the Portuguese Bible (ACF, ARA, ARC, Almeida 1911, Bíblia Livre) or the KJV,
with the SDA Bible Commentary and the Ellen G. White Comments for every verse.

Live: https://a-nelas.github.io/Bible/

## Use

- Pick a book and chapter, or type a reference in the top box (`Jo 3:16`, `Sl 23`, `1co13:4`,
  `John 3:16`). Anything that is not a reference is searched.
- **Versão** picks the reading text: any of the five Portuguese versions or the KJV; **Paralelo**
  shows a second one under each verse.
- Click a verse: the **Versículo** tab shows every commentary on it, each in its original
  language (SDA Bible Commentary in English, Ellen G. White Comments, and, in a local copy, the
  Portuguese CPB edition). **Capítulo** and **Livro** show the whole chapter and the book introduction.
- References inside the commentary are links; hover one to preview the verse.
- **Comparar versões** (or `C`) shows the selected verse in all five Portuguese versions and the KJV.
- **Buscar** searches the whole Bible, one testament, the open book or only the open chapter, in the
  Bible text, the commentary or the Ellen G. White Comments. Accents are ignored and words match from
  their start (`amor` finds *amoroso*, not *clamor*); put a phrase in quotes for an exact match. A
  reference (`Jo 3:16`, `Rm 8:28-30`, `Sl 23`) shows its verses. Results stay open as you click them.
- Ellen G. White references link to [EGW Writings](https://egwwritings.org).
- The interface is in Portuguese; **PT | EN** switches it to English. ⚙ sets the text size and the
  theme (dark by default).
- `←` / `→` change chapter, `/` focuses the reference box. On a phone the commentary opens as a
  panel from the bottom.
- Works offline too: open `site/index.html` directly from disk.

## Comentário em português

O comentário bíblico usado nesta página está em inglês (*The Seventh-day Adventist Bible
Commentary*, Review and Herald, 1953–1957; ed. revisada 1976–1980). A versão oficial em
português é o **Comentário Bíblico Adventista do Sétimo Dia**, publicado pela
[Casa Publicadora Brasileira](https://www.cpb.com.br) (CPB) em sete volumes (Série Logos,
tradução da edição revisada em inglês). Ela é a referência autorizada em português e deve ser
preferida para citação e estudo. Esta página não traduz o comentário.

Quem tiver os volumes da CPB pode montar uma cópia local que mostra o texto em português ao lado
do inglês (aba **Versículo**, e o seletor **SDABC · EN / CBA · PT** nas abas Capítulo e Livro): `scripts/parse_cpb.py` lê o PDF e
`scripts/build_site.py` grava `site/data/cpb/` e `site/data/local.js`. Esses arquivos ficam
apenas no computador (estão no `.gitignore`) e nunca são publicados.

## Layout

- `site/`: the static page (`index.html`, `app.js`, `style.css`) and its generated data
  (`site/data/`, one JS file per book, so the page also works from `file://`).
- `scripts/clean_commentary.py`: turns the English commentary into per-verse JSON.
- `scripts/parse_egw.py`: reads the *Ellen G. White Comments* EPUBs into per-chapter JSON.
- `scripts/parse_cpb.py`: reads the CPB Portuguese PDF (local use only, see above).
- `scripts/build_site.py`: builds `site/data/` from the Bibles and the parsed commentary.
- `data/`: the parsed commentary (JSON) that `build_site.py` reads.

Source files, kept locally and not in this repo:

```
Bibles/
  EN-KJV/          kjv.txt (source) and KJV.json (the same text, in the PT layout)
  PT/              ACF, ARA, ARC, ALM1911, BLIVRE (.json)
SDA Commentary/
  EN-COMMENTARY/   SdaBc-<vol> (<book>) <Name>.pdf, one per Bible book; vol. 9 Source Book
  EN-EGW/          SDA Bible Commentary vol. N (EGW).epub
  PT-Logos/        Série Logos Vol. N - <livros>.pdf
```

## Sources

- Portuguese Bibles: [damarals/biblias](https://github.com/damarals/biblias) v1.0.0.
- KJV: public domain, 1769 Oxford text with the translators' added words in [brackets].
  `KJV.json` is written from `kjv.txt`: the downloadable KJV JSONs checked
  (thiagobodruk/bible, scrollmapper/bible_databases) drop the brackets, change LORD to
  Lord or mix margin notes into the text.
- *The Seventh-day Adventist Bible Commentary*, F. D. Nichol (ed.), Review and Herald, 1978.
- *Ellen G. White Comments* (SDA Bible Commentary supplements), Ellen G. White Estate.
- *Comentário Bíblico Adventista do Sétimo Dia*, Casa Publicadora Brasileira (not published here).

ACF, ARA, ARC, the commentary and the Ellen G. White Comments remain under their owners'
copyright; this is a non-commercial personal study page.
