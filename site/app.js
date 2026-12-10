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
  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => s.toLowerCase().replace(/[.\s]/g, '');

  const prefs = Object.assign(
    { version: 'ACF', parallel: '', font: 19, theme: 'light' },
    JSON.parse(localStorage.getItem('bible.prefs') || '{}'));
  const savePrefs = () => localStorage.setItem('bible.prefs', JSON.stringify(prefs));

  const cur = { book: null, chapter: 0, verse: null };
  let view = null;          // data for the chapter on screen
  let tab = 'chapter';
  let renderToken = 0;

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
  const EN = {};            // English name/abbreviation -> code (commentary links)
  const PT_EXACT = {};      // Portuguese, accents kept -> code (jump box)
  const PT_LOOSE = {};      // accents removed -> code
  const EN_NAMES = {};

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
    Object.assign(EN_NAMES, EN);
  }

  function findBook(s) {
    const k = norm(s);
    if (!k) return null;
    if (PT_EXACT[k]) return PT_EXACT[k];
    const l = strip(k);
    if (PT_LOOSE[l]) return PT_LOOSE[l];
    if (EN_NAMES[l]) return EN_NAMES[l];
    for (const b of BOOKS) if (strip(norm(b.pt)).startsWith(l)) return b.code;
    for (const b of BOOKS) if (norm(b.en).startsWith(l)) return b.code;
    return null;
  }

  /* ---------- EGW abbreviations ---------- */
  const EGW_BOOKS = {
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
  const fmtEgw = refs => esc(refs).replace(/(^|[\s;,(])(\d?)([A-Z][A-Za-z]{0,3})(?=\s*\d)/g,
    (m, pre, n, ab) => {
      const t = EGW_BOOKS[ab];
      if (!t) return m;
      return `${pre}<abbr title="${esc(t + (n ? ', vol. ' + n : ''))}">${n}${ab}</abbr>`;
    });
  const rangeLabel = rs => rs.map(([a, b]) => a === b ? a : `${a}–${b}`).join(', ');

  /* ---------- scripture links inside the commentary ---------- */
  const REF_RE = /(\b(?:[Cc]hs?\.|[Cc]hapters?|[Vv]s?\.|[Vv]erses?|(?:[1-3] ?)?(?:Song of Solomon|[A-Z][a-z]{1,13})\.?) )?(\d{1,3})(?::(\d{1,3}))?(?:\s?[-–]\s?(\d{1,3}))?/g;

  function linkify(html) {
    const ctx = view;
    let lastBook = null;
    return html.replace(REF_RE, (m, pre, a, b, c, off, str) => {
      const p = pre ? pre.trim() : '';
      const isCh = /^(chs?\.|chapters?)$/i.test(p);
      const isV = /^(vs?\.|verses?)$/i.test(p);
      let book, ch, v = null, v2 = null;
      if (p && b) {
        if (isV) return m;
        book = isCh ? ctx.book : EN[norm(p)];
        if (!book) return m;
        ch = +a; v = +b; v2 = c ? +c : null;
      } else if (p) {
        if (isV) { book = ctx.book; ch = ctx.chapter; v = +a; v2 = c ? +c : null; }
        else if (isCh) { book = ctx.book; ch = +a; }
        else {
          book = EN[norm(p)];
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
  const words = s => (s.toLowerCase().match(/[a-z]+/g) || []);
  function splitLemma(p, first, kjvWords) {
    const m = p.match(/^([“"‘(]?[A-Z][^.!?:;]{0,80}?[.!?][”’"]?)(\s|$)/);
    if (!m) return null;
    const w = words(m[1]);
    if (!w.length) return null;
    if (first) return w.length <= 14 ? m[1] : null;
    if (w.length > 8 || !kjvWords) return null;
    const hit = w.filter(x => kjvWords.has(x)).length;
    return hit / w.length >= 0.6 ? m[1] : null;
  }
  function para(p, lemma) {
    if (lemma) {
      return `<p><span class="lemma">${linkify(esc(lemma))}</span>${linkify(esc(p.slice(lemma.length)))}</p>`;
    }
    return `<p>${linkify(esc(p))}</p>`;
  }

  /* ---------- rendering ---------- */
  const fileOf = code => BY_CODE[code].file;
  const loadPT = (ver, code) => BD.load(`pt/${ver}/${code}`, `data/pt/${ver}/${fileOf(code)}.js`);
  const loadKJV = code => BD.load(`kjv/${code}`, `data/kjv/${fileOf(code)}.js`);
  const loadComm = code => BD.load(`sdabc/${code}`, `data/sdabc/${fileOf(code)}.js`);

  function fixFirstWord(t) {
    // Some editions print the first word of a chapter in capitals ("NO princípio").
    return t.replace(/^([A-ZÀ-Ý]{2,})(?=[\s,;:.])/, w =>
      /^(SENHOR|DEUS|JEOVÁ|JAVÉ)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase());
  }

  async function renderChapter() {
    const token = ++renderToken;
    const { book, chapter } = cur;
    const bk = BY_CODE[book];
    syncControls();
    let pt, kjv, comm, par;
    try {
      [pt, kjv, comm, par] = await Promise.all([
        loadPT(prefs.version, book), loadKJV(book), loadComm(book),
        prefs.parallel && prefs.parallel !== 'KJV' ? loadPT(prefs.parallel, book) : null,
      ]);
    } catch (e) {
      toast(e.message);
      return false;
    }
    if (token !== renderToken) return false;

    const ch = comm.chapters.find(c => c.chapter === chapter) || null;
    const notes = ch ? ch.notes : [];
    const egw = ch ? ch.egw : [];
    const kv = kjv[chapter - 1] || [];
    view = {
      book, chapter, comm, ch, kv,
      noteFor: v => notes.find(n => v >= n.v && v <= (n.v2 || n.v)),
      egwFor: v => egw.filter(e => e.verses && e.verses.some(([a, b]) => v >= a && v <= b)),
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
    $('#tab-chapter').classList.toggle('active', tab === 'chapter');
    $('#tab-book').classList.toggle('active', tab === 'book');
    $('#tab-chapter').textContent = `${BY_CODE[cur.book].pt} ${cur.chapter}`;
    $('#comm').innerHTML = tab === 'book' ? bookIntroHtml() : chapterCommHtml();
  }

  function chapterCommHtml() {
    const { ch, kv, book, chapter } = view;
    if (!ch) return '<p class="empty">Sem comentário para este capítulo.</p>';
    let h = '';
    if (ch.intro.length) {
      h += '<section class="ch-intro">' + ch.intro.map(p =>
        /^1\s+[A-Z]/.test(p) ? `<p class="summary">${esc(p)}</p>` : para(p)).join('') + '</section>';
    }
    for (const n of ch.notes) {
      const v2 = n.v2 || n.v;
      const label = v2 > n.v ? `vv. ${n.v}–${v2}` : `v. ${n.v}`;
      let kjvWords = new Set();
      for (let i = n.v; i <= v2; i++) words(kv[i - 1] || '').forEach(w => kjvWords.add(w));
      const ps = n.paras.map((p, i) => para(p, splitLemma(p, i === 0, kjvWords))).join('');
      const eg = ch.egw.filter(e => e.verses && e.verses.some(([a, b]) => a <= v2 && b >= n.v));
      const egHtml = eg.length
        ? `<div class="egw-inline"><span class="tag">EGW</span>${eg.map(e => fmtEgw(e.refs)).join('; ')}</div>` : '';
      h += `<article class="note" id="n${n.v}" data-v="${n.v}">
        <h3><a href="#${book}.${chapter}.${n.v}">${label}</a></h3>${ps}${egHtml}</article>`;
    }
    for (const a of ch.additional) {
      h += `<details class="addl"><summary>${esc(a.title || 'Additional Note')}</summary>${a.paras.map(p => para(p)).join('')}</details>`;
    }
    if (ch.egw.length) {
      h += '<h2>Ellen G. White Comments</h2><ul class="egw-list">';
      ch.egw.forEach((e, i) => {
        const lbl = e.verses ? `<a href="#${book}.${chapter}.${e.verses[0][0]}">${e.verses.length > 1 ? 'vv.' : 'v.'} ${rangeLabel(e.verses)}</a>` : 'cap.';
        h += `<li id="e${i}"><span class="ev">${lbl}</span><span>${fmtEgw(e.refs)}</span></li>`;
      });
      h += '</ul>';
    }
    if (!ch.notes.length && !ch.additional.length && !ch.egw.length) {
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
      const m = p.match(/^(\d+\. [A-Z][A-Za-z ]{2,40}\.)\s/);
      h += m ? `<p><span class="head">${esc(m[1])}</span> ${linkify(esc(p.slice(m[0].length)))}</p>` : para(p);
    });
    return h + '</div>';
  }

  function selectVerse(v, { scrollText = true, scrollComm = true } = {}) {
    $$('.sel').forEach(e => e.classList.remove('sel'));
    cur.verse = v || null;
    if (!v || !view) return;
    const note = view.noteFor(v);
    const [a, b] = note ? [note.v, note.v2 || note.v] : [v, v];
    for (let i = a; i <= b; i++) $(`#v${i}`)?.classList.add('sel');
    const el = $(`#v${v}`);
    if (scrollText && el) el.scrollIntoView({ block: 'center' });
    if (tab !== 'chapter') { tab = 'chapter'; renderComm(); }
    let target = null;
    if (note) {
      target = $(`#n${note.v}`);
      target?.classList.add('sel');
    } else if (view.ch) {
      view.ch.egw.forEach((e, i) => {
        if (e.verses && e.verses.some(([x, y]) => v >= x && v <= y)) {
          const li = $(`#e${i}`);
          li?.classList.add('sel');
          target = target || li;
        }
      });
      if (!target) toast(`Sem nota para o v. ${v}`);
    }
    if (scrollComm && target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* ---------- navigation ---------- */
  async function go(book, chapter, verse, { history: mode = 'push', scrollText = true } = {}) {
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
    if (book !== cur.book) tab = 'chapter';
    cur.book = book;
    cur.chapter = chapter;
    if (changed) {
      if (!(await renderChapter())) return;
      if (!verse) { $('#text-pane').scrollTop = 0; $('#comm-pane').scrollTop = 0; }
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

  function jump(text) {
    const m = text.trim().match(/^([1-3]?\s*[^\d\s][^\d]*?)\s*(\d+)?(?:\s*[:.,]\s*|\s+)?(\d+)?\s*$/);
    const code = m && findBook(m[1]);
    if (!code) { toast('Referência não reconhecida'); return false; }
    let ch = m[2] ? +m[2] : 1, v = m[3] ? +m[3] : null;
    if (BY_CODE[code].chapters === 1 && m[2] && !m[3]) { v = ch; ch = 1; }
    go(code, ch, v);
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

    $('#text').addEventListener('click', e => {
      const p = e.target.closest('.verse');
      if (p && !window.getSelection().toString()) go(cur.book, cur.chapter, +p.dataset.v, { history: 'replace', scrollText: false });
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
      if (e.target.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === '/') { e.preventDefault(); $('#jump-input').focus(); }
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
      selectVerse(cur.verse, { scrollText: false, scrollComm: false });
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
