/* Reads DRM-free EPUB 2 and 3 files. Scripts and remote content in books never run or load. */
(function () {
  'use strict';
  var FONT_OBFUSCATION = ['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'];

  function dirname(p) { return p.indexOf('/') < 0 ? '' : p.slice(0, p.lastIndexOf('/') + 1); }
  function resolve(base, href) {
    href = href.split('#')[0].split('?')[0];
    try { href = decodeURIComponent(href); } catch (e) { /* keep as is */ }
    var out = [];
    (href[0] === '/' ? href : dirname(base) + href).split('/').forEach(function (s) {
      if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
    });
    return out.join('/');
  }
  function els(node, name) { return Array.from(node.getElementsByTagNameNS('*', name)); }
  function text(node, name) { var e = els(node, name)[0]; return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }
  function decode(u8) {
    var enc = 'utf-8';
    if (u8[0] === 0xFF && u8[1] === 0xFE) enc = 'utf-16le';
    else if (u8[0] === 0xFE && u8[1] === 0xFF) enc = 'utf-16be';
    else {
      var m = /encoding=["']([\w-]+)["']/.exec(String.fromCharCode.apply(null, u8.subarray(0, 120)));
      if (m) enc = m[1];
    }
    try { return new TextDecoder(enc).decode(u8); } catch (e) { return new TextDecoder().decode(u8); }
  }
  function parse(src, type) {
    var d = new DOMParser().parseFromString(src, type);
    return d.getElementsByTagName('parsererror').length ? null : d;
  }

  function Epub(u8) {
    var sizes = {};
    // Skip fonts, audio and video: the reader never uses them.
    this.files = fflate.unzipSync(u8, { filter: function (f) {
      sizes[f.name] = f.originalSize;
      return !/\.(otf|ttf|woff2?|mp3|mp4|m4a|ogg|webm|js)$/i.test(f.name);
    } });
    this.sizes = sizes;
    this.urls = {};
    this.lower = {};
    var self = this;
    Object.keys(this.files).forEach(function (k) { self.lower[k.toLowerCase()] = k; });
    this.checkProtection();
    var c = this.xml('META-INF/container.xml');
    var root = c && els(c, 'rootfile')[0];
    if (!root) throw new Error('This is not a valid EPUB file.');
    this.opfPath = resolve('', root.getAttribute('full-path'));
    var opf = this.xml(this.opfPath);
    if (!opf) throw new Error('This EPUB is damaged and can\'t be opened.');
    this.title = text(opf, 'title') || 'Untitled';
    this.author = els(opf, 'creator').map(function (e) { return e.textContent.trim(); }).join(', ');
    this.lang = text(opf, 'language') || 'en';
    var items = this.items = {};
    els(opf, 'item').forEach(function (i) {
      items[i.getAttribute('id')] = { path: resolve(self.opfPath, i.getAttribute('href') || ''), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '' };
    });
    this.spine = els(opf, 'itemref').filter(function (r) { return r.getAttribute('linear') !== 'no'; })
      .map(function (r) { return items[r.getAttribute('idref')]; })
      .filter(function (i) { return i && self.has(i.path); }).map(function (i) { return self.real(i.path); });
    if (!this.spine.length) throw new Error('This EPUB has no readable chapters.');
    this.weights = this.spine.map(function (p) { return Math.max(1, sizes[p] || 1); });
    this.total = this.weights.reduce(function (a, b) { return a + b; }, 0);
    this.findCover(opf);
    this.readToc(opf);
  }

  Epub.prototype = {
    real: function (p) { return this.files[p] ? p : this.lower[p.toLowerCase()]; },
    has: function (p) { return !!this.real(p); },
    str: function (p) { return decode(this.files[this.real(p)]); },
    xml: function (p) {
      if (!this.has(p)) return null;
      return parse(this.str(p).replace(/^\s+/, ''), 'application/xml');
    },
    checkProtection: function () {
      var enc = this.xml('META-INF/encryption.xml');
      var locked = this.has('META-INF/rights.xml') || (enc && els(enc, 'EncryptedData').some(function (d) {
        var m = els(d, 'EncryptionMethod')[0];
        return !m || FONT_OBFUSCATION.indexOf(m.getAttribute('Algorithm')) < 0;
      }));
      if (locked) throw new Error('This book is copy-protected, so it can only be read in the shop\'s own app or website.');
    },
    findCover: function (opf) {
      var items = this.items, id, found;
      els(opf, 'meta').forEach(function (m) { if (m.getAttribute('name') === 'cover') id = m.getAttribute('content'); });
      Object.keys(items).forEach(function (k) { if (/\bcover-image\b/.test(items[k].props)) found = items[k]; });
      found = found || items[id];
      if (!found || !/^image\//.test(found.type)) {
        Object.keys(items).forEach(function (k) { if (/^image\//.test(items[k].type) && /cover/i.test(k + items[k].path)) found = items[k]; });
      }
      this.cover = found && /^image\//.test(found.type) && this.has(found.path) ? new Blob([this.files[this.real(found.path)]], { type: found.type }) : null;
    },
    readToc: function (opf) {
      var self = this, items = this.items, nav, ncx, toc = [];
      Object.keys(items).forEach(function (k) {
        if (/\bnav\b/.test(items[k].props)) nav = items[k].path;
        if (/ncx/.test(items[k].type)) ncx = items[k].path;
      });
      function add(label, base, href, depth) {
        var p = self.real(resolve(base, href)), i = self.spine.indexOf(p);
        if (i >= 0 && label) toc.push({ label: label, spine: i, frag: (href.split('#')[1] || ''), depth: depth });
      }
      var d = nav && this.xml(nav);
      if (d) {
        var navs = els(d, 'nav');
        var t = navs.filter(function (n) { return /\btoc\b/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || ''); })[0] || navs[0];
        if (t) els(t, 'a').forEach(function (a) {
          var depth = -1, n = a;
          while (n && n !== t) { if (n.localName === 'ol') depth++; n = n.parentNode; }
          add(a.textContent.replace(/\s+/g, ' ').trim(), nav, a.getAttribute('href') || '', Math.max(0, depth));
        });
      }
      if (!toc.length && ncx && (d = this.xml(ncx))) els(d, 'navPoint').forEach(function (n) {
        var depth = 0, q = n.parentNode;
        while (q) { if (q.localName === 'navPoint') depth++; q = q.parentNode; }
        var c = els(n, 'content')[0];
        if (c) add(text(n, 'text'), ncx, c.getAttribute('src') || '', depth);
      });
      this.toc = toc;
    },
    url: function (p) {
      p = this.real(p);
      if (!p) return '';
      if (!this.urls[p]) {
        var ext = p.split('.').pop().toLowerCase();
        var type = { svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }[ext] || '';
        this.urls[p] = URL.createObjectURL(new Blob([this.files[p]], { type: type }));
      }
      return this.urls[p];
    },
    close: function () { var u = this.urls; Object.keys(u).forEach(function (k) { URL.revokeObjectURL(u[k]); }); this.urls = {}; },

    /* Returns { nodes, css } for one chapter, made safe to place in the page. */
    chapter: function (index) {
      var self = this, path = this.spine[index], src = this.str(path);
      var doc = parse(src, 'application/xhtml+xml');
      if (!doc || !els(doc, 'body')[0]) doc = new DOMParser().parseFromString(src, 'text/html');
      var css = '';
      els(doc, 'link').forEach(function (l) {
        var p = resolve(path, l.getAttribute('href') || '');
        if (/stylesheet/i.test(l.getAttribute('rel') || '') && self.has(p)) css += self.str(p) + '\n';
      });
      els(doc, 'style').forEach(function (s) { css += s.textContent + '\n'; });
      var body = els(doc, 'body')[0];
      ['script', 'style', 'link', 'meta', 'base', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'audio', 'video', 'source', 'foreignObject', 'animate', 'set', 'animateTransform', 'animateMotion'].forEach(function (t) {
        els(body, t).forEach(function (e) { if (e.parentNode) e.parentNode.removeChild(e); });
      });
      els(body, '*').forEach(function (e) {
        Array.from(e.attributes).forEach(function (a) {
          var n = a.name.toLowerCase();
          if (/^on/.test(n) || n === 'style' || n === 'srcset' || n === 'background' || n === 'hidden' || n === 'target') e.removeAttributeNode(a);
          else if (n === 'class') e.setAttribute('class', a.value.trim().split(/\s+/).map(function (c) { return 'b-' + c; }).join(' ')); // never clash with the app's own styles
          else if (n === 'id' || n === 'name') { e.setAttribute('data-id', a.value); e.removeAttributeNode(a); }
        });
        var tag = e.localName.toLowerCase(), h;
        if (tag === 'img') {
          h = e.getAttribute('src') || '';
          e.setAttribute('src', self.url(resolve(path, h)));
          e.removeAttribute('width'); e.removeAttribute('height');
        } else if (tag === 'image') {
          h = e.getAttribute('href') || e.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
          e.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
          e.setAttribute('href', self.url(resolve(path, h)));
          var svg = e.ownerSVGElement;
          if (svg) svg.setAttribute('class', 'full');
        } else if (tag === 'a') {
          h = e.getAttribute('href') || e.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
          e.removeAttribute('href'); e.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
          if (h && !/^[a-z][a-z0-9+.-]*:/i.test(h)) {
            var i = h[0] === '#' ? index : self.spine.indexOf(self.real(resolve(path, h)));
            if (i >= 0) { e.setAttribute('href', '#'); e.setAttribute('data-go', i); e.setAttribute('data-frag', h.split('#')[1] || ''); }
          }
        }
      });
      var frag = document.createDocumentFragment();
      while (body.firstChild) frag.appendChild(document.adoptNode(body.firstChild));
      return { nodes: frag, css: filterCss(css) };
    }
  };

  /* Keep only the meaningful bits of a book's styling (italics, bold, centring), scoped to the text. */
  var KEEP = ['font-style', 'font-weight', 'font-variant-caps', 'text-align', 'vertical-align', 'text-transform'];
  function filterCss(css) {
    if (!css) return '';
    var d = document.implementation.createHTMLDocument(''), s = d.createElement('style'), out = '';
    s.textContent = css.replace(/@import[^;]+;/g, '');
    d.head.appendChild(s);
    var rules;
    try { rules = s.sheet ? s.sheet.cssRules : []; } catch (e) { rules = []; }
    Array.from(rules).forEach(function (r) {
      if (!r.selectorText || !r.style) return;
      var decl = KEEP.map(function (p) {
        var v = r.style.getPropertyValue(p);
        if (!v || (p === 'text-align' && !/^(center|right|end)$/.test(v))) return '';
        return p + ':' + v + ';';
      }).join('');
      if (/text-align:center/.test(decl)) decl += 'text-indent:0;';
      if (!decl || /[(\[]/.test(r.selectorText)) return;
      var sel = r.selectorText.split(',').map(function (x) { return x.trim(); })
        .filter(function (x) { return !/^(html|body|\*)/i.test(x) && !/#/.test(x); }).map(function (x) { return '#content ' + x.replace(/\.(?=[a-z_-])/gi, '.b-'); }).join(',');
      if (sel) out += sel + '{' + decl + '}\n';
    });
    return out;
  }
  window.Epub = Epub;
})();
