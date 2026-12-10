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
        w.forEach(f => f.rej(new Error('Não foi possível carregar ' + src)));
      };
      document.head.appendChild(s);
    });
  },
};

const App = (() => {
  let META, BOOKS, BY_CODE;
  let LOCAL = { cpb: [] };          // site/data/local.js (local copy only)
  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => s.toLowerCase().replace(/[.\s]/g, '');
  // lower case, accents removed, same length (for search and highlighting)
  const fold = s => s.toLowerCase().replace(/[^\u0000-\u007f]/g, c => c.normalize('NFD')[0]);

  const prefs = Object.assign(
    { version: 'ACF', parallel: '', font: 19, theme: 'light', commLang: 'pt' },
    JSON.parse(localStorage.getItem('bible.prefs') || '{}'));
  const savePrefs = () => localStorage.setItem('bible.prefs', JSON.stringify(prefs));

  const cur = { book: null, chapter: 0, verse: null };
  let view = null;          // data for the chapter on screen
  let tab = 'chapter';      // chapter | book | search
  let renderToken = 0;

  const T = {
    en: { egwRefs: 'Ellen G. White Comments', egwText: 'Ellen G. White Comments (full text)',
      addl: 'Additional Note', src: 'SDA Bible Commentary (1978)', chapter: 'ch.' },
    pt: { egwRefs: 'Comentários de Ellen G. White', egwText: 'Comentários de Ellen G. White (texto completo)',
      addl: 'Nota adicional', src: 'Comentário Bíblico Adventista (CPB)', chapter: 'cap.' },
  };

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
    if (PT_EXACT[k]) return PT_EXACT[k];
    const l = strip(k);
    if (PT_LOOSE[l]) return PT_LOOSE[l];
    if (EN[l]) return EN[l];
    if (!prefix) return null;
    for (const b of BOOKS) if (strip(norm(b.pt)).startsWith(l)) return b.code;
    for (const b of BOOKS) if (norm(b.en).startsWith(l)) return b.code;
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
        `<a class="egw-link" href="${egwUrl(code + ' ' + pg.split(/[-–]/)[0])}" target="_blank" rel="noopener" title="Abrir em EGW Writings">${pg}</a>`);
      return `${name}${comma} ${links}`;
    }).join('; ');
  }
  const rangeLabel = rs => rs.map(([a, b]) => a === b ? a : `${a}–${b}`).join(', ');
  const overlaps = (rs, a, b) => rs && rs.some(([x, y]) => x <= b && y >= a);

  /* ---------- scripture links inside the commentary ---------- */
  const REF_EN = /(\b(?:[Cc]hs?\.|[Cc]hapters?|[Vv]s?\.|[Vv]erses?|(?:[1-3] ?)?(?:Song of Solomon|[A-Z][a-z]{1,13})\.?) )?(\d{1,3})(?::(\d{1,3}))?(?:\s?[-–]\s?(\d{1,3}))?/g;
  const REF_PT = /((?<![\wÀ-ÿ])(?:caps?\.|cap[íi]tulos?|vv?\.|vs\.|vers[íi]culos?|(?:[1-3] ?)?[A-ZÀ-Ý][a-zà-ÿ]{0,12}\.?) )?(?<![\d:])(\d{1,3})(?::(\d{1,3}))?(?:\s?[-–]\s?(\d{1,3}))?/g;

  function linkify(html, lang = view ? view.lang : 'en') {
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
  function para(p, lemma) {
    if (lemma) {
      return `<p><span class="lemma">${linkify(esc(lemma))}</span>${linkify(esc(p.slice(lemma.length)))}</p>`;
    }
    return `<p>${linkify(esc(p))}</p>`;
  }

  /* ---------- data ---------- */
  const fileOf = code => BY_CODE[code].file;
  const loadPT = (ver, code) => BD.load(`pt/${ver}/${code}`, `data/pt/${ver}/${fileOf(code)}.js`);
  const loadKJV = code => BD.load(`kjv/${code}`, `data/kjv/${fileOf(code)}.js`);
  const loadComm = code => BD.load(`sdabc/${code}`, `data/sdabc/${fileOf(code)}.js`);
  const loadCpb = code => BD.load(`cpb/${code}`, `data/cpb/${fileOf(code)}.js`);
  const loadEgw = code => BY_CODE[code].egw ? BD.load(`egw/${code}`, `data/egw/${fileOf(code)}.js`) : Promise.resolve(null);
  const hasCpb = code => LOCAL.cpb.includes(code);
  const commLang = code => (prefs.commLang === 'pt' && hasCpb(code)) ? 'pt' : 'en';

  function fixFirstWord(t) {
    // Some editions print the first word of a chapter in capitals ("NO princípio").
    return t.replace(/^([A-ZÀ-Ý]{2,})(?=[\s,;:.])/, w =>
      /^(SENHOR|DEUS|JEOVÁ|JAVÉ)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase());
  }

  /* ---------- rendering ---------- */
  async function renderChapter() {
    const token = ++renderToken;
    const { book, chapter } = cur;
    const bk = BY_CODE[book];
    const lang = commLang(book);
    syncControls();
    let pt, kjv, comm, par, egw, ara;
    try {
      [pt, kjv, comm, par, egw, ara] = await Promise.all([
        loadPT(prefs.version, book), loadKJV(book), lang === 'pt' ? loadCpb(book) : loadComm(book),
        prefs.parallel && prefs.parallel !== 'KJV' ? loadPT(prefs.parallel, book) : null,
        loadEgw(book), lang === 'pt' ? loadPT('ARA', book) : null,
      ]);
    } catch (e) {
      toast(e.message);
      return false;
    }
    if (token !== renderToken) return false;

    const ch = comm.chapters.find(c => c.chapter === chapter) || null;
    const notes = ch ? ch.notes : [];
    const kv = kjv[chapter - 1] || [];
    // English quotations from the EGW Estate; the Portuguese edition prints its own.
    const egwText = lang === 'pt' && ch && ch.egwText ? ch.egwText
      : (egw && egw.chapters[String(chapter)]) || [];
    view = {
      book, chapter, comm, ch, kv, lang, egwText,
      lemmaVerses: lang === 'pt' ? (ara[chapter - 1] || []) : kv,
      noteFor: v => notes.find(n => v >= n.v && v <= (n.v2 || n.v)),
    };
    document.title = `${bk.pt} ${chapter} · Estudo Bíblico`;

    // Bible text
    const verses = pt[chapter - 1] || [];
    const pv = prefs.parallel === 'KJV' ? kv : (par ? par[chapter - 1] || [] : null);
    const ver = META.versions.find(v => v.id === prefs.version);
    const parName = prefs.parallel === 'KJV' ? 'King James Version'
      : prefs.parallel ? META.versions.find(v => v.id === prefs.parallel).name : '';
    let h = `<h1>${esc(bk.pt)} ${chapter}</h1>
      <div class="ver-name">${esc(ver.name)}${parName ? ` · paralelo: ${esc(parName)}` : ''}</div>`;
    const n = Math.max(verses.length, kv.length);
    for (let v = 1; v <= n; v++) {
      let t = verses[v - 1] || '';
      if (v === 1) t = fixFirstWord(t);
      const cls = view.noteFor(v) ? ' has-note' : '';
      let pt2 = '';
      if (pv && pv[v - 1]) {
        pt2 = esc(v === 1 ? fixFirstWord(pv[0]) : pv[v - 1]);
        // KJV marks words added by the translators with [brackets]; print them in italics.
        if (prefs.parallel === 'KJV') pt2 = pt2.replace(/\[([^\]]+)\]/g, '<i>$1</i>');
        pt2 = `<span class="par">${pt2}</span>`;
      }
      h += `<p class="verse${cls}" id="v${v}" data-v="${v}"><span class="vn">${v}</span>${esc(t) || '<span class="empty">—</span>'}${pt2}</p>`;
    }
    $('#text').innerHTML = h;
    renderComm();
    return true;
  }

  function renderComm() {
    const lang = view ? view.lang : 'en';
    $('#tab-chapter').classList.toggle('active', tab === 'chapter');
    $('#tab-book').classList.toggle('active', tab === 'book');
    $('#tab-search').classList.toggle('active', tab === 'search');
    $('#tab-chapter').textContent = `${BY_CODE[cur.book].pt} ${cur.chapter}`;
    const both = hasCpb(cur.book);
    $('#comm-lang').hidden = !both || tab === 'search';
    $$('#comm-lang button').forEach(b => b.classList.toggle('on', b.dataset.lang === lang));
    $('#comm-src').innerHTML = tab === 'search' ? '' : esc(T[lang].src) + (lang === 'en'
      ? ' · <a href="https://www.cpb.com.br" target="_blank" rel="noopener" title="Edição oficial em português: Comentário Bíblico Adventista do Sétimo Dia (Casa Publicadora Brasileira)">em português: CPB</a>' : '');
    $('#comm').lang = tab === 'search' ? 'pt' : lang;
    if (tab === 'search') renderSearch();
    else $('#comm').innerHTML = tab === 'book' ? bookIntroHtml() : chapterCommHtml();
  }

  function egwQuoteHtml(e, open = false) {
    const t = T[view.lang];
    const label = e.verses ? `${e.verses.length > 1 || e.verses[0][0] !== e.verses[0][1] ? 'vv.' : 'v.'} ${rangeLabel(e.verses)}` : t.chapter;
    const page = e.page ? ` <span class="egw-page">(<a href="${egwUrl(e.page)}" target="_blank" rel="noopener">${esc(e.page)}</a>)</span>` : '';
    const xref = e.xref ? ` <span class="egw-xref">(${linkify(esc(e.xref), 'en')})</span>` : '';
    return `<details class="egw-quote"${open ? ' open' : ''}><summary><span class="tag">EGW</span><span class="ev">${label}</span> ${esc(e.title || '…')}${xref}${page}</summary>` +
      e.paras.map(p => `<p>${linkify(esc(p))}</p>`).join('') + '</details>';
  }

  function chapterCommHtml() {
    const { ch, book, chapter, lang, egwText, lemmaVerses } = view;
    const t = T[lang];
    if (!ch) return '<p class="empty">Sem comentário para este capítulo.</p>';
    let h = '';
    if (ch.intro.length) {
      h += '<section class="ch-intro">' + ch.intro.map(p =>
        /^1\s+[A-ZÀ-Ý]/.test(p) ? `<p class="summary">${esc(p)}</p>` : para(p)).join('') + '</section>';
    }
    const shown = new Set();
    for (const n of ch.notes) {
      const v2 = n.v2 || n.v;
      const label = v2 > n.v ? `vv. ${n.v}–${v2}` : `v. ${n.v}`;
      const verseWords = new Set();
      for (let i = n.v; i <= v2; i++) words(lemmaVerses[i - 1] || '').forEach(w => verseWords.add(w));
      const ps = n.paras.map((p, i) => para(p, splitLemma(p, i === 0, verseWords))).join('');
      const eg = ch.egw.filter(e => overlaps(e.verses, n.v, v2));
      const egHtml = eg.length
        ? `<div class="egw-inline"><span class="tag">EGW</span>${eg.map(e => fmtEgw(e.refs, lang)).join('; ')}</div>` : '';
      const quotes = egwText.filter(e => e.verses && e.verses[0][0] >= n.v && e.verses[0][0] <= v2);
      quotes.forEach(q => shown.add(q));
      h += `<article class="note" id="n${n.v}" data-v="${n.v}">
        <h3><a href="#${book}.${chapter}.${n.v}">${label}</a></h3>${ps}${egHtml}${quotes.map(q => egwQuoteHtml(q)).join('')}</article>`;
    }
    for (const a of ch.additional) {
      h += `<details class="addl"><summary>${esc(a.title || t.addl)}</summary>${a.paras.map(p => para(p)).join('')}</details>`;
    }
    const rest = egwText.filter(e => !shown.has(e));
    if (rest.length) {
      h += `<h2>${t.egwText}</h2><div class="egw-rest">`;
      rest.forEach(e => { h += `<div id="q${egwText.indexOf(e)}" class="egw-q">${egwQuoteHtml(e)}</div>`; });
      h += '</div>';
    }
    if (ch.egw.length) {
      h += `<h2>${t.egwRefs}</h2><ul class="egw-list">`;
      ch.egw.forEach((e, i) => {
        const lbl = e.verses ? `<a href="#${book}.${chapter}.${e.verses[0][0]}">${e.verses.length > 1 ? 'vv.' : 'v.'} ${rangeLabel(e.verses)}</a>` : t.chapter;
        h += `<li id="e${i}"><span class="ev">${lbl}</span><span>${fmtEgw(e.refs, lang)}</span></li>`;
      });
      h += '</ul>';
    }
    if (!ch.notes.length && !ch.additional.length && !ch.egw.length && !egwText.length) {
      h += '<p class="empty">Sem notas para este capítulo.</p>';
    }
    return h;
  }

  function bookIntroHtml() {
    const d = view.comm;
    if (!d.intro.length) return '<p class="empty">Sem introdução para este livro.</p>';
    let h = '<div class="book-intro">';
    d.intro.forEach((p, i) => {
      if (i === 0 && p.length < 90 && !/[.:]$/.test(p)) { h += `<p class="title">${esc(p)}</p>`; return; }
      p = p.replace(/^INTRODUCTION\s+/, '');
      const m = p.match(/^(\d+\. [A-ZÀ-Ý][\wÀ-ÿ ,]{2,40}(?:\.|\s—))\s/);
      h += m ? `<p><span class="head">${esc(m[1])}</span> ${linkify(esc(p.slice(m[0].length)))}</p>` : para(p);
    });
    return h + '</div>';
  }

  function selectVerse(v, { scrollText = true, scrollComm = true } = {}) {
    $$('.sel').forEach(e => e.classList.remove('sel'));
    $$('.vtools').forEach(e => e.remove());
    cur.verse = v || null;
    if (!v || !view) return;
    const note = view.noteFor(v);
    const [a, b] = note ? [note.v, note.v2 || note.v] : [v, v];
    for (let i = a; i <= b; i++) $(`#v${i}`)?.classList.add('sel');
    const el = $(`#v${v}`);
    if (el) {
      el.insertAdjacentHTML('beforeend',
        '<span class="vtools"><button type="button" data-act="compare" title="Comparar versões (C)">⇆ Comparar versões</button></span>');
      if (scrollText) el.scrollIntoView({ block: 'center' });
    }
    if (tab !== 'chapter') { tab = 'chapter'; renderComm(); }
    let target = null;
    if (note) {
      target = $(`#n${note.v}`);
      target?.classList.add('sel');
    } else if (view.ch) {
      view.egwText.forEach((e, i) => {
        if (e.verses && overlaps(e.verses, v, v)) {
          const q = $(`#q${i}`);
          if (q) { q.classList.add('sel'); target = target || q; }
        }
      });
      view.ch.egw.forEach((e, i) => {
        if (overlaps(e.verses, v, v)) {
          const li = $(`#e${i}`);
          li?.classList.add('sel');
          target = target || li;
        }
      });
      if (!target) toast(`Sem nota para o v. ${v}`);
    }
    if (scrollComm && target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* ---------- version comparison ---------- */
  async function openCompare(v) {
    const book = cur.book, chapter = cur.chapter;
    const bk = BY_CODE[book];
    const dlg = $('#cmp');
    const ids = META.versions.map(x => x.id);
    let data;
    try {
      data = await Promise.all([...ids.map(id => loadPT(id, book)), loadKJV(book)]);
    } catch (e) { toast(e.message); return; }
    const max = Math.max(...data.map(d => (d[chapter - 1] || []).length));
    v = Math.min(Math.max(1, v), max);
    cmpVerse = v;
    let h = `<header><button type="button" data-act="cmp-prev" title="Versículo anterior">‹</button>
      <h2>${esc(bk.pt)} ${chapter}:${v}</h2>
      <button type="button" data-act="cmp-next" title="Próximo versículo">›</button>
      <button type="button" class="close" data-act="cmp-close" title="Fechar (Esc)">✕</button></header><div class="cmp-body">`;
    [...META.versions, { id: 'KJV', name: 'King James Version' }].forEach((ver, i) => {
      let t = (data[i][chapter - 1] || [])[v - 1] || '—';
      if (v === 1) t = fixFirstWord(t);
      let html = esc(t);
      if (ver.id === 'KJV') html = html.replace(/\[([^\]]+)\]/g, '<i>$1</i>');
      h += `<div class="cmp-row${ver.id === prefs.version ? ' current' : ''}"><div class="cmp-ver" title="${esc(ver.name)}">${ver.id}</div><div class="cmp-text">${html}</div></div>`;
    });
    dlg.innerHTML = h + '</div>';
    if (!dlg.open) dlg.showModal();
  }
  let cmpVerse = 1;

  /* ---------- search ---------- */
  const search = { q: '', scope: 'bible', range: 'all', results: [], running: 0, progress: '', total: 0 };
  const LIMIT = 400;

  function scopeOptions() {
    const o = [['bible', `Bíblia (${prefs.version})`], ['comm', 'Comentário (inglês)']];
    if (LOCAL.cpb.length) o.push(['cpb', 'Comentário (português, Gn–Dt)']);
    o.push(['egw', 'Ellen G. White (texto completo)']);
    return o;
  }

  function renderSearch() {
    const sel = (opts, val) => opts.map(([k, l]) => `<option value="${k}"${k === val ? ' selected' : ''}>${esc(l)}</option>`).join('');
    const ranges = [['all', 'Toda a Bíblia'], ['ot', 'Antigo Testamento'], ['nt', 'Novo Testamento'], ['book', BY_CODE[cur.book].pt]];
    let h = `<form id="search-form" class="search-form" autocomplete="off">
      <input id="search-q" type="search" placeholder="Palavras ou &quot;frase exata&quot;" value="${esc(search.q)}" aria-label="Buscar">
      <button type="submit">Buscar</button>
      <div class="search-opts">
        <select id="search-scope" aria-label="Onde buscar">${sel(scopeOptions(), search.scope)}</select>
        <select id="search-range" aria-label="Livros">${sel(ranges, search.range)}</select>
      </div></form>
      <div id="search-status" class="search-status">${esc(search.progress)}</div><ol class="search-results">`;
    h += search.results.map((r, i) => `<li><a href="#${r.book}.${r.ch}${r.v ? '.' + r.v : ''}" data-i="${i}">
      <span class="sr-ref">${esc(r.label)}</span><span class="sr-text">${r.snippet}</span></a></li>`).join('');
    $('#comm').innerHTML = h + '</ol>';
  }

  function parseQuery(q) {
    const phrases = [...q.matchAll(/"([^"]+)"/g)].map(m => fold(m[1].trim())).filter(Boolean);
    const rest = q.replace(/"[^"]*"/g, ' ');
    const terms = fold(rest).split(/[^a-z0-9]+/).filter(w => w.length > 1);
    return [...phrases, ...terms];
  }

  function snippet(text, needles) {
    const f = fold(text);
    let first = Infinity;
    for (const n of needles) { const i = f.indexOf(n); if (i >= 0 && i < first) first = i; }
    const start = Math.max(0, first - 70);
    const end = Math.min(text.length, first + 170);
    const piece = text.slice(start, end), fp = f.slice(start, end);
    const marks = [];
    for (const n of needles) {
      let i = fp.indexOf(n);
      while (i >= 0) { marks.push([i, i + n.length]); i = fp.indexOf(n, i + n.length); }
    }
    marks.sort((a, b) => a[0] - b[0]);
    let out = '', pos = 0;
    for (const [a, b] of marks) {
      if (a < pos) continue;
      out += esc(piece.slice(pos, a)) + '<mark>' + esc(piece.slice(a, b)) + '</mark>';
      pos = b;
    }
    out += esc(piece.slice(pos));
    return (start > 0 ? '…' : '') + out + (end < text.length ? '…' : '');
  }

  async function runSearch() {
    const needles = parseQuery(search.q);
    const run = ++search.running;
    search.results = [];
    if (!needles.length) { search.progress = ''; renderSearch(); return; }
    let books = BOOKS;
    if (search.range === 'ot') books = BOOKS.slice(0, 39);
    else if (search.range === 'nt') books = BOOKS.slice(39);
    else if (search.range === 'book') books = [BY_CODE[cur.book]];
    if (search.scope === 'cpb') books = books.filter(b => hasCpb(b.code));
    if (search.scope === 'egw') books = books.filter(b => b.egw);
    const hits = needles;
    const match = text => { const f = fold(text); return hits.every(n => f.includes(n)); };
    const results = [];
    const add = (b, ch, v, label, text) => {
      if (results.length < LIMIT) results.push({ book: b.code, ch, v, label, snippet: snippet(text, hits) });
    };
    for (let i = 0; i < books.length && results.length < LIMIT; i++) {
      const b = books[i];
      search.progress = `Buscando… ${b.pt} (${i + 1}/${books.length})`;
      $('#search-status') && ($('#search-status').textContent = search.progress);
      let data;
      try {
        if (search.scope === 'bible') data = await loadPT(prefs.version, b.code);
        else if (search.scope === 'comm') data = await loadComm(b.code);
        else if (search.scope === 'cpb') data = await loadCpb(b.code);
        else data = await loadEgw(b.code);
      } catch (e) { continue; }
      if (run !== search.running) return;
      if (search.scope === 'bible') {
        data.forEach((vs, c) => vs.forEach((t, v) => { if (match(t)) add(b, c + 1, v + 1, `${b.pt} ${c + 1}:${v + 1}`, t); }));
      } else if (search.scope === 'egw') {
        for (const [c, entries] of Object.entries(data.chapters)) {
          for (const e of entries) {
            const text = [e.title, ...e.paras].join(' ');
            if (match(text)) {
              const v = e.verses ? e.verses[0][0] : null;
              add(b, +c, v, `EGW · ${b.pt} ${c}${v ? ':' + rangeLabel(e.verses) : ''}`, text);
            }
          }
        }
      } else {
        data.intro.forEach(p => { if (match(p)) add(b, 1, null, `${b.pt} · introdução`, p); });
        for (const c of data.chapters) {
          c.intro.forEach(p => { if (match(p)) add(b, c.chapter, null, `${b.pt} ${c.chapter}`, p); });
          for (const n of c.notes) {
            const p = n.paras.find(match);
            if (p) add(b, c.chapter, n.v, `${b.pt} ${c.chapter}:${n.v}${n.v2 ? '–' + n.v2 : ''}`, p);
          }
          for (const a of c.additional) {
            const p = a.paras.find(match);
            if (p) add(b, c.chapter, null, `${b.pt} ${c.chapter} · ${a.title}`, p);
          }
          for (const e of c.egwText || []) {
            const p = e.paras.find(match);
            if (p) add(b, c.chapter, e.verses ? e.verses[0][0] : null, `EGW · ${b.pt} ${c.chapter}`, p);
          }
        }
      }
      if (i % 4 === 3) await new Promise(r => setTimeout(r));
    }
    search.results = results;
    search.progress = results.length >= LIMIT ? `Mais de ${LIMIT} resultados; mostrando os primeiros ${LIMIT}. Refine a busca.`
      : results.length ? `${results.length} resultado${results.length > 1 ? 's' : ''}` : 'Nenhum resultado.';
    if (tab === 'search') renderSearch();
  }

  /* ---------- navigation ---------- */
  async function go(book, chapter, verse, { history: mode = 'push', scrollText = true, keepTab = false } = {}) {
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
    if (book !== cur.book && tab === 'book') tab = 'chapter';
    if (!keepTab && tab === 'search') tab = 'chapter';
    cur.book = book;
    cur.chapter = chapter;
    if (changed) {
      if (!(await renderChapter())) return;
      if (!verse) { $('#text-pane').scrollTop = 0; $('#comm-pane').scrollTop = 0; }
    } else if (tab === 'chapter' && $('#search-form')) {
      renderComm();
    }
    selectVerse(verse, { scrollText });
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
    go(BOOKS[b].code, c, null);
  }

  /* A reference ("Jo 3:16", "Gênesis", "1co13") goes there; anything else is searched. */
  function jump(text) {
    const q = text.trim();
    if (!q) return false;
    const m = q.match(/^([1-3]?\s*[^\d\s"][^\d"]*?)\s*(\d+)?(?:\s*[:.,]\s*|\s+)?(\d+)?\s*$/);
    const code = m && findBook(m[1], { prefix: !!m[2] });
    if (code) {
      let ch = m[2] ? +m[2] : 1, v = m[3] ? +m[3] : null;
      if (BY_CODE[code].chapters === 1 && m[2] && !m[3]) { v = ch; ch = 1; }
      go(code, ch, v);
      return true;
    }
    search.q = q;
    tab = 'search';
    renderComm();
    runSearch();
    return true;
  }

  /* ---------- controls ---------- */
  function buildControls() {
    const book = $('#book');
    const groups = [['Antigo Testamento', 0, 39], ['Novo Testamento', 39, 66]];
    book.innerHTML = groups.map(([label, a, b]) =>
      `<optgroup label="${label}">${BOOKS.slice(a, b).map(x => `<option value="${x.code}">${esc(x.pt)}</option>`).join('')}</optgroup>`).join('');
    $('#version').innerHTML = META.versions.map(v => `<option value="${v.id}" title="${esc(v.name)}">${v.id}</option>`).join('');
    $('#parallel').innerHTML = '<option value="">—</option><option value="KJV">KJV (inglês)</option>' +
      META.versions.map(v => `<option value="${v.id}">${v.id}</option>`).join('');

    book.addEventListener('change', () => go(book.value, 1, null));
    $('#chapter').addEventListener('change', e => go(cur.book, +e.target.value, null));
    $('#prev').addEventListener('click', () => step(-1));
    $('#next').addEventListener('click', () => step(1));
    $('#version').addEventListener('change', e => { prefs.version = e.target.value; savePrefs(); refresh(); });
    $('#parallel').addEventListener('change', e => { prefs.parallel = e.target.value; savePrefs(); refresh(); });
    $('#font-down').addEventListener('click', () => setFont(prefs.font - 1));
    $('#font-up').addEventListener('click', () => setFont(prefs.font + 1));
    $('#theme').addEventListener('click', () => { prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'; savePrefs(); applyPrefs(); });
    $('#jump').addEventListener('submit', e => {
      e.preventDefault();
      if (jump($('#jump-input').value)) { $('#jump-input').value = ''; $('#jump-input').blur(); }
    });
    $('#tab-chapter').addEventListener('click', () => { tab = 'chapter'; renderComm(); selectVerse(cur.verse, { scrollText: false }); });
    $('#tab-book').addEventListener('click', () => { tab = 'book'; renderComm(); $('#comm-pane').scrollTop = 0; });
    $('#tab-search').addEventListener('click', () => {
      tab = 'search'; renderComm(); $('#comm-pane').scrollTop = 0; $('#search-q')?.focus();
    });
    $('#comm-lang').addEventListener('click', e => {
      const b = e.target.closest('button[data-lang]');
      if (!b || b.dataset.lang === prefs.commLang) return;
      prefs.commLang = b.dataset.lang;
      savePrefs();
      refresh();
    });

    $('#comm').addEventListener('submit', e => {
      if (e.target.id !== 'search-form') return;
      e.preventDefault();
      search.q = $('#search-q').value;
      search.scope = $('#search-scope').value;
      search.range = $('#search-range').value;
      runSearch();
    });
    $('#comm').addEventListener('change', e => {
      if (e.target.id === 'search-scope') search.scope = e.target.value;
      if (e.target.id === 'search-range') search.range = e.target.value;
    });
    $('#comm').addEventListener('click', e => {
      const a = e.target.closest('.search-results a');
      if (!a) return;
      e.preventDefault();
      const r = search.results[+a.dataset.i];
      if (r.label.includes('introdução') && !r.v) { tab = 'book'; go(r.book, 1, null, { keepTab: true }).then(renderComm); return; }
      go(r.book, r.ch, r.v);
    });

    $('#text').addEventListener('click', e => {
      if (e.target.closest('[data-act="compare"]')) { openCompare(cur.verse); return; }
      const p = e.target.closest('.verse');
      if (p && !window.getSelection().toString()) go(cur.book, cur.chapter, +p.dataset.v, { history: 'replace', scrollText: false });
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
    $('#comm').addEventListener('mouseover', e => { const a = e.target.closest('a.ref'); if (a) showPop(a); });
    $('#comm').addEventListener('mouseout', e => { if (e.target.closest('a.ref')) hidePop(); });
    $('#comm-pane').addEventListener('scroll', hidePop, { passive: true });
    window.addEventListener('hashchange', () => {
      hidePop();
      const r = parseHash(location.hash);
      if (r) go(r.book, r.chapter, r.verse, { history: 'none' });
    });
    document.addEventListener('keydown', e => {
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
    if (await renderChapter()) {
      $('#text-pane').scrollTop = top;
      if (tab !== 'search') selectVerse(cur.verse, { scrollText: false, scrollComm: false });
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
  }

  /* ---------- popover with the Portuguese text of a reference ---------- */
  let popFor = null;
  async function showPop(a) {
    popFor = a;
    const [book, ch, v, v2] = a.dataset.ref.split('.');
    const bk = BY_CODE[book];
    let data;
    try { data = await loadPT(prefs.version, book); } catch { return; }
    if (popFor !== a) return;
    const verses = data[+ch - 1] || [];
    const from = v ? +v : 1;
    const to = Math.min(v2 ? +v2 : (v ? from : 3), from + 5, verses.length);
    let h = `<b>${esc(bk.pt)} ${ch}${v ? ':' + from + (to > from ? '–' + to : '') : ''} · ${prefs.version}</b>`;
    for (let i = from; i <= to; i++) h += `<p class="pv"><sup>${i}</sup>${esc(i === 1 ? fixFirstWord(verses[i - 1] || '') : verses[i - 1] || '')}</p>`;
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
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  function start() {
    META = window.BIBLE_META;
    if (!META) {
      document.body.innerHTML = '<p style="padding:2em">Dados não encontrados. Execute <code>python -I scripts/build_site.py</code>.</p>';
      return;
    }
    if (window.LOCAL_META) LOCAL = Object.assign(LOCAL, window.LOCAL_META);
    BOOKS = META.books;
    BY_CODE = Object.fromEntries(BOOKS.map((b, idx) => [b.code, Object.assign(b, { idx })]));
    if (!META.versions.some(v => v.id === prefs.version)) prefs.version = 'ACF';
    buildNames();
    applyPrefs();
    buildControls();
    const r = parseHash(location.hash) || parseHash(localStorage.getItem('bible.last')) || { book: 'GEN', chapter: 1, verse: null };
    go(r.book, r.chapter, r.verse, { history: 'replace' });
  }

  return { start };
})();
