'use strict';

/* Data loader.  Data files are plain scripts that call BD.put(key, data),
   so the page also works when opened straight from disk (file://). */
const BD = {
  store: Object.create(null),
  waiting: Object.create(null),
  put(key, data) {
    this.store[key] = data;
    const w = this.waiting[key];
    delete this.waiting[key];
    if (w) w.forEach(f => f.res(data));
  },
  load(key, src) {
    if (key in this.store) return Promise.resolve(this.store[key]);
    return new Promise((res, rej) => {
      if (this.waiting[key]) { this.waiting[key].push({ res, rej }); return; }
      this.waiting[key] = [{ res, rej }];
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => s.remove();
      s.onerror = () => {
        const w = this.waiting[key] || [];
        delete this.waiting[key];
        s.remove();
        w.forEach(f => f.rej(new Error(src)));
      };
      document.head.appendChild(s);
    });
  },
};

const App = (() => {
  let META, BOOKS, BY_CODE, VERSIONS;
  let LOCAL = { cpb: [] };          // site/data/local.js (local copy only)
  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => s.toLowerCase().replace(/[.\s]/g, '');
  // lower case, accents removed, same length (for search and highlighting)
  const fold = s => s.toLowerCase().replace(/[^\u0000-\u007f]/g, c => c.normalize('NFD')[0]);

  /* ---------- preferences ---------- */
  const DEFAULTS = { version: 'ACF', parallel: '', font: 19, theme: 'dark', ui: 'pt', chapterSrc: 'en' };
  const readJSON = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const prefs = (() => {
    const saved = readJSON('bible.prefs.v2');
    if (saved) return Object.assign({}, DEFAULTS, saved);
    // first visit after the redesign: keep reading choices, start in the new dark theme
    const old = readJSON('bible.prefs') || {};
    const p = Object.assign({}, DEFAULTS);
    for (const k of ['version', 'parallel', 'font']) if (k in old) p[k] = old[k];
    if (p.parallel === 'KJV' && p.version === 'KJV') p.parallel = '';
    return p;
  })();
  const savePrefs = () => localStorage.setItem('bible.prefs.v2', JSON.stringify(prefs));

  const cur = { book: null, chapter: 0, verse: null };
  let view = null;          // data for the chapter on screen
  let tab = 'verse';        // verse | chapter | book | search
  let renderToken = 0;

  /* ---------- interface language ---------- */
  const I18N = {
    pt: {
      prevCh: 'Capítulo anterior (←)', nextCh: 'Próximo capítulo (→)', book: 'Livro', chapter: 'Capítulo',
      jumpPh: 'Ir para Jo 3:16 ou buscar palavras', jumpAria: 'Ir para referência ou buscar',
      jumpTitle: 'Referência (ex.: Jo 3:16) ou palavras para buscar (/)',
      version: 'Versão', parallel: 'Paralelo', uiLang: 'Idioma da interface', settings: 'Configurações',
      textSize: 'Tamanho do texto', smaller: 'Diminuir texto', larger: 'Aumentar texto',
      theme: 'Tema', dark: 'Escuro', light: 'Claro', textPane: 'Texto bíblico', commPane: 'Comentário',
      tabVerse: 'Versículo', tabChapter: 'Capítulo', tabBook: 'Livro', tabSearch: 'Buscar', close: 'Fechar',
      OT: 'Antigo Testamento', NT: 'Novo Testamento', grpPT: 'Português', grpEN: 'Inglês',
      parallelOf: 'paralelo', compare: 'Comparar versões', compareKey: 'Comparar versões (C)',
      prevVerse: 'Versículo anterior', nextVerse: 'Próximo versículo', closeEsc: 'Fechar (Esc)',
      pickVerse: 'Clique num versículo para ver todos os comentários sobre ele.',
      noVerseComm: 'Sem comentário para este versículo.', seeChapter: 'Ver o comentário do capítulo',
      inChapter: 'ver no capítulo', noChapterComm: 'Sem comentário para este capítulo.',
      noNotes: 'Sem notas para este capítulo.', noIntro: 'Sem introdução para este livro.',
      egwRefs: 'Referências de Ellen G. White', egwOpen: 'Abrir em EGW Writings',
      cpbLink: 'em português: CPB', cpbTitle: 'Edição oficial em português: Comentário Bíblico Adventista do Sétimo Dia (Casa Publicadora Brasileira)',
      refUnknown: 'Referência não reconhecida',
      searchPh: 'Palavras, "frase exata" ou Jo 3:16', searchBtn: 'Buscar', searchWhere: 'Onde buscar', searchBooks: 'Livros',
      scBible: v => `Bíblia (${v})`, scComm: 'Comentário SDA (inglês)', scCpb: 'Comentário CBA (português, Gn–Dt)',
      scEgw: 'Ellen G. White (texto completo, inglês)',
      rgAll: 'Toda a Bíblia', rgOT: 'AT', rgNT: 'NT',
      inAll: 'em toda a Bíblia', inOT: 'no Antigo Testamento', inNT: 'no Novo Testamento', inPlace: p => `em ${p}`,
      searching: (b, i, n) => `Buscando… ${b} (${i}/${n})`,
      showing: (n, total, where) => `Mostrando ${n} de ${total} resultados ${where}.`,
      results: (n, where) => `${n} resultado${n > 1 ? 's' : ''} ${where}`, noResults: where => `Nenhum resultado ${where}.`,
      tooShort: 'Escreva pelo menos uma palavra de duas letras.', notCovered: where => `Esta fonte não tem texto ${where}.`,
      badChapter: (b, n) => `${b} tem ${n} capítulo${n > 1 ? 's' : ''}.`, badVerse: (c, n) => `${c} tem ${n} versículos.`,
      openPlace: p => `Abrir ${p}`, seeNote: 'ver comentário', intro: 'introdução', showResults: 'Resultados da busca',
      docTitle: 'Estudo Bíblico', noData: 'Dados não encontrados. Execute <code>python -I scripts/build_site.py</code>.',
      loadFail: f => `Não foi possível carregar ${f}`,
    },
    en: {
      prevCh: 'Previous chapter (←)', nextCh: 'Next chapter (→)', book: 'Book', chapter: 'Chapter',
      jumpPh: 'Go to John 3:16 or search words', jumpAria: 'Go to reference or search',
      jumpTitle: 'Reference (e.g. John 3:16) or words to search (/)',
      version: 'Version', parallel: 'Parallel', uiLang: 'Interface language', settings: 'Settings',
      textSize: 'Text size', smaller: 'Smaller text', larger: 'Larger text',
      theme: 'Theme', dark: 'Dark', light: 'Light', textPane: 'Bible text', commPane: 'Commentary',
      tabVerse: 'Verse', tabChapter: 'Chapter', tabBook: 'Book', tabSearch: 'Search', close: 'Close',
      OT: 'Old Testament', NT: 'New Testament', grpPT: 'Portuguese', grpEN: 'English',
      parallelOf: 'parallel', compare: 'Compare versions', compareKey: 'Compare versions (C)',
      prevVerse: 'Previous verse', nextVerse: 'Next verse', closeEsc: 'Close (Esc)',
      pickVerse: 'Click a verse to see every commentary on it.',
      noVerseComm: 'No commentary for this verse.', seeChapter: 'See the chapter commentary',
      inChapter: 'see in chapter', noChapterComm: 'No commentary for this chapter.',
      noNotes: 'No notes for this chapter.', noIntro: 'No introduction for this book.',
      egwRefs: 'Ellen G. White references', egwOpen: 'Open in EGW Writings',
      cpbLink: 'in Portuguese: CPB', cpbTitle: 'Official Portuguese edition: Comentário Bíblico Adventista do Sétimo Dia (Casa Publicadora Brasileira)',
      refUnknown: 'Reference not recognized',
      searchPh: 'Words, "exact phrase" or John 3:16', searchBtn: 'Search', searchWhere: 'Where to search', searchBooks: 'Books',
      scBible: v => `Bible (${v})`, scComm: 'SDA Commentary (English)', scCpb: 'CBA Commentary (Portuguese, Gen–Deut)',
      scEgw: 'Ellen G. White (full text, English)',
      rgAll: 'Whole Bible', rgOT: 'OT', rgNT: 'NT',
      inAll: 'in the whole Bible', inOT: 'in the Old Testament', inNT: 'in the New Testament', inPlace: p => `in ${p}`,
      searching: (b, i, n) => `Searching… ${b} (${i}/${n})`,
      showing: (n, total, where) => `Showing ${n} of ${total} results ${where}.`,
      results: (n, where) => `${n} result${n > 1 ? 's' : ''} ${where}`, noResults: where => `No results ${where}.`,
      tooShort: 'Type at least one word of two letters.', notCovered: where => `This source has no text ${where}.`,
      badChapter: (b, n) => `${b} has ${n} chapter${n > 1 ? 's' : ''}.`, badVerse: (c, n) => `${c} has ${n} verses.`,
      openPlace: p => `Open ${p}`, seeNote: 'see commentary', intro: 'introduction', showResults: 'Search results',
      docTitle: 'Bible Study', noData: 'Data not found. Run <code>python -I scripts/build_site.py</code>.',
      loadFail: f => `Could not load ${f}`,
    },
  };
  const t = (key, ...a) => {
    const v = (I18N[prefs.ui] || I18N.pt)[key];
    return typeof v === 'function' ? v(...a) : (v ?? key);
  };
  const bookName = b => prefs.ui === 'en' ? b.en : b.pt;

  // Commentary sources, named in their own language (never translated).
  const SRC = {
    en: { name: 'SDA Bible Commentary', edition: '1978', egw: 'Ellen G. White Comments', addl: 'Additional Note', chap: 'ch.' },
    pt: { name: 'Comentário Bíblico Adventista', edition: 'CPB', egw: 'Comentários de Ellen G. White', addl: 'Nota adicional', chap: 'cap.' },
  };

  function applyLang() {
    document.documentElement.lang = prefs.ui;
    $$('[data-i18n]').forEach(e => { e.textContent = t(e.dataset.i18n); });
    $$('[data-i18n-title]').forEach(e => { e.title = t(e.dataset.i18nTitle); });
    $$('[data-i18n-aria]').forEach(e => e.setAttribute('aria-label', t(e.dataset.i18nAria)));
    $$('[data-i18n-ph]').forEach(e => { e.placeholder = t(e.dataset.i18nPh); });
    $$('#ui-lang button').forEach(b => b.classList.toggle('on', b.dataset.ui === prefs.ui));
    $('#cmp').setAttribute('aria-label', t('compare'));
    buildBookOptions();
    buildVersionOptions();
  }

  /* ---------- book names ---------- */
  const EN_ABBR = {
    GEN: 'gen genesis', EXO: 'ex exod exodus', LEV: 'lev leviticus', NUM: 'num numbers',
    DEU: 'deut deuteronomy', JOS: 'josh joshua', JDG: 'judg judges', RUT: 'ruth',
    '1SA': '1sam 1samuel', '2SA': '2sam 2samuel', '1KI': '1ki 1kings', '2KI': '2ki 2kings',
    '1CH': '1chron 1chronicles 1chr', '2CH': '2chron 2chronicles 2chr', EZR: 'ezra',
    NEH: 'neh nehemiah', EST: 'esth est esther', JOB: 'job', PSA: 'ps psa psalm psalms',
    PRO: 'prov proverbs', ECC: 'eccl eccles ecclesiastes', SNG: 'song songofsolomon cant canticles',
    ISA: 'isa isaiah', JER: 'jer jeremiah', LAM: 'lam lamentations', EZK: 'eze ezek ezekiel',
    DAN: 'dan daniel', HOS: 'hos hosea', JOL: 'joel', AMO: 'amos', OBA: 'obad obadiah',
    JON: 'jonah', MIC: 'mic micah', NAM: 'nah nahum', HAB: 'hab habakkuk', ZEP: 'zeph zephaniah',
    HAG: 'hag haggai', ZEC: 'zech zechariah', MAL: 'mal malachi', MAT: 'matt matthew',
    MRK: 'mark', LUK: 'luke', JHN: 'john', ACT: 'acts', ROM: 'rom romans',
    '1CO': '1cor 1corinthians', '2CO': '2cor 2corinthians', GAL: 'gal galatians',
    EPH: 'eph ephesians', PHP: 'phil philippians', COL: 'col colossians',
    '1TH': '1thess 1thessalonians', '2TH': '2thess 2thessalonians', '1TI': '1tim 1timothy',
    '2TI': '2tim 2timothy', TIT: 'titus', PHM: 'philem philemon', HEB: 'heb hebrews',
    JAS: 'james jas', '1PE': '1pet 1peter', '2PE': '2pet 2peter', '1JN': '1john',
    '2JN': '2john', '3JN': '3john', JUD: 'jude', REV: 'rev revelation',
  };
  const EN = {};            // English name/abbreviation -> code (English commentary links)
  const PT_EXACT = {};      // Portuguese, accents kept -> code (jump box, Portuguese commentary)
  const PT_LOOSE = {};      // accents removed -> code

  function buildNames() {
    for (const b of BOOKS) {
      for (const a of EN_ABBR[b.code].split(' ')) EN[a] = b.code;
      EN[norm(b.en)] = b.code;
    }
    const add = (map, key, code) => { if (!(key in map)) map[key] = code; };
    for (const b of BOOKS) {
      add(PT_EXACT, norm(b.ptAbbr), b.code);
      add(PT_EXACT, norm(b.pt), b.code);
    }
    for (const b of BOOKS) {
      add(PT_LOOSE, strip(norm(b.ptAbbr)), b.code);
      add(PT_LOOSE, strip(norm(b.pt)), b.code);
      add(PT_LOOSE, b.code.toLowerCase(), b.code);
    }
  }

  function findBook(s, { prefix = true } = {}) {
    const k = norm(s);
    if (!k) return null;
    const l = strip(k);
    const first = prefs.ui === 'en' ? [EN[l], PT_EXACT[k], PT_LOOSE[l]] : [PT_EXACT[k], PT_LOOSE[l], EN[l]];
    const hit = first.find(Boolean);
    if (hit) return hit;
    if (!prefix) return null;
    const order = prefs.ui === 'en' ? ['en', 'pt'] : ['pt', 'en'];
    for (const f of order) for (const b of BOOKS) if (strip(norm(b[f])).startsWith(l)) return b.code;
    return null;
  }

  /* ---------- Ellen G. White references ---------- */
  const EGW_EN = {
    AA: 'The Acts of the Apostles', AH: 'The Adventist Home', CD: 'Counsels on Diet and Foods',
    CE: 'Christian Education', CG: 'Child Guidance', CH: 'Counsels on Health',
    ChS: 'Christian Service', CM: 'Colporteur Ministry', COL: "Christ's Object Lessons",
    CS: 'Counsels on Stewardship', CSW: 'Counsels on Sabbath School Work',
    CT: 'Counsels to Parents, Teachers, and Students', CW: 'Counsels to Writers and Editors',
    DA: 'The Desire of Ages', Ed: 'Education', EW: 'Early Writings', Ev: 'Evangelism',
    FE: 'Fundamentals of Christian Education', GC: 'The Great Controversy', GW: 'Gospel Workers',
    LS: 'Life Sketches', MB: 'Thoughts From the Mount of Blessing', MH: 'The Ministry of Healing',
    ML: 'My Life Today', MM: 'Medical Ministry', MYP: 'Messages to Young People',
    PK: 'Prophets and Kings', PP: 'Patriarchs and Prophets', SC: 'Steps to Christ',
    SG: 'Spiritual Gifts', SL: 'The Sanctified Life', SM: 'Selected Messages',
    SR: 'The Story of Redemption', T: 'Testimonies for the Church', Te: 'Temperance',
    TM: 'Testimonies to Ministers and Gospel Workers', WM: 'Welfare Ministry',
  };
  // Portuguese titles of the Ellen G. White books (CPB abbreviations)
  const EGW_PT = {
    AA: 'Atos dos Apóstolos', CBV: 'A Ciência do Bom Viver', CC: 'Caminho a Cristo',
    CPPE: 'Conselhos aos Professores, Pais e Estudantes', CRA: 'Conselhos Sobre o Regime Alimentar',
    CS: 'Conselhos Sobre Mordomia', CSS: 'Conselhos Sobre Saúde', DTN: 'O Desejado de Todas as Nações',
    Ed: 'Educação', Ev: 'Evangelismo', FEC: 'Fundamentos da Educação Cristã', GC: 'O Grande Conflito',
    HR: 'História da Redenção', LA: 'O Lar Adventista', MDC: 'O Maior Discurso de Cristo',
    ME: 'Mensagens Escolhidas', MJ: 'Mensagens aos Jovens', OE: 'Obreiros Evangélicos',
    PE: 'Primeiros Escritos', PJ: 'Parábolas de Jesus', PP: 'Patriarcas e Profetas',
    PR: 'Profetas e Reis', SC: 'Serviço Cristão', T: 'Testemunhos Para a Igreja',
    TM: 'Testemunhos Para Ministros e Obreiros Evangélicos', Te: 'Temperança',
  };
  // English book -> its Portuguese edition, for the tooltip
  const EGW_EN_PT = {
    DA: 'O Desejado de Todas as Nações', PP: 'Patriarcas e Profetas', PK: 'Profetas e Reis',
    GC: 'O Grande Conflito', AA: 'Atos dos Apóstolos', COL: 'Parábolas de Jesus',
    MH: 'A Ciência do Bom Viver', SC: 'Caminho a Cristo', Ed: 'Educação',
    MB: 'O Maior Discurso de Cristo', EW: 'Primeiros Escritos', SR: 'História da Redenção',
    T: 'Testemunhos Para a Igreja', AH: 'O Lar Adventista', MYP: 'Mensagens aos Jovens',
    GW: 'Obreiros Evangélicos', Ev: 'Evangelismo', SM: 'Mensagens Escolhidas',
  };

  function egwTitle(code, lang) {
    const m = code.match(/^(\d?)([A-Za-z]+?)(\d?)$/);
    if (!m) return '';
    const base = m[2], vol = m[1] || m[3];
    const v = vol ? `, vol. ${vol}` : '';
    if (lang === 'pt' && EGW_PT[base]) return EGW_PT[base] + v;
    if (EGW_EN[base]) return EGW_EN[base] + v + (EGW_EN_PT[base] ? ` — em português: ${EGW_EN_PT[base]}` : '');
    return EGW_PT[base] ? EGW_PT[base] + v : '';
  }
  const egwUrl = q => `https://egwwritings.org/search?query=${encodeURIComponent(q)}`;

  /* "6T 409; DA 167-177; COL 48, 112" or "PP, 45-51; T5, 384, 504":
     every page number links to EGW Writings, which opens that page. */
  function fmtEgw(refs, lang) {
    return refs.split(/;\s*/).map(piece => {
      const m = piece.match(/^\s*(\d?[A-Z][A-Za-z]{0,4}\d?)(,?)\s+(\d.*)$/);
      if (!m) return esc(piece);
      const [, code, comma, pages] = m;
      const title = egwTitle(code, lang);
      const name = title ? `<abbr title="${esc(title)}">${esc(code)}</abbr>` : esc(code);
      const links = esc(pages).replace(/\d+(?:[-–]\d+)?/g, pg =>
        `<a class="egw-link" href="${egwUrl(code + ' ' + pg.split(/[-–]/)[0])}" target="_blank" rel="noopener" title="${esc(t('egwOpen'))}">${pg}</a>`);
      return `${name}${comma} ${links}`;
    }).join('; ');
  }
  const rangeLabel = rs => rs.map(([a, b]) => a === b ? a : `${a}–${b}`).join(', ');
  const overlaps = (rs, a, b) => rs && rs.some(([x, y]) => x <= b && y >= a);
  const versesLabel = rs => `${rs.length > 1 || rs[0][0] !== rs[0][1] ? 'vv.' : 'v.'} ${rangeLabel(rs)}`;

  /* ---------- scripture links inside the commentary ---------- */
  const REF_EN = /(\b(?:[Cc]hs?\.|[Cc]hapters?|[Vv]s?\.|[Vv]erses?|(?:[1-3] ?)?(?:Song of Solomon|[A-Z][a-z]{1,13})\.?) )?(\d{1,3})(?::(\d{1,3}))?(?:\s?[-–]\s?(\d{1,3}))?/g;
  const REF_PT = /((?<![\wÀ-ÿ])(?:caps?\.|cap[íi]tulos?|vv?\.|vs\.|vers[íi]culos?|(?:[1-3] ?)?[A-ZÀ-Ý][a-zà-ÿ]{0,12}\.?) )?(?<![\d:])(\d{1,3})(?::(\d{1,3}))?(?:\s?[-–]\s?(\d{1,3}))?/g;

  function linkify(html, lang) {
    const ctx = view;
    let lastBook = null;
    const pt = lang === 'pt';
    return html.replace(pt ? REF_PT : REF_EN, (m, pre, a, b, c, off, str) => {
      const p = pre ? pre.trim() : '';
      const isCh = /^(chs?\.|chapters?|caps?\.|cap[íi]tulos?)$/i.test(p);
      const isV = /^(vs?\.|vv\.|verses?|vers[íi]culos?)$/i.test(p);
      const lookup = s => pt ? PT_EXACT[norm(s)] : EN[norm(s)];
      let book, ch, v = null, v2 = null;
      if (p && b) {
        if (isV) return m;
        book = isCh ? ctx.book : lookup(p);
        if (!book) return m;
        ch = +a; v = +b; v2 = c ? +c : null;
      } else if (p) {
        if (isV) { book = ctx.book; ch = ctx.chapter; v = +a; v2 = c ? +c : null; }
        else if (isCh) { book = ctx.book; ch = +a; }
        else {
          book = lookup(p);
          if (!book || BY_CODE[book].chapters !== 1) return m;
          ch = 1; v = +a; v2 = c ? +c : null;
        }
      } else if (b && lastBook && /[;,] ?$/.test(str.slice(Math.max(0, off - 2), off))) {
        book = lastBook; ch = +a; v = +b; v2 = c ? +c : null;
      } else {
        return m;
      }
      const bk = BY_CODE[book];
      if (!bk || ch < 1 || ch > bk.chapters || (v !== null && v < 1)) return m;
      lastBook = book;
      const hash = `${book}.${ch}${v ? '.' + v : ''}`;
      const data = `${book}.${ch}.${v || ''}.${v2 || ''}`;
      return `<a class="ref" href="#${hash}" data-ref="${data}">${m}</a>`;
    });
  }

  /* ---------- lemma (the phrase a note comments on) ---------- */
  const words = s => (fold(s).match(/[a-z]+/g) || []);
  function splitLemma(p, first, verseWords) {
    const m = p.match(/^([“"‘(]?[A-ZÀ-Ý][^.!?:;]{0,80}?[.!?][”’"]?)(\s|$)/);
    if (!m) return null;
    const w = words(m[1]);
    if (!w.length) return null;
    if (first) return w.length <= 14 ? m[1] : null;
    if (w.length > 8 || !verseWords) return null;
    const hit = w.filter(x => verseWords.has(x)).length;
    return hit / w.length >= 0.6 ? m[1] : null;
  }
  function para(p, lemma, lang) {
    if (lemma) {
      return `<p><span class="lemma">${linkify(esc(lemma), lang)}</span>${linkify(esc(p.slice(lemma.length)), lang)}</p>`;
    }
    return `<p>${linkify(esc(p), lang)}</p>`;
  }
  function noteParas(s, n) {
    const v2 = n.v2 || n.v;
    const verseWords = new Set();
    for (let i = n.v; i <= v2; i++) words(s.lemmaVerses[i - 1] || '').forEach(w => verseWords.add(w));
    return n.paras.map((p, i) => para(p, splitLemma(p, i === 0, verseWords), s.lang)).join('');
  }
  const noteLabel = n => (n.v2 && n.v2 > n.v) ? `vv. ${n.v}–${n.v2}` : `v. ${n.v}`;

  /* ---------- data ---------- */
  const fileOf = code => BY_CODE[code].file;
  const loadPT = (ver, code) => BD.load(`pt/${ver}/${code}`, `data/pt/${ver}/${fileOf(code)}.js`);
  const loadKJV = code => BD.load(`kjv/${code}`, `data/kjv/${fileOf(code)}.js`);
  const loadBible = (id, code) => id === 'KJV' ? loadKJV(code) : loadPT(id, code);
  const loadComm = code => BD.load(`sdabc/${code}`, `data/sdabc/${fileOf(code)}.js`);
  const loadCpb = code => BD.load(`cpb/${code}`, `data/cpb/${fileOf(code)}.js`);
  const loadEgw = code => BY_CODE[code].egw ? BD.load(`egw/${code}`, `data/egw/${fileOf(code)}.js`) : Promise.resolve(null);
  const hasCpb = code => LOCAL.cpb.includes(code);
  const versionOf = id => VERSIONS.find(v => v.id === id);

  function fixFirstWord(t) {
    // Some editions print the first word of a chapter in capitals ("NO princípio").
    return t.replace(/^([A-ZÀ-Ý]{2,})(?=[\s,;:.])/, w =>
      /^(SENHOR|DEUS|JEOVÁ|JAVÉ|LORD|GOD)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase());
  }
  // One verse as HTML; KJV marks words added by the translators with [brackets] -> italics.
  function verseText(id, text, v) {
    let h = esc(v === 1 ? fixFirstWord(text || '') : text || '');
    if (id === 'KJV') h = h.replace(/\[([^\]]+)\]/g, '<i>$1</i>');
    return h;
  }

  function makeSource(lang, comm, chapter, lemmaVerses, egwText) {
    const ch = comm ? comm.chapters.find(c => c.chapter === chapter) || null : null;
    const notes = ch ? ch.notes : [];
    return {
      lang, comm, ch, notes, lemmaVerses: lemmaVerses || [], egwText: egwText || [],
      noteFor: v => notes.find(n => v >= n.v && v <= (n.v2 || n.v)),
      egwFor: v => (egwText || []).filter(e => e.verses && overlaps(e.verses, v, v)),
    };
  }
  const chapterSrc = () => (prefs.chapterSrc === 'pt' && view.src.pt) ? view.src.pt : view.src.en;

  /* ---------- rendering ---------- */
  async function renderChapter() {
    const token = ++renderToken;
    const { book, chapter } = cur;
    const bk = BY_CODE[book];
    const local = hasCpb(book);
    const parId = prefs.parallel && prefs.parallel !== prefs.version ? prefs.parallel : '';
    syncControls();
    let main, kjv, sdabc, par, egw, cpb, ara;
    try {
      [main, kjv, sdabc, par, egw, cpb, ara] = await Promise.all([
        loadBible(prefs.version, book), loadKJV(book), loadComm(book),
        parId ? loadBible(parId, book) : null,
        loadEgw(book).catch(() => null),
        local ? loadCpb(book).catch(() => null) : null,
        local ? loadPT('ARA', book) : null,
      ]);
    } catch (e) {
      toast(t('loadFail', e.message));
      return false;
    }
    if (token !== renderToken) return false;

    const kv = kjv[chapter - 1] || [];
    view = {
      book, chapter, kv,
      src: {
        en: makeSource('en', sdabc, chapter, kv, egw && egw.chapters[String(chapter)]),
        // the Portuguese edition prints its own Ellen G. White texts in each chapter
        pt: cpb ? makeSource('pt', cpb, chapter, ara[chapter - 1],
          (cpb.chapters.find(c => c.chapter === chapter) || {}).egwText) : null,
      },
    };
    const sources = [view.src.en, view.src.pt].filter(Boolean);
    const hasAny = v => sources.some(s => s.noteFor(v) || s.egwFor(v).length);
    document.title = `${bookName(bk)} ${chapter} · ${t('docTitle')}`;

    // Bible text
    const verses = main[chapter - 1] || [];
    const pv = par ? par[chapter - 1] || [] : null;
    const ver = versionOf(prefs.version);
    const parName = parId ? versionOf(parId).name : '';
    let h = `<header class="ch-head"><h1>${esc(bookName(bk))} <span class="ch-num">${chapter}</span></h1>
      <div class="ver-name">${esc(ver.name)}${parName ? ` <span class="sep">·</span> ${t('parallelOf')}: ${esc(parName)}` : ''}</div></header>`;
    const n = Math.max(verses.length, kv.length);
    for (let v = 1; v <= n; v++) {
      const text = verseText(prefs.version, verses[v - 1], v);
      const cls = hasAny(v) ? ' has-note' : '';
      const p2 = pv && pv[v - 1] ? `<span class="par">${verseText(parId, pv[v - 1], v)}</span>` : '';
      h += `<p class="verse${cls}" id="v${v}" data-v="${v}"><span class="vn">${v}</span><span class="vt">${text || '<span class="empty">—</span>'}</span>${p2}</p>`;
    }
    $('#text').innerHTML = h;
    renderComm();
    return true;
  }

  function renderComm() {
    for (const k of ['verse', 'chapter', 'book', 'search']) $(`#tab-${k}`).classList.toggle('active', tab === k);
    $('#sheet-open').textContent = t(tab === 'search' ? 'showResults' : 'commPane');
    const srcSeg = $('#src-seg');
    srcSeg.hidden = !(view && view.src.pt && (tab === 'chapter' || tab === 'book'));
    if (view) {
      const lang = chapterSrc().lang;
      $$('#src-seg button').forEach(b => b.classList.toggle('on', b.dataset.src === lang));
    }
    const comm = $('#comm');
    comm.removeAttribute('lang');
    if (tab === 'search') { renderSearch(); return; }
    if (!view) return;
    if (tab === 'verse') comm.innerHTML = verseCommHtml();
    else {
      const s = chapterSrc();
      comm.lang = s.lang;
      comm.innerHTML = tab === 'book' ? bookIntroHtml(s) : chapterCommHtml(s);
    }
  }

  function card(kind, lang, title, body, extra = '') {
    return `<section class="card card-${kind}${lang ? ' src-' + lang : ''}"${lang ? ` lang="${lang}"` : ''}>
      <header class="card-head"><span class="card-title">${title}</span>${lang ? `<span class="badge">${lang.toUpperCase()}</span>` : ''}${extra}</header>
      <div class="card-body">${body}</div></section>`;
  }

  function egwQuoteHtml(e, lang, open = false) {
    const label = e.verses ? versesLabel(e.verses) : SRC[lang].chap;
    const page = e.page ? ` <span class="egw-page">(<a href="${egwUrl(e.page)}" target="_blank" rel="noopener">${esc(e.page)}</a>)</span>` : '';
    const xref = e.xref ? ` <span class="egw-xref">(${linkify(esc(e.xref), 'en')})</span>` : '';
    return `<details class="egw-quote"${open ? ' open' : ''}><summary><span class="ev">${label}</span> <span class="egw-title">${esc(e.title || '…')}</span>${xref}${page}</summary>` +
      e.paras.map(p => `<p>${linkify(esc(p), lang)}</p>`).join('') + '</details>';
  }

  /* All commentaries on the selected verse, each in its original language. */
  function verseCommHtml() {
    const v = cur.verse;
    const bk = BY_CODE[view.book];
    if (!v) {
      return `<div class="hint"><p>${esc(t('pickVerse'))}</p>
        <button type="button" class="link-btn" data-act="tab-chapter">${esc(t('seeChapter'))} →</button></div>`;
    }
    const sources = [view.src.en, view.src.pt].filter(Boolean);
    let h = `<h2 class="vref">${esc(bookName(bk))} ${view.chapter}:${v}</h2>`;
    let cards = 0;
    for (const s of sources) {
      const n = s.noteFor(v);
      if (!n) continue;
      cards++;
      const link = `<a href="#" class="card-link" data-goto-note="${s.lang}:${n.v}">${esc(noteLabel(n))} · ${esc(t('inChapter'))}</a>`;
      h += card('comm', s.lang, SRC[s.lang].name, noteParas(s, n), link);
    }
    for (const s of sources) {
      const qs = s.egwFor(v);
      if (!qs.length) continue;
      cards++;
      h += card('egw', s.lang, SRC[s.lang].egw, qs.map(e => egwQuoteHtml(e, s.lang, true)).join(''));
    }
    const rows = [];
    for (const s of sources) {
      for (const e of (s.ch ? s.ch.egw : [])) {
        if (!overlaps(e.verses, v, v)) continue;
        rows.push(`<li lang="${s.lang}"><span class="ev">${versesLabel(e.verses)}</span><span>${fmtEgw(e.refs, s.lang)}</span><span class="badge">${s.lang.toUpperCase()}</span></li>`);
      }
    }
    if (rows.length) h += card('refs', '', esc(t('egwRefs')), `<ul class="egw-list">${rows.join('')}</ul>`);
    if (!cards) {
      h += `<div class="hint"><p>${esc(t('noVerseComm'))}</p>
        <button type="button" class="link-btn" data-act="tab-chapter">${esc(t('seeChapter'))} →</button></div>`;
    }
    return h;
  }

  function srcLine(s) {
    const cpb = s.lang === 'en'
      ? ` · <a href="https://www.cpb.com.br" target="_blank" rel="noopener" title="${esc(t('cpbTitle'))}">${esc(t('cpbLink'))}</a>` : '';
    return `<div class="src-line"><span class="badge">${s.lang.toUpperCase()}</span> ${esc(SRC[s.lang].name)} (${SRC[s.lang].edition})${cpb}</div>`;
  }

  function chapterCommHtml(s) {
    const { ch, lang, egwText } = s;
    const { book, chapter } = view;
    const S = SRC[lang];
    let h = srcLine(s);
    if (!ch) return h + `<p class="empty">${esc(t('noChapterComm'))}</p>`;
    if (ch.intro.length) {
      h += '<section class="ch-intro">' + ch.intro.map(p =>
        /^1\s+[A-ZÀ-Ý]/.test(p) ? `<p class="summary">${esc(p)}</p>` : para(p, null, lang)).join('') + '</section>';
    }
    const shown = new Set();
    for (const n of ch.notes) {
      const v2 = n.v2 || n.v;
      const eg = ch.egw.filter(e => overlaps(e.verses, n.v, v2));
      const egHtml = eg.length
        ? `<div class="egw-inline"><span class="tag">EGW</span>${eg.map(e => fmtEgw(e.refs, lang)).join('; ')}</div>` : '';
      const quotes = egwText.filter(e => e.verses && e.verses[0][0] >= n.v && e.verses[0][0] <= v2);
      quotes.forEach(q => shown.add(q));
      h += `<article class="note" id="n${n.v}" data-v="${n.v}">
        <h3><a href="#${book}.${chapter}.${n.v}">${noteLabel(n)}</a></h3>${noteParas(s, n)}${egHtml}${quotes.map(q => egwQuoteHtml(q, lang)).join('')}</article>`;
    }
    for (const a of ch.additional) {
      h += `<details class="addl"><summary>${esc(a.title || S.addl)}</summary>${a.paras.map(p => para(p, null, lang)).join('')}</details>`;
    }
    const rest = egwText.filter(e => !shown.has(e));
    if (rest.length) {
      h += `<h2>${esc(S.egw)}</h2>`;
      rest.forEach(e => { h += egwQuoteHtml(e, lang); });
    }
    if (ch.egw.length) {
      h += `<h2>${esc(t('egwRefs'))}</h2><ul class="egw-list">`;
      ch.egw.forEach(e => {
        const lbl = e.verses ? `<a href="#${book}.${chapter}.${e.verses[0][0]}">${versesLabel(e.verses)}</a>` : S.chap;
        h += `<li><span class="ev">${lbl}</span><span>${fmtEgw(e.refs, lang)}</span></li>`;
      });
      h += '</ul>';
    }
    if (!ch.notes.length && !ch.additional.length && !ch.egw.length && !egwText.length) {
      h += `<p class="empty">${esc(t('noNotes'))}</p>`;
    }
    return h;
  }

  function bookIntroHtml(s) {
    const d = s.comm;
    let h = srcLine(s);
    if (!d || !d.intro.length) return h + `<p class="empty">${esc(t('noIntro'))}</p>`;
    h += '<div class="book-intro">';
    d.intro.forEach((p, i) => {
      if (i === 0 && p.length < 90 && !/[.:]$/.test(p)) { h += `<p class="title">${esc(p)}</p>`; return; }
      p = p.replace(/^INTRODUCTION\s+/, '');
      const m = p.match(/^(\d+\. [A-ZÀ-Ý][\wÀ-ÿ ,]{2,40}(?:\.|\s—))\s/);
      h += m ? `<p><span class="head">${esc(m[1])}</span> ${linkify(esc(p.slice(m[0].length)), s.lang)}</p>` : para(p, null, s.lang);
    });
    return h + '</div>';
  }

  /* Highlight the current verse's note in the chapter tab and scroll to it. */
  function markChapterNote(scroll) {
    if (tab !== 'chapter' || !view || !cur.verse) return;
    const n = chapterSrc().noteFor(cur.verse);
    const el = n && $(`#n${n.v}`);
    if (el) {
      el.classList.add('sel');
      if (scroll) el.scrollIntoView({ block: 'start' });
    }
  }

  const isMobile = () => window.matchMedia('(max-width: 900px)').matches;
  const openSheet = () => { if (isMobile()) $('#comm-pane').classList.add('open'); };
  const closeSheet = () => $('#comm-pane').classList.remove('open');

  function selectVerse(v, { scrollText = true, scrollComm = true, sheet = false } = {}) {
    $$('.verse.sel').forEach(e => e.classList.remove('sel'));
    $$('.vtools').forEach(e => e.remove());
    cur.verse = v || null;
    if (!view) return;
    if (!v) { if (tab === 'verse') renderComm(); return; }
    const note = view.src.en.noteFor(v) || (view.src.pt && view.src.pt.noteFor(v));
    const [a, b] = note ? [note.v, note.v2 || note.v] : [v, v];
    for (let i = a; i <= b; i++) $(`#v${i}`)?.classList.add('sel');
    const el = $(`#v${v}`);
    if (el) {
      el.insertAdjacentHTML('beforeend',
        `<span class="vtools"><button type="button" data-act="compare" title="${esc(t('compareKey'))}">⇆ ${esc(t('compare'))}</button></span>`);
      if (scrollText) el.scrollIntoView({ block: 'center' });
    }
    if (tab !== 'search') {
      tab = 'verse';
      renderComm();
      if (scrollComm) $('#comm-pane').scrollTop = 0;
    }
    if (sheet && isMobile()) {
      openSheet();
      el?.scrollIntoView({ block: 'start' });   // keep the verse visible above the sheet
    }
  }

  /* ---------- version comparison ---------- */
  let cmpVerse = 1;
  async function openCompare(v) {
    const book = cur.book, chapter = cur.chapter;
    const bk = BY_CODE[book];
    const dlg = $('#cmp');
    let data;
    try {
      data = await Promise.all(VERSIONS.map(x => loadBible(x.id, book)));
    } catch (e) { toast(t('loadFail', e.message)); return; }
    const max = Math.max(...data.map(d => (d[chapter - 1] || []).length));
    v = Math.min(Math.max(1, v), max);
    cmpVerse = v;
    let h = `<header><button type="button" data-act="cmp-prev" title="${esc(t('prevVerse'))}">‹</button>
      <h2>${esc(bookName(bk))} ${chapter}:${v}</h2>
      <button type="button" data-act="cmp-next" title="${esc(t('nextVerse'))}">›</button>
      <button type="button" class="close" data-act="cmp-close" title="${esc(t('closeEsc'))}">✕</button></header><div class="cmp-body">`;
    VERSIONS.forEach((ver, i) => {
      const text = (data[i][chapter - 1] || [])[v - 1];
      h += `<div class="cmp-row${ver.id === prefs.version ? ' current' : ''}" lang="${ver.id === 'KJV' ? 'en' : 'pt'}">
        <div class="cmp-ver" title="${esc(ver.name)}">${ver.id}</div><div class="cmp-text">${text ? verseText(ver.id, text, v) : '—'}</div></div>`;
    });
    dlg.innerHTML = h + '</div>';
    if (!dlg.open) dlg.showModal();
  }

  /* ---------- search ---------- */
  // status is a function, like the result labels, so it follows the interface language
  const search = { q: '', scope: 'bible', range: 'all', results: [], current: -1, open: null,
    status: () => '', usesBible: false, running: 0, formKey: '' };
  const LIMIT = 400;

  function scopeOptions() {
    const o = [['bible', t('scBible', prefs.version)], ['comm', t('scComm')]];
    if (LOCAL.cpb.length) o.push(['cpb', t('scCpb')]);
    o.push(['egw', t('scEgw')]);
    return o;
  }

  function rangeButtons() {
    const name = bookName(BY_CODE[cur.book]);
    const ranges = [['all', t('rgAll')], ['ot', t('rgOT')], ['nt', t('rgNT')], ['book', name], ['chapter', `${name} ${cur.chapter}`]];
    return ranges.map(([k, l]) =>
      `<button type="button" data-range="${k}" aria-pressed="${k === search.range}">${esc(l)}</button>`).join('');
  }

  function renderSearch() {
    const key = `${prefs.ui}|${prefs.version}`;
    if ($('#search-form') && search.formKey === key) {    // keep what is typed, the focus and the scroll
      $('#search-range').innerHTML = rangeButtons();
      return;
    }
    search.formKey = key;
    $('#comm').innerHTML = `<form id="search-form" class="search-form" autocomplete="off">
      <input id="search-q" type="search" placeholder="${esc(t('searchPh'))}" value="${esc(search.q)}" aria-label="${esc(t('tabSearch'))}">
      <button type="submit" class="primary">${esc(t('searchBtn'))}</button>
      <div id="search-range" class="search-range" role="group" aria-label="${esc(t('searchBooks'))}">${rangeButtons()}</div>
      <select id="search-scope" aria-label="${esc(t('searchWhere'))}">${scopeOptions().map(([k, l]) =>
        `<option value="${k}"${k === search.scope ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></form>
      <div id="search-status" class="search-status" role="status"></div><div id="search-out"></div>`;
    renderResults();
  }

  function renderResults() {
    const out = $('#search-out');
    if (!out) return;
    $('#search-status').textContent = search.status();
    const o = search.open;
    let h = o ? `<button type="button" class="link-btn" data-act="open-place">${esc(t('openPlace', o.label()))} →</button>` : '';
    h += '<ol class="search-results">' + search.results.map((r, i) => {
      const note = r.para && !r.intro ? `<button type="button" class="sr-note" data-note="${i}">${esc(t('seeNote'))} →</button>` : '';
      return `<li${i === search.current ? ' class="current"' : ''}><a href="#${r.book}.${r.ch}${r.v ? '.' + r.v : ''}" data-i="${i}">
        <span class="sr-ref">${esc(r.label())}</span><span class="sr-text" lang="${r.lang}">${r.html}</span></a>${note}</li>`;
    }).join('') + '</ol>';
    out.innerHTML = h;
  }

  /* Patterns to run on fold(text): words match from their start, "quoted phrases" match
     whole words in order, whatever the punctuation between them. */
  function parseQuery(q) {
    const tokens = s => fold(s).match(/[a-z0-9]+/g) || [];
    const phrases = [...q.matchAll(/"([^"]+)"/g)].map(m => tokens(m[1])).filter(w => w.length)
      .map(w => new RegExp(`(?<![a-z0-9])${w.join('[^a-z0-9]+')}(?![a-z0-9])`, 'g'));
    const terms = tokens(q.replace(/"[^"]*"/g, ' ')).filter(w => w.length > 1)
      .map(w => new RegExp(`(?<![a-z0-9])${w}[a-z0-9]*`, 'g'));
    return [...phrases, ...terms];
  }

  // Text with the matches marked; long commentary paragraphs are cut around the first match.
  function snippet(text, needles, whole) {
    const marks = needles.flatMap(n => [...fold(text).matchAll(n)].map(m => [m.index, m.index + m[0].length]))
      .sort((a, b) => a[0] - b[0]);
    const first = marks.length ? marks[0][0] : 0;
    const start = whole ? 0 : Math.max(0, first - 70);
    const end = whole ? text.length : Math.min(text.length, first + 170);
    let out = '', pos = start;
    for (const [a, b] of marks) {
      if (a < pos || a >= end) continue;
      const stop = Math.min(b, end);
      out += esc(text.slice(pos, a)) + '<mark>' + esc(text.slice(a, stop)) + '</mark>';
      pos = stop;
    }
    out += esc(text.slice(pos, end));
    return (start > 0 ? '…' : '') + out + (end < text.length ? '…' : '');
  }

  /* The verses of a reference, as results. */
  async function runReference(ref, run) {
    const bk = BY_CODE[ref.code], ver = prefs.version;
    search.usesBible = true;
    if (ref.ch < 1 || ref.ch > bk.chapters) {
      search.status = () => t('badChapter', bookName(bk), bk.chapters);
      renderResults();
      return;
    }
    let data;
    try { data = await loadBible(ver, ref.code); } catch (e) {
      if (run === search.running) { search.status = () => t('loadFail', e.message); renderResults(); }
      return;
    }
    if (run !== search.running) return;
    const verses = data[ref.ch - 1] || [];
    const place = () => `${bookName(bk)} ${ref.ch}`;
    search.open = { book: ref.code, ch: ref.ch, label: place };
    if (ref.v !== null && (ref.v < 1 || ref.v > verses.length)) {
      search.status = () => t('badVerse', place(), verses.length);
    } else {
      const lastCh = Math.min(Math.max(ref.ch2 || ref.ch, ref.ch), bk.chapters);
      const from = ref.v || 1;
      const to = ref.v ? Math.min(Math.max(ref.v2 || from, from), verses.length) : Infinity;
      for (let ch = ref.ch; ch <= lastCh; ch++) {
        const vs = data[ch - 1] || [];
        for (let v = from; v <= Math.min(to, vs.length); v++) {
          search.results.push({ book: ref.code, ch, v, label: () => `${bookName(bk)} ${ch}:${v}`,
            lang: ver === 'KJV' ? 'en' : 'pt', html: verseText(ver, vs[v - 1], v) || '—' });
        }
      }
      const tail = ref.v ? ':' + from + (to > from ? '–' + to : '') : lastCh > ref.ch ? '–' + lastCh : '';
      search.status = () => `${place()}${tail} · ${ver}`;
    }
    renderResults();
  }

  async function runSearch() {
    const run = ++search.running;
    const { scope, range } = search;
    const ver = prefs.version;
    const here = { book: cur.book, ch: cur.chapter };
    Object.assign(search, { results: [], current: -1, open: null, usesBible: scope === 'bible', status: () => '' });
    const q = search.q.trim();
    if (!q) { renderResults(); return; }

    const ref = parseRef(q);
    if (ref && ref.ch !== null) { await runReference(ref, run); return; }
    if (ref) search.open = { book: ref.code, ch: 1, label: () => bookName(BY_CODE[ref.code]) };

    const needles = parseQuery(q);
    if (!needles.length) { search.status = () => t('tooShort'); renderResults(); return; }

    const where = () => ({ all: t('inAll'), ot: t('inOT'), nt: t('inNT') }[range]
      || t('inPlace', bookName(BY_CODE[here.book]) + (range === 'chapter' ? ' ' + here.ch : '')));
    let books = BOOKS;
    if (range === 'ot') books = BOOKS.slice(0, 39);
    else if (range === 'nt') books = BOOKS.slice(39);
    else if (range !== 'all') books = [BY_CODE[here.book]];
    if (scope === 'cpb') books = books.filter(b => hasCpb(b.code));
    if (scope === 'egw') books = books.filter(b => b.egw);
    if (!books.length) { search.status = () => t('notCovered', where()); renderResults(); return; }

    const inRange = ch => range !== 'chapter' || ch === here.ch;
    const lang = scope === 'cpb' || (scope === 'bible' && ver !== 'KJV') ? 'pt' : 'en';
    const match = text => { const f = fold(text); return needles.every(n => f.search(n) >= 0); };
    const results = [];
    let total = 0, failed = null;
    const add = (b, ch, v, label, text, extra) => {
      total++;
      if (results.length < LIMIT) {
        results.push({ book: b.code, ch, v, label, lang, html: snippet(text, needles, scope === 'bible'), ...extra });
      }
    };
    for (let i = 0; i < books.length; i++) {
      const b = books[i];
      search.status = () => t('searching', bookName(b), i + 1, books.length);
      if (i === 0) renderResults();
      else if ($('#search-status')) $('#search-status').textContent = search.status();
      let data;
      try {
        if (scope === 'bible') data = await loadBible(ver, b.code);
        else if (scope === 'comm') data = await loadComm(b.code);
        else if (scope === 'cpb') data = await loadCpb(b.code);
        else data = await loadEgw(b.code);
      } catch (e) { failed = e; continue; }
      if (run !== search.running) return;
      if (!data) continue;
      const nm = () => bookName(b);
      if (scope === 'bible') {
        data.forEach((vs, c) => inRange(c + 1) && vs.forEach((x, v) => {
          const text = (v === 0 ? fixFirstWord(x) : x).replace(/[[\]]/g, '');   // KJV marks added words with [ ]
          if (match(text)) add(b, c + 1, v + 1, () => `${nm()} ${c + 1}:${v + 1}`, text);
        }));
      } else if (scope === 'egw') {
        for (const [c, entries] of Object.entries(data.chapters)) {
          if (!inRange(+c)) continue;
          for (const e of entries) {
            const text = [e.title, ...e.paras].join(' ');
            if (match(text)) {
              add(b, +c, e.verses ? e.verses[0][0] : null,
                () => `EGW · ${nm()} ${c}${e.verses ? ':' + rangeLabel(e.verses) : ''}`, text,
                { para: e.paras.find(match) || e.paras[0] });
            }
          }
        }
      } else {
        if (range !== 'chapter') {
          data.intro.forEach(p => { if (match(p)) add(b, 1, null, () => `${nm()} · ${t('intro')}`, p, { para: p, intro: true }); });
        }
        for (const c of data.chapters) {
          if (!inRange(c.chapter)) continue;
          c.intro.forEach(p => { if (match(p)) add(b, c.chapter, null, () => `${nm()} ${c.chapter}`, p, { para: p }); });
          for (const n of c.notes) {
            const p = n.paras.find(match);
            if (p) add(b, c.chapter, n.v, () => `${nm()} ${c.chapter}:${n.v}${n.v2 ? '–' + n.v2 : ''}`, p, { para: p });
          }
          for (const a of c.additional) {
            const p = a.paras.find(match);
            if (p) add(b, c.chapter, null, () => `${nm()} ${c.chapter} · ${a.title || SRC[lang].addl}`, p, { para: p });
          }
          for (const e of c.egwText || []) {
            const p = e.paras.find(match);
            if (p) add(b, c.chapter, e.verses ? e.verses[0][0] : null, () => `EGW · ${nm()} ${c.chapter}`, p, { para: p });
          }
        }
      }
      if (i % 4 === 3) {
        await new Promise(r => setTimeout(r));
        if (run !== search.running) return;
      }
    }
    if (run !== search.running) return;
    search.results = results;
    search.status = () => total > results.length ? t('showing', results.length, total, where())
      : total ? t('results', total, where()) : t('noResults', where());
    renderResults();
    if (failed) toast(t('loadFail', failed.message));
  }

  // Shows the verse beside the list, which stays open.
  function openResult(i) {
    const r = search.results[i];
    search.current = i;
    $$('.search-results li').forEach((li, k) => li.classList.toggle('current', k === i));
    if (r.intro) { openNote(i); return; }
    closeSheet();
    go(r.book, r.ch, r.v, { keepTab: true });
  }

  // Opens the commentary paragraph a result came from.
  async function openNote(i) {
    const r = search.results[i];
    search.current = i;
    const to = r.intro ? 'book' : 'chapter';
    prefs.chapterSrc = r.lang;
    savePrefs();
    tab = to;
    await go(r.book, r.ch, r.v, { keepTab: true });
    setTab(to);
    const tail = r.para.slice(-60);      // the end of a paragraph is always shown as it is in the data
    const p = [...$$('#comm p')].find(e => e.textContent.endsWith(tail));
    if (!p) return;
    const box = p.closest('details');
    if (box) box.open = true;
    p.classList.add('found');
    p.scrollIntoView({ block: 'start' });
  }

  /* ---------- navigation ---------- */
  async function go(book, chapter, verse, { history: mode = 'push', scrollText = true, keepTab = false, sheet = false } = {}) {
    const bk = BY_CODE[book];
    if (!bk) return;
    chapter = Math.min(Math.max(1, chapter | 0), bk.chapters);
    if (verse) verse = Math.max(1, verse | 0);
    const hash = `#${book}.${chapter}${verse ? '.' + verse : ''}`;
    if (location.hash !== hash) {
      if (mode === 'push') history.pushState(null, '', hash);
      else if (mode === 'replace') history.replaceState(null, '', hash);
    }
    localStorage.setItem('bible.last', hash);
    const changed = book !== cur.book || chapter !== cur.chapter || !view;
    if (!keepTab) {
      if (tab === 'search') tab = verse ? 'verse' : 'chapter';
      if (changed && !verse && tab === 'verse') tab = 'chapter';
      if (book !== cur.book && tab === 'book') tab = verse ? 'verse' : 'chapter';
    }
    cur.book = book;
    cur.chapter = chapter;
    if (changed) {
      cur.verse = null;
      if (!(await renderChapter())) return;
      if (!verse) {
        $('#text-pane').scrollTop = 0;
        if (tab !== 'search') $('#comm-pane').scrollTop = 0;
      }
    } else if (tab !== 'search' && $('#search-form')) {
      renderComm();
    }
    if (verse || changed) selectVerse(verse, { scrollText, sheet });
  }

  function parseHash(h) {
    const m = (h || '').replace(/^#/, '').match(/^([1-3A-Z]{3})\.(\d+)(?:\.(\d+))?$/);
    return m && BY_CODE[m[1]] ? { book: m[1], chapter: +m[2], verse: m[3] ? +m[3] : null } : null;
  }

  function step(d) {
    const i = BY_CODE[cur.book].idx;
    let c = cur.chapter + d, b = i;
    if (c < 1) { if (b === 0) return; b--; c = BOOKS[b].chapters; }
    else if (c > BOOKS[b].chapters) { if (b === BOOKS.length - 1) return; b++; c = 1; }
    browse(BOOKS[b].code, c);
  }
  // Changing chapter from the header keeps an open search in place.
  const browse = (book, chapter) => go(book, chapter, null, { keepTab: tab === 'search' });

  /* "Jo 3:16", "Rm 8:28-30", "Sl 23", "1co13", "John 3:16" -> { code, ch, v, v2, ch2 }.
     A book name alone gives ch: null; anything else gives null. */
  function parseRef(text) {
    const m = text.trim().match(/^([1-3]?\s*[^\d\s"][^\d"]*?)\s*(\d+)?(?:(?:\s*[:.,]\s*|\s+)(\d+))?(?:\s*[-–]\s*(\d+))?\s*$/);
    const code = m && findBook(m[1], { prefix: !!m[2] });
    if (!code) return null;
    let [ch, v, v2] = [m[2], m[3], m[4]].map(x => x ? +x : null);
    if (BY_CODE[code].chapters === 1 && ch !== null && v === null) { v = ch; ch = 1; }
    let ch2 = null;
    if (v === null) { ch2 = v2; v2 = null; }         // "Jo 3-5": a range of chapters
    return { code, ch, v, v2, ch2 };
  }

  /* The top box: a reference goes there; anything else is searched. */
  function jump(text) {
    const q = text.trim();
    if (!q) return false;
    const ref = parseRef(q);
    if (ref) {
      go(ref.code, ref.ch ?? 1, ref.v, { sheet: !!ref.v });
      return true;
    }
    search.q = q;
    if ($('#search-q')) $('#search-q').value = q;
    tab = 'search';
    renderComm();
    openSheet();
    runSearch();
    return true;
  }

  /* ---------- controls ---------- */
  function buildBookOptions() {
    const groups = [[t('OT'), 0, 39], [t('NT'), 39, 66]];
    $('#book').innerHTML = groups.map(([label, a, b]) =>
      `<optgroup label="${esc(label)}">${BOOKS.slice(a, b).map(x => `<option value="${x.code}">${esc(bookName(x))}</option>`).join('')}</optgroup>`).join('');
    if (cur.book) $('#book').value = cur.book;
  }
  function buildVersionOptions() {
    const opt = v => `<option value="${v.id}" title="${esc(v.name)}">${v.id}</option>`;
    const groups = `<optgroup label="${esc(t('grpPT'))}">${META.versions.map(opt).join('')}</optgroup>
      <optgroup label="${esc(t('grpEN'))}">${opt(versionOf('KJV'))}</optgroup>`;
    $('#version').innerHTML = groups;
    $('#parallel').innerHTML = '<option value="">—</option>' + groups;
    $('#version').value = prefs.version;
    $('#parallel').value = prefs.parallel;
  }

  function setTab(k) {
    tab = k;
    renderComm();
    $('#comm-pane').scrollTop = 0;
    if (k === 'chapter') markChapterNote(true);
    if (k === 'search') $('#search-q')?.focus();
  }

  function toggleMenu(open) {
    const m = $('#settings-menu');
    open = open ?? m.hidden;
    m.hidden = !open;
    $('#settings').setAttribute('aria-expanded', String(open));
  }

  function buildControls() {
    const book = $('#book');
    book.addEventListener('change', () => browse(book.value, 1));
    $('#chapter').addEventListener('change', e => browse(cur.book, +e.target.value));
    $('#prev').addEventListener('click', () => step(-1));
    $('#next').addEventListener('click', () => step(1));
    $('#version').addEventListener('change', e => {
      prefs.version = e.target.value;
      if (prefs.parallel === prefs.version) prefs.parallel = '';
      savePrefs(); refresh();
      if (search.usesBible) runSearch();
    });
    $('#parallel').addEventListener('change', e => {
      prefs.parallel = e.target.value === prefs.version ? '' : e.target.value;
      savePrefs(); refresh();
    });
    $('#ui-lang').addEventListener('click', e => {
      const b = e.target.closest('button[data-ui]');
      if (!b || b.dataset.ui === prefs.ui) return;
      prefs.ui = b.dataset.ui;
      savePrefs();
      applyLang();
      refresh();
    });
    $('#settings').addEventListener('click', e => { e.stopPropagation(); toggleMenu(); });
    $('#settings-menu').addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', () => toggleMenu(false));
    $('#font-down').addEventListener('click', () => setFont(prefs.font - 1));
    $('#font-up').addEventListener('click', () => setFont(prefs.font + 1));
    $('#theme-seg').addEventListener('click', e => {
      const b = e.target.closest('button[data-theme-set]');
      if (!b) return;
      prefs.theme = b.dataset.themeSet; savePrefs(); applyPrefs();
    });
    $('#jump').addEventListener('submit', e => {
      e.preventDefault();
      if (jump($('#jump-input').value)) { $('#jump-input').value = ''; $('#jump-input').blur(); }
    });
    $$('.tabs .tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
    $('#src-seg').addEventListener('click', e => {
      const b = e.target.closest('button[data-src]');
      if (!b || b.dataset.src === chapterSrc().lang) return;
      prefs.chapterSrc = b.dataset.src;
      savePrefs();
      renderComm();
      markChapterNote(true);
    });
    $('#sheet-close').addEventListener('click', closeSheet);
    $('#sheet-open').addEventListener('click', openSheet);

    const comm = $('#comm');
    comm.addEventListener('submit', e => {
      if (e.target.id !== 'search-form') return;
      e.preventDefault();
      runSearch();
    });
    comm.addEventListener('input', e => { if (e.target.id === 'search-q') search.q = e.target.value; });
    comm.addEventListener('change', e => {
      if (e.target.id !== 'search-scope') return;
      search.scope = e.target.value;
      runSearch();
    });
    comm.addEventListener('click', e => {
      const range = e.target.closest('[data-range]');
      if (range) {
        search.range = range.dataset.range;
        $$('[data-range]').forEach(x => x.setAttribute('aria-pressed', String(x === range)));
        runSearch();
        return;
      }
      if (e.target.closest('[data-act="open-place"]')) { go(search.open.book, search.open.ch, null); closeSheet(); return; }
      const note = e.target.closest('[data-note]');
      if (note) { openNote(+note.dataset.note); return; }
      const goto = e.target.closest('[data-goto-note]');
      if (goto) {
        e.preventDefault();
        const [lang] = goto.dataset.gotoNote.split(':');
        prefs.chapterSrc = lang;
        savePrefs();
        setTab('chapter');
        return;
      }
      if (e.target.closest('[data-act="tab-chapter"]')) { setTab('chapter'); return; }
      const a = e.target.closest('.search-results a');
      if (!a || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      openResult(+a.dataset.i);
    });

    $('#text').addEventListener('click', e => {
      if (e.target.closest('[data-act="compare"]')) { openCompare(cur.verse); return; }
      const p = e.target.closest('.verse');
      if (p && !window.getSelection().toString()) {
        go(cur.book, cur.chapter, +p.dataset.v, { history: 'replace', scrollText: false, sheet: true });
      }
    });
    $('#cmp').addEventListener('click', e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'cmp-close' || e.target === $('#cmp')) $('#cmp').close();
      else if (act === 'cmp-prev') openCompare(cmpVerse - 1);
      else if (act === 'cmp-next') openCompare(cmpVerse + 1);
    });
    $('#cmp').addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') openCompare(cmpVerse - 1);
      if (e.key === 'ArrowRight') openCompare(cmpVerse + 1);
    });
    comm.addEventListener('mouseover', e => { const a = e.target.closest('a.ref'); if (a) showPop(a); });
    comm.addEventListener('mouseout', e => { if (e.target.closest('a.ref')) hidePop(); });
    $('#comm-pane').addEventListener('scroll', hidePop, { passive: true });
    window.addEventListener('hashchange', () => {
      hidePop();
      const r = parseHash(location.hash);
      if (r) go(r.book, r.chapter, r.verse, { history: 'none', keepTab: tab === 'search' });
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { toggleMenu(false); closeSheet(); hidePop(); }
      if (e.target.closest('input, select, textarea, dialog') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === '/') { e.preventDefault(); $('#jump-input').focus(); }
      else if ((e.key === 'c' || e.key === 'C') && cur.verse) openCompare(cur.verse);
    });
  }

  function syncControls() {
    const bk = BY_CODE[cur.book];
    $('#book').value = cur.book;
    const sel = $('#chapter');
    if (sel.dataset.book !== cur.book) {
      sel.innerHTML = Array.from({ length: bk.chapters }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
      sel.dataset.book = cur.book;
    }
    sel.value = cur.chapter;
    $('#version').value = prefs.version;
    $('#parallel').value = prefs.parallel;
  }

  async function refresh() {
    const top = $('#text-pane').scrollTop;
    const ctop = $('#comm-pane').scrollTop;
    if (await renderChapter()) {
      $('#text-pane').scrollTop = top;
      const keep = tab;
      selectVerse(cur.verse, { scrollText: false, scrollComm: false });
      if (tab !== keep) { tab = keep; renderComm(); }
      markChapterNote(false);
      $('#comm-pane').scrollTop = ctop;
    }
  }

  function setFont(px) {
    prefs.font = Math.min(28, Math.max(14, px));
    savePrefs();
    applyPrefs();
  }
  function applyPrefs() {
    document.documentElement.style.setProperty('--size', prefs.font + 'px');
    document.documentElement.dataset.theme = prefs.theme;
    $$('#theme-seg button').forEach(b => b.classList.toggle('on', b.dataset.themeSet === prefs.theme));
  }

  /* ---------- popover with the Bible text of a reference ---------- */
  let popFor = null;
  async function showPop(a) {
    popFor = a;
    const [book, ch, v, v2] = a.dataset.ref.split('.');
    const bk = BY_CODE[book];
    let data;
    try { data = await loadBible(prefs.version, book); } catch { return; }
    if (popFor !== a) return;
    const verses = data[+ch - 1] || [];
    const from = v ? +v : 1;
    const to = Math.min(v2 ? +v2 : (v ? from : 3), from + 5, verses.length);
    let h = `<b>${esc(bookName(bk))} ${ch}${v ? ':' + from + (to > from ? '–' + to : '') : ''} · ${prefs.version}</b>`;
    for (let i = from; i <= to; i++) h += `<p class="pv"><sup>${i}</sup>${verseText(prefs.version, verses[i - 1], i)}</p>`;
    if (!v) h += '<p class="pv">…</p>';
    const pop = $('#pop');
    pop.innerHTML = h;
    pop.hidden = false;
    const r = a.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left), window.innerWidth - pr.width - 8);
    const below = r.bottom + 8 + pr.height < window.innerHeight;
    pop.style.left = left + 'px';
    pop.style.top = (below ? r.bottom + 8 : r.top - pr.height - 8) + 'px';
  }
  function hidePop() { popFor = null; $('#pop').hidden = true; }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function start() {
    META = window.BIBLE_META;
    if (!META) {
      document.body.innerHTML = `<p style="padding:2em">${t('noData')}</p>`;
      return;
    }
    if (window.LOCAL_META) LOCAL = Object.assign(LOCAL, window.LOCAL_META);
    BOOKS = META.books;
    BY_CODE = Object.fromEntries(BOOKS.map((b, idx) => [b.code, Object.assign(b, { idx })]));
    VERSIONS = [...META.versions, { id: 'KJV', name: 'King James Version' }];
    if (!versionOf(prefs.version)) prefs.version = 'ACF';
    if (prefs.parallel && !versionOf(prefs.parallel)) prefs.parallel = '';
    if (!I18N[prefs.ui]) prefs.ui = 'pt';
    savePrefs();
    buildNames();
    applyPrefs();
    applyLang();
    buildControls();
    const r = parseHash(location.hash) || parseHash(localStorage.getItem('bible.last')) || { book: 'GEN', chapter: 1, verse: null };
    tab = r.verse ? 'verse' : 'chapter';
    go(r.book, r.chapter, r.verse, { history: 'replace' });
  }

  return { start };
})();
