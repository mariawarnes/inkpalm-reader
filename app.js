(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  function show(e, on) { e.hidden = !on; }

  /* ---------- storage ---------- */
  var dbp = new Promise(function (ok, no) {
    var r = indexedDB.open('inkpalm-reader', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('books', { keyPath: 'id' }); r.result.createObjectStore('files'); };
    r.onsuccess = function () { ok(r.result); };
    r.onerror = function () { no(r.error); };
  });
  function tx(stores, mode, fn) {
    return dbp.then(function (db) {
      return new Promise(function (ok, no) {
        var t = db.transaction(stores, mode), req = fn(t);
        t.oncomplete = function () { ok(req && req.result); };
        t.onerror = t.onabort = function () { no(t.error); };
      });
    });
  }
  function putBook(b) { return tx(['books'], 'readwrite', function (t) { return t.objectStore('books').put(b); }); }

  var settings = { size: 20, line: 1.45, margin: 22, font: 'serif', just: false, full: true };
  try { Object.assign(settings, JSON.parse(localStorage.getItem('settings') || '{}')); } catch (e) { /* defaults */ }
  function saveSettings() { try { localStorage.setItem('settings', JSON.stringify(settings)); } catch (e) { /* not saved */ } }

  /* ---------- full screen (hides the browser's address bar) ---------- */
  var root = document.documentElement;
  var canFull = !!(document.fullscreenEnabled && root.requestFullscreen) && !window.matchMedia('(display-mode: standalone)').matches;
  function setFull(on) {
    var p = on ? root.requestFullscreen({ navigationUI: 'hide' }) : document.exitFullscreen();
    if (p && p.catch) p.catch(function () { /* refused: carry on in the normal window */ });
  }
  function drawFull() {
    ['full', 'fullMenu'].forEach(function (i) { show($(i), canFull); $(i).textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  }
  ['full', 'fullMenu'].forEach(function (i) {
    $(i).onclick = function () { settings.full = !document.fullscreenElement; saveSettings(); setFull(settings.full); };
  });
  document.addEventListener('fullscreenchange', drawFull);
  drawFull();

  /* ---------- library ---------- */
  var books = [], libPage = 0, coverUrls = [];
  function status(msg) { $('status').textContent = msg || ''; show($('status'), !!msg); drawLibrary(); }
  function loadLibrary() {
    return tx(['books'], 'readonly', function (t) { return t.objectStore('books').getAll(); }).then(function (list) {
      books = list.sort(function (a, b) { return (b.opened || b.added) - (a.opened || a.added); });
      drawLibrary();
    });
  }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function drawLibrary() {
    if ($('library').hidden) return;
    coverUrls.forEach(function (u) { URL.revokeObjectURL(u); }); coverUrls = [];
    var box = $('books'); box.textContent = '';
    if (!books.length) box.appendChild(el('p', 'empty', 'No books yet. Tap “Add books” and choose EPUB files saved on this device.'));
    var per = Math.max(1, Math.floor(box.clientHeight / 112)), pages = Math.max(1, Math.ceil(books.length / per));
    libPage = Math.max(0, Math.min(libPage, pages - 1));
    books.slice(libPage * per, (libPage + 1) * per).forEach(function (b) {
      var row = el('div', 'book'), open = el('button', 'open'), cov;
      open.type = 'button';
      if (b.cover) { cov = el('img'); cov.alt = ''; cov.src = URL.createObjectURL(b.cover); coverUrls.push(cov.src); } else cov = el('span', 'nocover');
      var t = el('span', 'txt');
      t.appendChild(el('span', 't', b.title));
      t.appendChild(el('span', 'a', b.author || 'Unknown author'));
      t.appendChild(el('span', 'a', b.opened ? Math.round((b.pct || 0) * 100) + '% read' : 'New'));
      open.appendChild(cov); open.appendChild(t);
      open.onclick = function () { openBook(b); };
      var more = el('button', 'more', '⋮'); more.type = 'button'; more.setAttribute('aria-label', 'Options for ' + b.title);
      more.onclick = function () { bookOptions(b); };
      row.appendChild(open); row.appendChild(more); box.appendChild(row);
    });
    $('libPage').textContent = 'Page ' + (libPage + 1) + ' of ' + pages;
    show(document.querySelector('.foot'), pages > 1);
    $('libPrev').disabled = libPage === 0; $('libNext').disabled = libPage >= pages - 1;
  }
  $('libPrev').onclick = function () { libPage--; drawLibrary(); };
  $('libNext').onclick = function () { libPage++; drawLibrary(); };
  $('add').onclick = function () { $('file').click(); };

  function readFile(f) {
    return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(new Uint8Array(r.result)); }; r.onerror = function () { no(new Error('The file couldn\'t be read.')); }; r.readAsArrayBuffer(f); });
  }
  $('file').onchange = function () {
    var files = Array.from($('file').files), problems = [], added = 0;
    $('file').value = '';
    if (!files.length) return;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    files.reduce(function (p, f, i) {
      return p.then(function () { status('Adding ' + (i + 1) + ' of ' + files.length + '…'); return readFile(f); }).then(function (u8) {
        if (u8[0] !== 0x50 || u8[1] !== 0x4B) throw new Error('Not an EPUB file.');
        var e = new Epub(u8);
        var dup = books.filter(function (b) { return b.title === e.title && b.author === e.author && b.bytes === u8.length; })[0];
        if (dup) throw new Error('Already in your library.');
        var b = { id: Date.now() + '-' + Math.random().toString(36).slice(2), title: e.title, author: e.author, cover: e.cover, added: Date.now(), bytes: u8.length, pct: 0, pos: null };
        return tx(['books', 'files'], 'readwrite', function (t) { t.objectStore('files').put(u8.buffer, b.id); return t.objectStore('books').put(b); }).then(function () { added++; books.push(b); });
      }).catch(function (e) {
        problems.push(f.name + ': ' + (e && e.name === 'QuotaExceededError' ? 'There isn\'t enough storage space.' : e && e.message && !e.code ? e.message : 'This file is damaged or isn\'t an EPUB.'));
      });
    }, Promise.resolve()).then(loadLibrary).then(function () { libPage = 0; status(problems.join(' ')); });
  };

  /* ---------- sheets ---------- */
  function sheet(title) { $('sheetTitle').textContent = title; $('sheetBody').textContent = ''; show($('sheet'), true); $('sheetBody').scrollTop = 0; return $('sheetBody'); }
  function closeSheet() { show($('sheet'), false); }
  $('sheetClose').onclick = closeSheet;
  function btn(parent, label, fn, cls) { var b = el('button', cls, label); b.type = 'button'; b.onclick = fn; parent.appendChild(b); return b; }

  function bookOptions(b) {
    var s = sheet(b.title), row = el('div', 'row');
    s.appendChild(el('p', 'lbl', 'Remove this book and its reading position from this device?'));
    s.appendChild(row);
    btn(row, 'Remove', function () {
      tx(['books', 'files'], 'readwrite', function (t) { t.objectStore('files').delete(b.id); return t.objectStore('books').delete(b.id); }).then(function () { closeSheet(); return loadLibrary(); });
    });
    btn(row, 'Keep', closeSheet);
  }

  /* ---------- reader ---------- */
  var cur = null, epub = null, chap = 0, page = 0, pages = 1, W = 0, H = 0, anchor = 0, back = [], busy = false;
  var content = $('content'), bookCss = document.createElement('style');
  document.head.appendChild(bookCss);

  function openBook(b) {
    if (busy) return;
    if (canFull && settings.full && !document.fullscreenElement) setFull(true);
    busy = true; status('Opening…');
    tx(['files'], 'readonly', function (t) { return t.objectStore('files').get(b.id); }).then(function (buf) {
      if (!buf) throw new Error('The book file is missing. Remove it and add it again.');
      epub = new Epub(new Uint8Array(buf)); cur = b; back = [];
      status(''); show($('library'), false); show($('reader'), true); show($('menu'), false);
      content.lang = epub.lang; $('mTitle').textContent = b.title;
      b.opened = Date.now();
      var p = b.pos || { s: 0, c: 0 };
      return go(Math.min(p.s, epub.spine.length - 1), { ch: p.c });
    }).catch(function (e) { cur = null; show($('reader'), false); show($('library'), true); status((e && e.message) || 'This book couldn\'t be opened.'); })
      .then(function () { busy = false; });
  }
  function closeBook() {
    if (!cur) return;
    putBook(cur); epub.close(); epub = null; cur = null; content.textContent = '';
    show($('menu'), false); show($('reader'), false); show($('library'), true); loadLibrary();
  }

  function layout() {
    W = $('page').clientWidth; H = $('page').clientHeight;
    var m = settings.margin, top = Math.min(24, m), ph = H - top;
    content.style.cssText = 'width:' + W + 'px;height:' + ph + 'px;margin-top:' + top + 'px;padding:0 ' + m + 'px;column-width:' + (W - 2 * m) + 'px;column-gap:' + 2 * m +
      'px;font-size:' + settings.size + 'px;line-height:' + settings.line + ';font-family:' + settings.font + ';--ph:' + (ph - 8) + 'px';
    content.className = settings.just ? 'just' : '';
    page = 0; place();
    var end = content.lastChild;
    pages = end ? Math.max(1, Math.floor((end.getBoundingClientRect().left + 1) / W) + 1) : 1;
  }
  function place() { content.style.transform = 'translateX(' + (-page * W) + 'px)'; }

  function textNodes() { var w = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, null, false), a = [], n; while ((n = w.nextNode())) a.push(n); return a; }
  function rectAt(node, i) { var r = document.createRange(); r.setStart(node, i); r.setEnd(node, Math.min(node.length, i + 1)); var q = r.getClientRects(); return q.length ? q[q.length - 1] : null; }
  /* Reading position is stored as a character count, so it survives any change of text size. */
  function firstChar() {
    var list = textNodes(), count = 0;
    for (var k = 0; k < list.length; k++) {
      var n = list[k];
      if (n.data.trim()) {
        var r = document.createRange(); r.selectNodeContents(n);
        var b = r.getBoundingClientRect();
        if (b.width && b.right > 0) {
          var lo = 0, hi = n.length - 1;
          while (lo < hi) { var mid = (lo + hi) >> 1, q = rectAt(n, mid); if (q && q.right > 0) hi = mid; else lo = mid + 1; }
          return count + lo;
        }
      }
      count += n.length;
    }
    return count;
  }
  function pageOfRect(r) { return Math.max(0, Math.min(pages - 1, Math.floor((r.left + 1) / W + page))); }
  function pageOfChar(c) {
    var list = textNodes();
    for (var k = 0; k < list.length; k++) {
      if (c < list[k].length) {
        for (var i = c; i < list[k].length; i++) { var r = rectAt(list[k], i); if (r && r.width) return pageOfRect(r); }
        c = 0;
      } else c -= list[k].length;
    }
    return pages - 1;
  }
  function pageOfFrag(f) {
    try { f = decodeURIComponent(f); } catch (e) { /* as is */ }
    var t = Array.from(content.querySelectorAll('[data-id]')).filter(function (e) { return e.getAttribute('data-id') === f; })[0];
    if (!t) return 0;
    var r = t.getClientRects()[0] || t.getBoundingClientRect();
    return pageOfRect(r);
  }
  function imagesReady() {
    return Promise.all(Array.from(content.querySelectorAll('img')).map(function (i) {
      return i.complete ? null : new Promise(function (ok) { i.onload = i.onerror = ok; setTimeout(ok, 4000); });
    }));
  }
  /* where: {ch} character, {frag} link target, {last} last page, {frac} fraction of chapter */
  function go(s, where) {
    chap = s;
    var c = epub.chapter(s);
    bookCss.textContent = c.css; content.textContent = '';
    content.appendChild(c.nodes); content.appendChild(document.createElement('div'));
    return imagesReady().then(function () {
      layout();
      page = where.last ? pages - 1 : where.frag ? pageOfFrag(where.frag) : where.frac ? Math.min(pages - 1, Math.floor(where.frac * pages)) : where.ch ? pageOfChar(where.ch) : 0;
      settle();
    });
  }
  function settle(keepAnchor) {
    place();
    if (!keepAnchor) anchor = page === 0 ? 0 : firstChar();
    var before = 0; for (var i = 0; i < chap; i++) before += epub.weights[i];
    var atEnd = chap === epub.spine.length - 1 && page === pages - 1;
    cur.pct = atEnd ? 1 : (before + epub.weights[chap] * page / pages) / epub.total;
    cur.pos = { s: chap, c: anchor };
    var p = Math.round(cur.pct * 100) + '%', label = '';
    epub.toc.forEach(function (t) { if (t.spine <= chap && (!t.frag || t.spine < chap || !label)) label = t.label; });
    $('where').textContent = label || cur.title;
    $('pct').textContent = (page + 1) + '/' + pages + '  ·  ' + p; $('mPct').textContent = p;
    show($('linkBack'), back.length > 0);
    putBook(cur).catch(function () { $('where').textContent = 'Position not saved: storage is full'; });
  }
  function turn(d) {
    if (busy || !cur) return;
    if (page + d >= 0 && page + d < pages) { page += d; settle(); return; }
    var s = chap + d;
    if (s < 0 || s >= epub.spine.length) { show($('menu'), true); return; }
    jump(s, d < 0 ? { last: true } : {});
  }
  function jump(s, where) {
    busy = true;
    return go(s, where).catch(function () { $('where').textContent = 'This chapter couldn\'t be shown'; }).then(function () { busy = false; });
  }
  function toPct(p) {
    p = Math.max(0, Math.min(.9999, p));
    var t = p * epub.total, i = 0;
    while (i < epub.weights.length - 1 && t >= epub.weights[i]) t -= epub.weights[i++];
    jump(i, { frac: t / epub.weights[i] });
  }
  function relayout() { layout(); page = anchor ? pageOfChar(anchor) : 0; settle(true); }

  /* ---------- touch and keys ---------- */
  var sx = 0, sy = 0, tracking = false;
  $('page').addEventListener('touchstart', function (e) { tracking = e.touches.length === 1; sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  $('page').addEventListener('touchend', function (e) {
    if (!tracking) return;
    tracking = false;
    var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { e.preventDefault(); turn(dx < 0 ? 1 : -1); }
    else if (Math.abs(dy) > 40) e.preventDefault();
  });
  $('page').addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-go]');
    if (a) {
      e.preventDefault(); if (busy) return;
      back.push({ s: chap, c: anchor });
      jump(+a.getAttribute('data-go'), { frag: a.getAttribute('data-frag') });
      return;
    }
    var x = e.clientX / W;
    if (x < .3) turn(-1); else if (x > .6 || e.clientY > H * .85) turn(1); else show($('menu'), true);
  });
  document.addEventListener('keydown', function (e) {
    if (!cur || !$('sheet').hidden) return;
    if (/^(ArrowRight|PageDown|AudioVolumeDown)$/.test(e.key)) { e.preventDefault(); turn(1); }
    else if (/^(ArrowLeft|PageUp|AudioVolumeUp)$/.test(e.key)) { e.preventDefault(); turn(-1); }
    else if (e.key === 'Escape') show($('menu'), $('menu').hidden);
  });

  $('footer').onclick = function () { show($('menu'), true); }; // always works, even on pages full of links
  $('shade').onclick = function () { show($('menu'), false); };
  $('toLib').onclick = closeBook;
  $('pctDown').onclick = function () { if (!busy) toPct(cur.pct - .05); };
  $('pctUp').onclick = function () { if (!busy) toPct(cur.pct + .05); };
  $('linkBack').onclick = function () { var p = back.pop(); if (p) { show($('menu'), false); jump(p.s, { ch: p.c }); } };
  $('openToc').onclick = function () {
    var s = sheet('Contents');
    if (!epub.toc.length) s.appendChild(el('p', '', 'This book has no contents list.'));
    epub.toc.forEach(function (t) {
      var b = btn(s, t.label, function () { closeSheet(); show($('menu'), false); jump(t.spine, { frag: t.frag }); }, 'toc');
      b.style.paddingLeft = 6 + Math.min(3, t.depth) * 18 + 'px';
      if (t.spine === chap) b.style.fontWeight = 'bold';
    });
  };
  $('openSet').onclick = function drawSettings() {
    var s = sheet('Text settings');
    function group(label, key, options) {
      s.appendChild(el('p', 'lbl', label));
      var row = el('div', 'row'); s.appendChild(row);
      options.forEach(function (o) {
        var b = btn(row, o[0], function () { settings[key] = o[1]; saveSettings(); relayout(); drawSettings(); }, settings[key] === o[1] ? 'on' : '');
        b.setAttribute('aria-pressed', settings[key] === o[1]);
      });
    }
    s.appendChild(el('p', 'lbl', 'Text size'));
    var row = el('div', 'row'); s.appendChild(row);
    function size(d) { return function () { settings.size = Math.max(14, Math.min(40, settings.size + d)); saveSettings(); relayout(); drawSettings(); }; }
    btn(row, 'Smaller', size(-2)).disabled = settings.size <= 14;
    row.appendChild(el('span', '', String(settings.size)));
    btn(row, 'Larger', size(2)).disabled = settings.size >= 40;
    group('Font', 'font', [['Serif', 'serif'], ['Sans', 'sans-serif']]);
    group('Line spacing', 'line', [['Tight', 1.3], ['Normal', 1.45], ['Wide', 1.7]]);
    group('Margins', 'margin', [['Small', 12], ['Normal', 22], ['Wide', 36]]);
    group('Alignment', 'just', [['Left', false], ['Justified', true]]);
  };

  var rt;
  window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (cur) relayout(); else drawLibrary(); }, 200); });

  loadLibrary().catch(function () { status('This browser is blocking storage, so books can\'t be saved. Turn off private browsing and try again.'); });
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js');
})();
