/* 经典文本库 · 前端应用（Vue 3 全局构建，无打包器）
 * 路由（hash）：#/ 、#/catalog 、#/book/<bookId> 、#/read/<textId>[/<block>][?q=] 、#/search?q=…
 * 依赖：vendor/vue.global.prod.js、vendor/opencc/t2cn.js（可选）、assets/classics-data.js
 */
(function () {
  "use strict";

  var Vue = window.Vue;
  var Data = window.ClassicsData;
  var Cmp = window.ClassicsCompare || null;
  if (!Vue || !Data) {
    document.body.innerHTML = '<p style="padding:24px;font-family:serif">载入失败：缺少 Vue 或数据脚本。</p>';
    return;
  }
  var createApp = Vue.createApp;
  var reactive = Vue.reactive, ref = Vue.ref, computed = Vue.computed, watch = Vue.watch;
  var onMounted = Vue.onMounted, onBeforeUnmount = Vue.onBeforeUnmount, nextTick = Vue.nextTick;

  // ---------- 常量与工具 ----------
  var LIC_LABEL = { pd: "公有领域", nc: "非商业授权", sa: "相同方式共享", restricted: "许可存疑 / 保留权利" };
  var LIC_NOTE = "公有领域（pd）可自由使用；非商业授权（nc，如 CBETA / CC BY-NC-*）仅限非商业用途；相同方式共享（sa）再分发须以相同许可共享；许可存疑或保留权利（restricted）照录以供研究参考，引用前请自行核实。";
  var LANG_LABEL = {
    zh: "中文", en: "英文", ar: "阿拉伯文", sa: "梵文", pi: "巴利文", bo: "藏文", ja: "日文", ko: "韩文",
    fr: "法文", de: "德文", ru: "俄文", el: "希腊文", la: "拉丁文", fa: "波斯文", he: "希伯来文",
    grc: "古希腊文", pl: "波兰文", it: "意大利文", es: "西班牙文", pali: "巴利文", san: "梵文",
  };
  var STREAM_NAME = {
    "01_华夏": "华夏", "02_印度佛教": "印度佛教", "03_希腊罗马基督教": "希腊罗马基督教", "04_伊斯兰": "伊斯兰",
    "05_日本": "日本", "06_现代汇流": "现代汇流", "07_艾德勒书单": "艾德勒书单", "08_汉译名著": "汉译名著",
  };
  var COLLATOR = null;
  try { COLLATOR = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" }); } catch (e) { COLLATOR = null; }
  function coll(a, b) { return COLLATOR ? COLLATOR.compare(String(a == null ? "" : a), String(b == null ? "" : b)) : String(a == null ? "" : a).localeCompare(String(b == null ? "" : b)); }

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function escRe(s) { return String(s).replace(/[.*+?^()|[\]{}$]/g, "\\$&"); }
  function clampN(n, a, b) { return n < a ? a : n > b ? b : n; }
  function enc(s) { return encodeURIComponent(String(s == null ? "" : s)); }
  function fmtNum(n) {
    n = Number(n);
    if (!isFinite(n)) return "—";
    try { return n.toLocaleString("zh-CN"); } catch (e) { return String(n); }
  }
  function fmtDate(s) { return s ? String(s) : "—"; }

  // 检索词解析：空白分隔，双引号内为短语（兼容弯引号）
  function parseTerms(q) {
    q = String(q == null ? "" : q).trim();
    if (!q) return [];
    var out = [], re = /["“]([^"”]+)["”]|(\S+)/g, m;
    while ((m = re.exec(q))) {
      var t = (m[1] != null ? m[1] : m[2] || "").trim();
      if (t) out.push(t);
    }
    return out;
  }
  function highlight(text, terms) {
    text = text == null ? "" : String(text);
    if (!terms || !terms.length) return esc(text);
    var pats = terms.slice().sort(function (a, b) { return b.length - a.length; }).map(escRe).filter(Boolean);
    if (!pats.length) return esc(text);
    var rx;
    try { rx = new RegExp(pats.join("|"), "gi"); } catch (e) { return esc(text); }
    var out = "", last = 0, m, guard = 0;
    while ((m = rx.exec(text)) && guard++ < 8000) {
      if (!m[0].length) { rx.lastIndex++; continue; }
      out += esc(text.slice(last, m.index)) + "<mark>" + esc(m[0]) + "</mark>";
      last = m.index + m[0].length;
    }
    out += esc(text.slice(last));
    return out;
  }
  // 服务端命中：hl 为 snippet 内 [offset, length]
  function hlSnippet(snippet, hl) {
    var s = String(snippet == null ? "" : snippet);
    var ranges = (Array.isArray(hl) ? hl : []).map(function (r) {
      return [Math.max(0, (r && r[0]) | 0), Math.max(0, (r && r[1]) | 0)];
    }).filter(function (r) { return r[1] > 0 && r[0] < s.length; }).sort(function (a, b) { return a[0] - b[0]; });
    var out = "", pos = 0;
    for (var i = 0; i < ranges.length; i++) {
      var o = ranges[i][0], end = Math.min(s.length, o + ranges[i][1]);
      if (o < pos) continue;
      out += esc(s.slice(pos, o)) + "<mark>" + esc(s.slice(o, end)) + "</mark>";
      pos = end;
    }
    out += esc(s.slice(pos));
    return out;
  }
  function snippetHtml(text, terms) {
    var s = String(text == null ? "" : text);
    var low = s.toLowerCase(), idx = -1;
    for (var i = 0; i < terms.length; i++) {
      var k = low.indexOf(terms[i].toLowerCase());
      if (k >= 0 && (idx < 0 || k < idx)) idx = k;
    }
    if (idx < 0) idx = 0;
    var start = Math.max(0, idx - 36), end = Math.min(s.length, idx + 84);
    return (start > 0 ? "…" : "") + highlight(s.slice(start, end), terms) + (end < s.length ? "…" : "");
  }

  // ---------- 路由 ----------
  function parseHash() {
    var h = location.hash || "#/";
    if (h.charAt(0) === "#") h = h.slice(1);
    if (!h) h = "/";
    var qi = h.indexOf("?");
    var path = qi >= 0 ? h.slice(0, qi) : h;
    var query = {};
    if (qi >= 0) {
      new URLSearchParams(h.slice(qi + 1)).forEach(function (v, k) { query[k] = v; });
    }
    if (path.charAt(0) !== "/") path = "/" + path;
    var raw = path.split("/").filter(Boolean), seg;
    try { seg = raw.map(decodeURIComponent); } catch (e) { seg = raw; }
    if (!seg.length) return { name: "home", params: {}, query: query };
    var head = seg[0];
    if (head === "catalog") return { name: "catalog", params: {}, query: query };
    if (head === "book") return { name: "book", params: { bookId: seg[1] || "" }, query: query };
    if (head === "read") {
      var b = seg.length > 2 ? parseInt(seg[2], 10) : null;
      return { name: "read", params: { textId: seg[1] || "", block: isFinite(b) && b != null ? b : null }, query: query };
    }
    if (head === "search") return { name: "search", params: {}, query: query };
    if (head === "compare") {
      var cu = seg.length > 2 ? parseInt(seg[2], 10) : 1;
      if (!isFinite(cu) || cu < 1) cu = 1;
      return { name: "compare", params: { bookId: seg[1] || "", unit: cu }, query: query };
    }
    return { name: "notfound", params: {}, query: query, path: path };
  }
  function buildHash(path, query) {
    var qs = new URLSearchParams();
    Object.keys(query || {}).forEach(function (k) {
      var v = query[k];
      if (v !== undefined && v !== null && v !== "") qs.set(k, v);
    });
    var s = qs.toString();
    return "#" + path + (s ? "?" + s : "");
  }

  // ---------- 全局状态 ----------
  var store = reactive({
    route: parseHash(),
    catalogStatus: "idle", // idle | loading | ok | error
    catalogError: "",
    catalog: null,
  });
  function syncRoute() {
    var n = parseHash();
    store.route.name = n.name;
    store.route.params = n.params || {};
    store.route.query = n.query || {};
    if (n.path != null) store.route.path = n.path; else delete store.route.path;
  }
  function navigate(hash, replace) {
    if (replace) {
      if (location.hash !== hash) history.replaceState(null, "", hash);
      syncRoute();
    } else if (location.hash !== hash) {
      location.hash = hash;
    } else {
      syncRoute();
    }
  }
  window.addEventListener("hashchange", syncRoute);

  var catPromise = null;
  function ensureCatalog(force) {
    if (store.catalog && !force) return Promise.resolve(store.catalog);
    if (catPromise && !force) return catPromise;
    if (force) { catPromise = null; store.catalog = null; }
    store.catalogStatus = "loading";
    store.catalogError = "";
    catPromise = Data.loadCatalog().then(function (d) {
      store.catalog = Vue.markRaw(d);
      store.catalogStatus = "ok";
      return d;
    }).catch(function (e) {
      store.catalogStatus = "error";
      store.catalogError = e && e.message ? e.message : String(e);
      catPromise = null;
      throw e;
    });
    return catPromise;
  }

  // ---------- 偏好与繁简 ----------
  var PREF_KEY = "classics.prefs";
  var savedPrefs = Data.readJSON(PREF_KEY, {});
  if (!savedPrefs || typeof savedPrefs !== "object") savedPrefs = {};
  var prefs = reactive({
    simp: !!savedPrefs.simp,
    fs: clampN(Number(savedPrefs.fs) || 18, 13, 30),
    lh: clampN(Number(savedPrefs.lh) || 1.9, 1.3, 2.8),
    tocOpen: savedPrefs.tocOpen !== false,
    zhu: savedPrefs.zhu !== false,
    dark: !!savedPrefs.dark,
    w: clampN(Number(savedPrefs.w) || 780, 560, 1100),
    cw: clampN(Number(savedPrefs.cw) || 0, 0, 1920), // 对读页版心（两栏总宽），0 = 不限
    serif: savedPrefs.serif !== false,
    dict: savedPrefs.dict !== false,
    classical: !!savedPrefs.classical,
  });
  var OPENCC = window.OpenCC, toSimp = null;
  if (OPENCC && OPENCC.Converter) {
    try { toSimp = OPENCC.Converter({ from: "t", to: "cn" }); } catch (e) { toSimp = null; }
  }
  if (prefs.simp && !toSimp) prefs.simp = false;
  var simpOn = computed(function () { return !!(toSimp && prefs.simp); });
  watch(prefs, function () {
    Data.writeJSON(PREF_KEY, { simp: !!prefs.simp, fs: prefs.fs, lh: prefs.lh, tocOpen: !!prefs.tocOpen, zhu: !!prefs.zhu, dark: !!prefs.dark, w: prefs.w, cw: prefs.cw || 0, serif: !!prefs.serif, dict: !!prefs.dict, classical: !!prefs.classical });
  }, { deep: true });
  watch(function () { return prefs.simp; }, function (v) { if (v && !toSimp) prefs.simp = false; });
  watch(function () { return prefs.dark; }, function (v) {
    try { document.documentElement.classList.toggle("dark", !!v); } catch (e) {}
  }, { immediate: true });

  function d(s) {
    if (s == null) return "";
    s = String(s);
    return simpOn.value ? toSimp(s) : s;
  }
  function licenseLabel(c) { return LIC_LABEL[c] || c || "未记许可"; }
  function langName(c) { return LANG_LABEL[c] || c || "未记"; }
  function streamLabel(id) {
    var c = store.catalog;
    if (c && c.streamTitle && c.streamTitle[id]) return c.streamTitle[id];
    return STREAM_NAME[id] || id || "";
  }
  function langCounts(catalog) {
    if (!catalog) return [];
    var m = {};
    (catalog.texts || []).forEach(function (t) { if (t.lang) m[t.lang] = (m[t.lang] || 0) + 1; });
    return Object.keys(m).map(function (k) { return { code: k, count: m[k] }; }).sort(function (a, b) { return b.count - a.count || coll(a.code, b.code); });
  }
  function licenseCounts(catalog) {
    if (!catalog) return [];
    var m = {};
    (catalog.texts || []).forEach(function (t) { var k = t.licenseClass || "pd"; m[k] = (m[k] || 0) + 1; });
    return Data.LIC_ORDER.filter(function (k) { return m[k]; }).map(function (k) { return { code: k, count: m[k] }; });
  }
  function loadCompareIndexInto(target) {
    if (!Cmp || !Cmp.loadIndex) { target.value = { books: {} }; return; }
    Cmp.loadIndex().then(function (idx) { target.value = idx || { books: {} }; })
      .catch(function () { target.value = { books: {} }; });
  }

  // ============================================================
  // 首页
  // ============================================================
  var HomeView = {
    name: "view-home",
    template: "#tpl-home",
    props: { route: Object },
    setup: function () {
      var q = ref("");
      var qin = ref(null);
      var catalog = computed(function () { return store.catalog; });
      var catStatus = computed(function () { return store.catalogStatus; });
      var catError = computed(function () { return store.catalogError; });
      var stats = computed(function () {
        var c = store.catalog;
        return (c && c.stats) || { streams: 0, books: 0, texts: 0, chars: 0, words: 0 };
      });
      var recent = ref(Data.getRecent());
      var matches = computed(function () {
        return Data.searchLocal(store.catalog, q.value, { conv: simpOn.value ? toSimp : null, limitBook: 12, limitText: 12 });
      });
      var langs = computed(function () { return langCounts(store.catalog); });
      var licenses = computed(function () { return licenseCounts(store.catalog); });

      function clearQ() { q.value = ""; }
      function onSubmit() {
        var term = q.value.trim();
        if (!term) { if (qin.value) qin.value.focus(); return; }
        navigate(buildHash("/search", { q: term }));
      }
      function reload() { ensureCatalog(true).catch(function () {}); }
      function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        var editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (e.key === "/" && !editing) {
          e.preventDefault();
          if (qin.value) qin.value.focus();
        } else if (e.key === "Escape") {
          if (q.value) { q.value = ""; e.preventDefault(); }
        }
      }
      onMounted(function () {
        window.addEventListener("keydown", onKey);
        ensureCatalog().catch(function () {});
      });
      onBeforeUnmount(function () { window.removeEventListener("keydown", onKey); });

      return {
        q: q, qin: qin, catalog: catalog, catStatus: catStatus, catError: catError, stats: stats,
        recent: recent, matches: matches, langs: langs, licenses: licenses,
        clearQ: clearQ, onSubmit: onSubmit, reload: reload, d: d, fmtNum: fmtNum, enc: enc,
        langName: langName, licenseLabel: licenseLabel, streamLabel: streamLabel,
      };
    },
  };

  // ============================================================
  // 目录页（筛选 / 排序 / 分页，状态写入 URL）
  // ============================================================
  var CatalogView = {
    name: "view-catalog",
    template: "#tpl-catalog",
    props: { route: Object },
    setup: function (props) {
      var qin = ref(null);
      var PAGE_SIZE = 50;
      var compareIndex = ref(null);
      var catalog = computed(function () { return store.catalog; });
      var catStatus = computed(function () { return store.catalogStatus; });
      var catError = computed(function () { return store.catalogError; });
      var fq = computed(function () { return props.route.query.q || ""; });
      var stream = computed(function () { return props.route.query.stream || ""; });
      var lang = computed(function () { return props.route.query.lang || ""; });
      var lc = computed(function () { return props.route.query.lc || ""; });
      var src = computed(function () { return props.route.query.src || ""; });
      var sort = computed(function () {
        var s = props.route.query.sort || "era";
        return ["era", "title", "stream", "texts", "chars", "langs", "lc"].indexOf(s) >= 0 ? s : "era";
      });
      var dir = computed(function () { return props.route.query.dir === "desc" ? "desc" : "asc"; });
      var page = computed(function () { var p = parseInt(props.route.query.page, 10); return isFinite(p) && p > 0 ? p : 1; });

      var langs = computed(function () { return langCounts(store.catalog); });
      var licenses = computed(function () { return licenseCounts(store.catalog); });
      var sourceList = computed(function () {
        var c = store.catalog; if (!c) return [];
        var s = {};
        c.texts.forEach(function (t) { if (t.source) s[t.source] = 1; });
        return Object.keys(s).sort(coll);
      });

      function lcRank(arr) {
        var best = 99;
        (arr || []).forEach(function (k) { var i = Data.LIC_ORDER.indexOf(k); if (i >= 0 && i < best) best = i; });
        return best;
      }
      var rows = computed(function () {
        var c = store.catalog;
        if (!c) return [];
        var toks = fq.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        var cv = simpOn.value ? toSimp : null;
        var st = stream.value, lg = lang.value, lcv = lc.value, srv = src.value;
        var out = [];
        for (var i = 0; i < c.books.length; i++) {
          var b = c.books[i];
          if (st && b.stream !== st) continue;
          if (lg && b._langs.indexOf(lg) < 0) continue;
          if (lcv && b._licenseClasses.indexOf(lcv) < 0) continue;
          if (srv && b._sources.indexOf(srv) < 0) continue;
          if (toks.length) {
            var hay = Data.entryHay(b, cv), ok = true;
            for (var k = 0; k < toks.length; k++) { if (hay.indexOf(toks[k]) < 0) { ok = false; break; } }
            if (!ok) continue;
          }
          out.push(b);
        }
        var s = sort.value, mul = dir.value === "desc" ? -1 : 1;
        out.sort(function (a, b) {
          var r;
          if (s === "era") {
            // 缺年代的一律排在末尾，不随升降序翻转
            var an = a.year == null, bn = b.year == null;
            if (an !== bn) return an ? 1 : -1;
            if (!an && a.year !== b.year) return (a.year - b.year) * mul;
            r = coll(a.yearText || a.era || "", b.yearText || b.era || "");
            if (r === 0) r = coll(a.title, b.title) || coll(a.id, b.id);
            return r;
          }
          if (s === "chars") r = (a._chars || 0) - (b._chars || 0);
          else if (s === "texts") r = (a._textCount || 0) - (b._textCount || 0);
          else if (s === "langs") r = (a._langs.length - b._langs.length) || coll(a._langs.join(","), b._langs.join(","));
          else if (s === "lc") r = lcRank(a._licenseClasses) - lcRank(b._licenseClasses);
          else if (s === "stream") r = coll(a.stream, b.stream);
          else r = coll(a.title, b.title);
          if (r === 0) r = coll(a.title, b.title) || coll(a.id, b.id);
          return r * mul;
        });
        return out;
      });
      var pages = computed(function () { return Math.max(1, Math.ceil(rows.value.length / PAGE_SIZE)); });
      var curPage = computed(function () { return Math.min(page.value, pages.value); });
      var pageRows = computed(function () {
        var start = (curPage.value - 1) * PAGE_SIZE;
        return rows.value.slice(start, start + PAGE_SIZE);
      });
      var pageNums = computed(function () {
        var total = pages.value, cur = curPage.value, out = [];
        if (total <= 9) { for (var i = 1; i <= total; i++) out.push(i); return out; }
        out.push(1);
        var a = Math.max(2, cur - 2), b = Math.min(total - 1, cur + 2);
        if (a > 2) out.push("…");
        for (var j = a; j <= b; j++) out.push(j);
        if (b < total - 1) out.push("…");
        out.push(total);
        return out;
      });
      var hasFilter = computed(function () {
        return !!(fq.value.trim() || stream.value || lang.value || lc.value || src.value);
      });

      function setFilter(k, v) {
        var qy = Object.assign({}, props.route.query);
        if (v === "" || v == null) delete qy[k]; else qy[k] = v;
        if (k !== "page") delete qy.page;
        if (k === "sort" && qy.sort === "era") delete qy.sort;
        if (k === "dir" && qy.dir === "asc") delete qy.dir;
        navigate(buildHash("/catalog", qy), true);
      }
      function setSort(s) {
        if (sort.value === s) setFilter("dir", dir.value === "asc" ? "desc" : "asc");
        else setFilter("sort", s);
      }
      function toggleDir() { setFilter("dir", dir.value === "asc" ? "desc" : ""); }
      function goPage(p) {
        p = clampN(p | 0, 1, pages.value);
        if (p === curPage.value) return;
        setFilter("page", p === 1 ? "" : String(p));
      }
      function resetAll() { navigate("#/catalog", true); }
      function reload() { ensureCatalog(true).catch(function () {}); }
      function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        var editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (e.key === "/" && !editing) { e.preventDefault(); if (qin.value) qin.value.focus(); }
        else if (e.key === "Escape") { if (fq.value) setFilter("q", ""); }
      }
      onMounted(function () {
        window.addEventListener("keydown", onKey);
        ensureCatalog().catch(function () {});
        loadCompareIndexInto(compareIndex);
      });
      onBeforeUnmount(function () { window.removeEventListener("keydown", onKey); });

      return {
        qin: qin, catalog: catalog, catStatus: catStatus, catError: catError, fq: fq,
        stream: stream, lang: lang, lc: lc, src: src, sort: sort, dir: dir,
        langs: langs, licenses: licenses, sourceList: sourceList, compareIndex: compareIndex,
        rows: rows, pages: pages, curPage: curPage, pageRows: pageRows, pageNums: pageNums, hasFilter: hasFilter,
        setFilter: setFilter, setSort: setSort, toggleDir: toggleDir, goPage: goPage, resetAll: resetAll, reload: reload,
        d: d, fmtNum: fmtNum, enc: enc, langName: langName, licenseLabel: licenseLabel, streamLabel: streamLabel,
      };
    },
  };

  // ============================================================
  // 书目页
  // ============================================================
  var BookView = {
    name: "view-book",
    template: "#tpl-book",
    props: { route: Object },
    setup: function (props) {
      var catalog = computed(function () { return store.catalog; });
      var catStatus = computed(function () { return store.catalogStatus; });
      var bookId = computed(function () { return props.route.params.bookId || ""; });
      var book = computed(function () {
        var c = store.catalog;
        if (!c || !c.bookById) return null;
        return c.bookById.get(bookId.value) || null;
      });
      var texts = computed(function () {
        var b = book.value;
        if (!b) return [];
        return b._textObjs || [];
      });
      var compareIndex = ref(null);
      var compareInfo = computed(function () {
        var idx = compareIndex.value;
        return idx && idx.books && idx.books[bookId.value] ? idx.books[bookId.value] : null;
      });
      function reload() { ensureCatalog(true).catch(function () {}); }
      onMounted(function () {
        ensureCatalog().catch(function () {});
        loadCompareIndexInto(compareIndex);
      });
      return {
        catalog: catalog, catStatus: catStatus, bookId: bookId, book: book, texts: texts,
        compareInfo: compareInfo,
        reload: reload, d: d, fmtNum: fmtNum, enc: enc, langName: langName, licenseLabel: licenseLabel,
        streamLabel: streamLabel, LIC_NOTE: LIC_NOTE,
      };
    },
  };

  // ============================================================
  // 阅读器
  // ============================================================
  var ReadView = {
    name: "view-read",
    template: "#tpl-read",
    props: { route: Object },
    setup: function (props) {
      var textId = props.route.params.textId || "";
      var qin = ref(null);
      var bodyEl = ref(null);
      var chromeEl = ref(null);
      var lookOpen = ref(false);
      var helpOpen = ref(false);
      var tocQ = ref("");
      var narrow = ref(typeof window !== "undefined" && window.innerWidth <= 900);
      var loading = ref(true);
      var err = ref("");
      var meta = ref(null);
      var blockMap = reactive({});
      var partLoaded = reactive({});
      var partsState = reactive({});
      var partErr = reactive({});
      var curBlock = ref(0);
      var flashBlock = ref(-1);
      var tocDrawer = ref(false);
      var initialQ = (props.route.query.q || "").trim();
      var sOpen = ref(!!initialQ);
      var sq = ref(initialQ);
      var apiState = ref("idle");
      var apiErr = ref("");
      var apiRes = ref({ total: 0, took_ms: 0, truncated: false, hits: [] });

      var pending = {};
      var apiToken = 0, flashTimer = 0, progTimer = 0, apiTimer = 0, lockUntil = 0, scrollRaf = false, destroyed = false;

      // ----- 书目信息 -----
      var info = computed(function () {
        var c = store.catalog;
        var t = c && c.textById ? c.textById.get(textId) : null;
        if (t) {
          return {
            title: t.title || "", book: t.book || "", bookId: t.bookId || "", author: t.author || "",
            edition: t.edition || "", source: t.source || "", url: t.url || "", license: t.license || "",
            licenseClass: t.licenseClass || "pd", lang: t.lang || "",
          };
        }
        return { title: "", book: "", bookId: "", author: "", edition: "", source: "", url: "", license: "", licenseClass: "pd", lang: "" };
      });
      var bookId = computed(function () { return info.value.bookId || ""; });

      // ----- 分片区间 -----
      var ranges = computed(function () {
        var m = meta.value;
        if (!m) return [];
        var parts = m.parts;
        var start = 0;
        return parts.map(function (p, idx) {
          var count = Number(p.blocks) || 0;
          var r = { no: idx + 1, start: start, count: count, file: p.file || ("p" + String(idx + 1).padStart(3, "0") + ".json.gz") };
          start += count;
          return r;
        });
      });
      var partsTotal = computed(function () { return ranges.value.length; });
      function partRangeOf(no) { return ranges.value[no - 1] || null; }
      function partOfIndex(i) {
        var rs = ranges.value;
        for (var k = 0; k < rs.length; k++) {
          var r = rs[k];
          if (i >= r.start && i < r.start + (r.count || 0)) return r.no;
        }
        return rs.length ? rs[rs.length - 1].no : 1;
      }
      var sections = computed(function () {
        var m = meta.value;
        return m && Array.isArray(m.sections) ? m.sections : [];
      });
      var tocList = computed(function () {
        var q = tocQ.value.trim().toLowerCase();
        if (!q) return sections.value;
        var conv = simpOn.value ? toSimp : null;
        return sections.value.filter(function (s) {
          var raw = String((s && s.x) || "");
          var a = raw.toLowerCase();
          if (a.indexOf(q) >= 0) return true;
          if (!conv) return false;
          try { return conv(raw).toLowerCase().indexOf(q) >= 0; } catch (e) { return false; }
        });
      });
      var curSection = computed(function () {
        var ss = sections.value, cur = curBlock.value, ans = "";
        for (var k = 0; k < ss.length; k++) {
          var b = Number(ss[k] && ss[k].block);
          if (isFinite(b) && b <= cur) ans = String(ss[k].x || "");
          else if (isFinite(b) && b > cur) break;
        }
        return ans;
      });
      var progress = computed(function () {
        var m = meta.value;
        if (!m || !m.blocks) return 0;
        var last = Math.max(1, m.blocks - 1);
        return Math.round(clampN(curBlock.value / last, 0, 1) * 1000) / 10;
      });
      var tocLabel = computed(function () {
        if (narrow.value) return "目录";
        return prefs.tocOpen ? "收起目录" : "展开目录";
      });
      function chromeH() { var el = chromeEl.value; return el ? el.offsetHeight : 46; }
      function headOff() { return 56 + chromeH() + 12; }
      function toggleToc() {
        if (narrow.value) tocDrawer.value = true;
        else prefs.tocOpen = !prefs.tocOpen;
      }
      function onResize() { narrow.value = window.innerWidth <= 900; }
      var loadedCount = computed(function () {
        var n = 0;
        ranges.value.forEach(function (r) { if (partLoaded[r.no]) n += r.count; });
        return n;
      });
      var allLoaded = computed(function () {
        var rs = ranges.value;
        if (!rs.length) return false;
        for (var i = 0; i < rs.length; i++) if (!partLoaded[rs[i].no]) return false;
        return true;
      });
      var curPart = computed(function () { return meta.value ? partOfIndex(curBlock.value) : 0; });
      var partErrs = computed(function () {
        var out = [];
        Object.keys(partErr).forEach(function (k) { if (partErr[k]) out.push(partErr[k]); });
        return out;
      });

      function partErrText(no, r, e) {
        var msg = e && e.message ? e.message : String(e);
        return "分片 " + no + "（" + r.file + "）：" + msg;
      }
      async function ensurePart(no) {
        if (!meta.value || partLoaded[no]) return;
        var r = partRangeOf(no);
        if (!r) throw new Error("分片 " + no + " 不存在");
        if (pending[no]) return pending[no];
        partsState[no] = "loading";
        delete partErr[no];
        pending[no] = (async function () {
          try {
            var json = await Data.loadPart(textId, r.file);
            var bl = Array.isArray(json.blocks) ? json.blocks : [];
            var n = r.count ? Math.min(bl.length, r.count) : bl.length;
            for (var k = 0; k < n; k++) blockMap[r.start + k] = bl[k];
            partLoaded[no] = true;
            partsState[no] = "ok";
          } catch (e) {
            partsState[no] = "err";
            partErr[no] = partErrText(no, r, e);
            throw e;
          } finally {
            delete pending[no];
          }
        })();
        return pending[no];
      }

      var items = computed(function () {
        var out = [];
        var rs = ranges.value;
        for (var a = 0; a < rs.length; a++) {
          var r = rs[a];
          if (!partLoaded[r.no]) continue;
          for (var k = 0; k < r.count; k++) {
            var b = blockMap[r.start + k];
            if (b) out.push({ i: r.start + k, b: b });
          }
        }
        return out;
      });

      // ----- 渲染与高亮 -----
      var sqTerms = computed(function () { return parseTerms(sq.value); });
      var sqKey = computed(function () { return sqTerms.value.join("\u0001").toLowerCase(); });
      var htmlCache = new WeakMap(), htmlCacheKey = "";
      function blockHtml(b) {
        var key = (simpOn.value ? "s" : "t") + "|" + sqKey.value;
        if (key !== htmlCacheKey) { htmlCache = new WeakMap(); htmlCacheKey = key; }
        var h = htmlCache.get(b);
        if (h == null) {
          var raw = b && b.x != null ? String(b.x) : "";
          var text = simpOn.value ? toSimp(raw) : raw;
          h = highlight(text, sqTerms.value);
          htmlCache.set(b, h);
        }
        return h;
      }
      function clampLv(lv) { var n = Number(lv); return isFinite(n) ? clampN(n | 0, 1, 6) : 2; }
      function tagOf(b) {
        var t = b && b.t;
        if (t === "h") return "h" + clampLv(b.lv);
        if (t === "q") return "blockquote";
        if (t === "p") return "p";
        return "div";
      }

      // ----- 文内检索 -----
      var localHits = computed(function () {
        var terms = sqTerms.value;
        if (!terms.length) return { list: [], count: 0 };
        var lowTerms = terms.map(function (t) { return t.toLowerCase(); });
        var list = [], count = 0, simp = simpOn.value;
        var arr = items.value;
        for (var i = 0; i < arr.length; i++) {
          var raw = arr[i].b && arr[i].b.x != null ? String(arr[i].b.x) : "";
          var hay = simp ? toSimp(raw) : raw;
          var low = hay.toLowerCase(), ok = true;
          for (var k = 0; k < lowTerms.length; k++) {
            if (low.indexOf(lowTerms[k]) < 0) { ok = false; break; }
          }
          if (!ok) continue;
          count++;
          if (list.length < 100) list.push({ i: arr[i].i, html: snippetHtml(hay, terms) });
        }
        return { list: list, count: count };
      });

      function runApi(term) {
        var my = ++apiToken;
        apiState.value = "loading";
        apiErr.value = "";
        Data.search({ q: term, book: bookId.value || undefined, limit: 50 }).then(function (r) {
          if (my !== apiToken || destroyed) return;
          apiRes.value = r;
          apiState.value = "ok";
        }).catch(function (e) {
          if (my !== apiToken || destroyed) return;
          apiErr.value = e && e.message ? e.message : String(e);
          apiState.value = "err";
        });
      }
      watch(sq, function () {
        clearTimeout(apiTimer);
        var term = sq.value.trim();
        if (!term) { apiToken++; apiState.value = "idle"; apiErr.value = ""; return; }
        apiTimer = setTimeout(function () { runApi(term); }, 380);
      });

      // ----- 滚动 / 进度 -----
      function scrollToBlock(i, mode) {
        var el = document.getElementById("blk-" + i);
        if (!el) return;
        var rect = el.getBoundingClientRect();
        var head = headOff();
        if (mode === "nearest") {
          if (rect.top >= head && rect.bottom <= window.innerHeight - 24) return;
          mode = "edge";
        }
        var off;
        if (mode === "start") off = head + 8;
        else if (mode === "center") off = Math.max(head, (window.innerHeight - Math.min(rect.height, window.innerHeight - head - 60)) / 2);
        else off = Math.max(head, window.innerHeight * 0.28);
        var y = Math.max(0, rect.top + window.scrollY - off);
        lockUntil = Date.now() + 280;
        window.scrollTo(0, y);
      }
      function triggerFlash(i) {
        flashBlock.value = i;
        clearTimeout(flashTimer);
        flashTimer = setTimeout(function () { if (flashBlock.value === i) flashBlock.value = -1; }, 1600);
      }
      function saveProgressNow() {
        if (!textId || !meta.value) return;
        clearTimeout(progTimer);
        try { Data.setProgress(textId, curBlock.value); } catch (e) {}
        Data.touchRecent({ textId: textId, block: curBlock.value, title: info.value.title || textId, book: info.value.book || "" });
      }
      function saveProgressSoon() {
        clearTimeout(progTimer);
        progTimer = setTimeout(saveProgressNow, 350);
      }
      watch(info, function () { if (meta.value) saveProgressNow(); });

      async function jumpTo(i, flash, mode) {
        tocDrawer.value = false;
        if (!meta.value) return;
        i = clampN(i | 0, 0, Math.max(0, meta.value.blocks - 1));
        try { await ensurePart(partOfIndex(i)); } catch (e) {}
        curBlock.value = i;
        await nextTick();
        scrollToBlock(i, mode || (flash ? "center" : "start"));
        if (flash) triggerFlash(i);
        saveProgressNow();
      }
      async function moveCur(delta) {
        if (!meta.value) return;
        var target = clampN(curBlock.value + delta, 0, Math.max(0, meta.value.blocks - 1));
        if (target === curBlock.value) return;
        await jumpTo(target, false, "nearest");
      }
      async function jumpPart(dir) {
        if (!meta.value) return;
        var p = partOfIndex(curBlock.value) + dir;
        if (p < 1 || p > partsTotal.value) return;
        var r = partRangeOf(p);
        if (r) await jumpTo(r.start, true, "start");
      }
      function openSearch() {
        sOpen.value = true;
        nextTick(function () { if (qin.value) qin.value.focus(); });
      }
      function closeSearch() { sOpen.value = false; }
      function openHit(h) {
        if (!h) return;
        if (h.textId === textId) jumpTo(h.block, true, "center");
        else navigate("#/read/" + h.textId + "/" + ((h.block | 0)) + "?q=" + enc(sq.value.trim()));
      }
      function bumpFs(delta) { prefs.fs = clampN(prefs.fs + delta, 13, 30); }
      function bumpLh(delta) { prefs.lh = Math.round(clampN(prefs.lh + delta * 0.1, 1.3, 2.8) * 10) / 10; }
      function bumpW(delta) { prefs.w = clampN(prefs.w + delta, 560, 1100); }
      function resetLook() { prefs.fs = 18; prefs.lh = 1.9; prefs.w = 780; prefs.serif = true; }

      // ----- 朗读：从当前块开始连续朗读，播完自动下一块 -----
      var ttsEl = ref(null);
      var ttsOpen = ref(false);
      var speakIdx = ref(0);
      var ttsBusy = ref(false);
      var ttsInfo = reactive({ state: "idle", msg: "", frac: 0, notes: 0, subs: [], skipped: null });
      var ttsCtl = null;

      function isAncientText() {
        var s = [info.value.title, info.value.edition, info.value.source, info.value.book].join(" ");
        return /帛書|帛书|楚簡|楚简|漢簡|汉简|簡帛|简帛|出土|馬王堆|马王堆/.test(s);
      }
      function readTextOf(i) {
        var b = blockMap[i];
        var raw = b && b.x != null ? String(b.x) : "";
        var rd = isAncientText() ? readAncientText(raw) : { text: raw, notes: 0 };
        var res = applyReadings(rd.text);
        ttsInfo.notes = rd.notes;
        ttsInfo.subs = res.subs;
        return res.text;
      }
      function ensureTts() {
        if (ttsCtl) return Promise.resolve(ttsCtl);
        return loadTTS().then(function (TTS) {
          if (!TTS) { ttsInfo.msg = "朗读引擎载入失败"; return null; }
          var el = ttsEl.value;
          if (!el) return null;
          ttsCtl = TTS.mount(el, {
            getText: function () { return Promise.resolve(readTextOf(speakIdx.value)); },
            label: "朗读本块",
            onState: function (s, msg) {
              ttsInfo.state = s;
              ttsInfo.msg = msg || "";
              ttsBusy.value = (s === "speaking" || s === "loading");
            },
            onProgress: function (p) { ttsInfo.frac = p.fraction || 0; },
            onSkip: function (st) { ttsInfo.skipped = st; },
            onError: function (m) { ttsInfo.msg = m; },
            onDone: function () { advanceSpeak(); },
          });
          return ttsCtl;
        });
      }
      function startSpeak() {
        if (!ttsCtl) return;
        try { ttsCtl.stop(); } catch (e) {}
        window.setTimeout(function () { try { ttsCtl.start(); } catch (e) {} }, 0);
      }
      function advanceSpeak() {
        var next = speakIdx.value + 1;
        if (!meta.value || next > meta.value.blocks - 1) { ttsBusy.value = false; ttsInfo.msg = "已读到末尾"; return; }
        speakIdx.value = next;
        ensurePart(partOfIndex(next)).then(function () {
          curBlock.value = next;
          saveProgressSoon();
          nextTick(function () { scrollToBlock(next, "nearest"); });
          startSpeak();
        }).catch(function () { ttsBusy.value = false; });
      }
      function speakFromCurrent() {
        speakIdx.value = curBlock.value;
        ttsOpen.value = true;
        ttsInfo.skipped = null;
        nextTick(function () {
          ensureTts().then(function (c) { if (c) startSpeak(); });
        });
      }
      function closeTts() {
        if (ttsCtl) {
          try { ttsCtl.stop(); } catch (e) {}
          try { ttsCtl.destroy(); } catch (e) {}
          ttsCtl = null;
        }
        ttsBusy.value = false;
        ttsOpen.value = false;
      }
      function toggleTts() { if (ttsOpen.value) closeTts(); else speakFromCurrent(); }

      watch(curBlock, function () {
        nextTick(function () {
          var toc = document.querySelector(".reader .toc");
          if (!toc) return;
          var on = toc.querySelector(".toc-item.on");
          if (!on) return;
          var t = on.offsetTop, h = on.offsetHeight, st = toc.scrollTop, ch = toc.clientHeight;
          if (t < st + 48) toc.scrollTop = Math.max(0, t - 48);
          else if (t + h > st + ch - 48) toc.scrollTop = t + h - ch + 48;
        });
      });

      function onScroll() {
        if (scrollRaf) return;
        scrollRaf = true;
        requestAnimationFrame(function () {
          scrollRaf = false;
          if (destroyed || Date.now() < lockUntil || !meta.value) return;
          var root = bodyEl.value;
          if (!root) return;
          var els = root.querySelectorAll("[data-block]");
          if (!els.length) return;
          var lo = 0, hi = els.length - 1, ans = 0;
          var line = headOff() + 30;
          while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (els[mid].getBoundingClientRect().top <= line) { ans = mid; lo = mid + 1; } else hi = mid - 1;
          }
          var i = parseInt(els[ans].getAttribute("data-block"), 10);
          if (isFinite(i) && i !== curBlock.value) {
            curBlock.value = i;
            saveProgressSoon();
          }
        });
      }

      function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        var editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (e.key === "Escape") {
          if (editing) { if (t.blur) t.blur(); }
          else if (sOpen.value) closeSearch();
          else if (lookOpen.value || helpOpen.value) { lookOpen.value = false; helpOpen.value = false; }
          else if (tocDrawer.value) tocDrawer.value = false;
          return;
        }
        if (editing) return;
        if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); moveCur(1); }
        else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); moveCur(-1); }
        else if (e.key === "]") { e.preventDefault(); jumpPart(1); }
        else if (e.key === "[") { e.preventDefault(); jumpPart(-1); }
        else if (e.key === "/") { e.preventDefault(); openSearch(); }
        else if (e.key === "?" || (e.code === "Slash" && e.shiftKey)) { e.preventDefault(); helpOpen.value = !helpOpen.value; lookOpen.value = false; }
        else if (e.key === "d") { e.preventDefault(); prefs.dark = !prefs.dark; }
        else if (e.key === "t") { e.preventDefault(); toggleToc(); }
      }

      function clearObj(o) { Object.keys(o).forEach(function (k) { delete o[k]; }); }

      async function loadAllRemaining() {
        var total = partsTotal.value;
        for (var p = 1; p <= total; p++) {
          if (destroyed) return;
          if (partLoaded[p] || partsState[p] === "err") continue;
          try { await ensurePart(p); } catch (e) {}
          await new Promise(function (r) { setTimeout(r, 0); });
        }
      }
      async function retryParts() {
        clearObj(partErr);
        Object.keys(partsState).forEach(function (k) { if (partsState[k] === "err") delete partsState[k]; });
        await loadAllRemaining();
      }

      async function init() {
        loading.value = true;
        err.value = "";
        try {
          var m = await Data.loadMeta(textId);
          meta.value = m;
          var target = 0;
          var fromRoute = props.route.params.block;
          var savedP = Data.getProgress(textId);
          if (fromRoute != null && isFinite(fromRoute)) target = fromRoute;
          else if (savedP != null) target = savedP;
          target = clampN(target | 0, 0, Math.max(0, (m.blocks || 1) - 1));
          loading.value = false;
          curBlock.value = target;
          await nextTick();
          try { await ensurePart(partOfIndex(target)); } catch (e) {}
          await nextTick();
          scrollToBlock(target, "start");
          saveProgressNow();
          loadAllRemaining();
        } catch (e) {
          loading.value = false;
          meta.value = null;
          err.value = e && e.message ? e.message : String(e);
        }
      }
      function reload() {
        clearObj(blockMap); clearObj(partLoaded); clearObj(partsState); clearObj(partErr);
        pending = {};
        meta.value = null;
        init();
      }

      onMounted(function () {
        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("keydown", onKey);
        window.addEventListener("resize", onResize, { passive: true });
        ensureCatalog().catch(function () {});
        init();
        if (initialQ) {
          apiTimer = setTimeout(function () { if (!destroyed) runApi(initialQ); }, 450);
        }
      });
      onBeforeUnmount(function () {
        destroyed = true;
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("resize", onResize);
        clearTimeout(flashTimer); clearTimeout(progTimer); clearTimeout(apiTimer);
        if (ttsCtl) { try { ttsCtl.stop(); } catch (e) {} try { ttsCtl.destroy(); } catch (e) {} ttsCtl = null; }
        saveProgressNow();
      });

      return {
        textId: textId, qin: qin, bodyEl: bodyEl, loading: loading, err: err, meta: meta,
        items: items, sections: sections, curBlock: curBlock, flashBlock: flashBlock, curPart: curPart,
        partsTotal: partsTotal, partLoaded: partLoaded, allLoaded: allLoaded, loadedCount: loadedCount,
        partErrs: partErrs, tocDrawer: tocDrawer, sOpen: sOpen, sq: sq, sqTerms: sqTerms,
        localHits: localHits, apiState: apiState, apiErr: apiErr, apiRes: apiRes, info: info, bookId: bookId,
        prefs: prefs, hasSimp: !!toSimp,
        blockHtml: blockHtml, tagOf: tagOf, clampLv: clampLv, d: d, fmtNum: fmtNum, licenseLabel: licenseLabel,
        hlSnippet: hlSnippet, jumpTo: jumpTo, jumpPart: jumpPart, openSearch: openSearch, closeSearch: closeSearch,
        openHit: openHit, bumpFs: bumpFs, bumpLh: bumpLh, bumpW: bumpW, resetLook: resetLook,
        retryParts: retryParts, reload: reload,
        chromeEl: chromeEl, lookOpen: lookOpen, helpOpen: helpOpen, tocQ: tocQ, tocList: tocList,
        curSection: curSection, progress: progress, tocLabel: tocLabel, toggleToc: toggleToc,
        ttsEl: ttsEl, ttsOpen: ttsOpen, speakIdx: speakIdx, ttsBusy: ttsBusy, ttsInfo: ttsInfo,
        speakFromCurrent: speakFromCurrent, closeTts: closeTts, toggleTts: toggleTts,
      };
    },
  };

  // ============================================================
  // 全文检索结果页
  // ============================================================
  var SearchView = {
    name: "view-search",
    template: "#tpl-search",
    props: { route: Object },
    setup: function (props) {
      var q = ref("");
      var stream = ref("");
      var lang = ref("");
      var state = ref("idle");
      var res = ref(null);
      var error = ref("");
      var qin = ref(null);
      var token = 0;

      var streams = computed(function () { var c = store.catalog; return c ? c.streams : []; });
      var langs = computed(function () { return langCounts(store.catalog); });

      function runFromRoute() {
        var rq = props.route.query || {};
        var nq = String(rq.q || "").trim();
        var ns = rq.stream || "", nl = rq.lang || "";
        q.value = nq; stream.value = ns; lang.value = nl;
        var my = ++token;
        if (!nq) { state.value = "idle"; res.value = null; error.value = ""; return; }
        state.value = "loading";
        error.value = "";
        Data.search({ q: nq, stream: ns, lang: nl, limit: 50 }).then(function (r) {
          if (my !== token) return;
          res.value = r;
          state.value = "ok";
        }).catch(function (e) {
          if (my !== token) return;
          error.value = e && e.message ? e.message : String(e);
          state.value = "err";
        });
      }
      watch(function () { return props.route.query; }, runFromRoute, { immediate: true });

      function submit() {
        var term = q.value.trim();
        if (!term) { if (qin.value) qin.value.focus(); return; }
        navigate(buildHash("/search", { q: term, stream: stream.value, lang: lang.value }));
      }
      function onFilterChange() { submit(); }
      function retry() { runFromRoute(); }
      function hitHref(h) {
        var term = res.value && res.value.q ? res.value.q : q.value.trim();
        return "#/read/" + h.textId + "/" + ((h.block | 0)) + "?q=" + enc(term);
      }
      var local = computed(function () {
        var c = store.catalog;
        if (!c || !q.value.trim()) return [];
        var r = Data.searchLocal(c, q.value, { conv: simpOn.value ? toSimp : null, limitBook: 20, limitText: 20 });
        var out = [];
        r.books.forEach(function (b) {
          out.push({
            key: "b" + b.id, href: "#/book/" + b.id, title: b.title, sub: b.author || "佚名",
            meta: streamLabel(b.stream) + " · " + (b._textCount || 0) + " 种文本 · " + fmtNum(b._chars) + " 字",
          });
        });
        r.texts.forEach(function (t) {
          out.push({
            key: "t" + t.id, href: "#/read/" + t.id, title: t.title,
            sub: (t.book || "") + (t.edition ? " · " + t.edition : ""),
            meta: (t.source || "来源未记") + " · " + fmtNum(t.chars) + " 字",
          });
        });
        return out;
      });
      function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        var editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (e.key === "/" && !editing) { e.preventDefault(); if (qin.value) qin.value.focus(); }
        else if (e.key === "Escape" && (q.value || editing)) { if (q.value) q.value = ""; if (editing && t.blur) t.blur(); }
      }
      onMounted(function () {
        window.addEventListener("keydown", onKey);
        ensureCatalog().catch(function () {});
      });
      onBeforeUnmount(function () { window.removeEventListener("keydown", onKey); });

      return {
        q: q, stream: stream, lang: lang, state: state, res: res, error: error, qin: qin,
        streams: streams, langs: langs, local: local,
        submit: submit, onFilterChange: onFilterChange, retry: retry, hitHref: hitHref,
        d: d, enc: enc, fmtNum: fmtNum, langName: langName, streamLabel: streamLabel, hlSnippet: hlSnippet,
      };
    },
  };

  // ============================================================
  // 统一对读页（#/compare/<bookId>[/<unit>]）
  // ============================================================
  var CMP_KLABEL = { zhu: "注", shu: "疏", yi: "义", rel: "引" };
  var CMP_ALIGN_LABEL = { marker: "标记对齐", auto: "自动对齐", none: "未对齐" };
  function cmpIsMainK(k) { return !k || k === "jing" || k === "text"; }
  // 出土文献 释文 → 通行字：X（Y）、X〈Y〉 显示为 Y
  function tongxingText(s) {
    return String(s == null ? "" : s)
      .replace(/[^\s（）〔〕〈〉]（([^（）〈〉]{1,4})）/g, "$1")
      .replace(/[^\s（）〔〕〈〉]〈([^〈〉（）]{1,4})〉/g, "$1");
  }
  function cmpCountMarks(entries) {
    var n = 0;
    (entries || []).forEach(function (e) {
      var d = e && e.d;
      if (!d) return;
      for (var i = 0; i < d.length; i++) if (d[i] === 1) n++;
    });
    return n;
  }
  function cmpMarkHtml(x, d) {
    x = x == null ? "" : String(x);
    var n = x.length, out = "", i = 0;
    while (i < n) {
      var isD = i < d.length && d[i] === 1;
      var j = i + 1;
      while (j < n && ((j < d.length && d[j] === 1) === isD)) j++;
      var seg = esc(x.slice(i, j));
      out += isD ? '<mark class="cmp-diff">' + seg + '</mark>' : seg;
      i = j;
    }
    return out;
  }
  function cmpGroupVersions(list, book) {
    var order = book && Array.isArray(book.groups) && book.groups.length ? book.groups.slice() : ["底本", "对读", "注疏", "译文"];
    var map = {}, names = [];
    (list || []).forEach(function (v) {
      if (!v || !v.key) return;
      var g = v.group || v.role || "其他";
      if (!map[g]) { map[g] = []; names.push(g); }
      map[g].push(v);
    });
    var out = [];
    order.forEach(function (g) { if (map[g]) { out.push({ name: g, list: map[g] }); delete map[g]; } });
    names.forEach(function (g) { if (map[g]) { out.push({ name: g, list: map[g] }); delete map[g]; } });
    return out;
  }

  var CompareView = {
    name: "view-compare",
    template: "#tpl-compare",
    props: { route: Object },
    setup: function (props) {
      var tocDrawer = ref(false);
      var tx = ref(false); // 出土文献：false 释文原字，true 通行字
      var lookOpen = ref(false);
      var narrow = ref(typeof window !== "undefined" && window.innerWidth <= 900);
      var bookId = computed(function () { return props.route.params.bookId || ""; });
      var unitN = computed(function () {
        var n = parseInt(props.route.params.unit, 10);
        return isFinite(n) && n > 0 ? n : 1;
      });
      var cmpBook = ref(null);
      var bookState = ref("loading"); // loading | ok | error
      var bookErr = ref("");
      var leftKey = ref("");
      var rightKey = ref("");
      var sides = reactive({
        a: { state: "idle", blocks: null, err: "" },
        b: { state: "idle", blocks: null, err: "" },
      });
      var bookToken = 0, loadToken = 0;

      var hasSimp = !!toSimp;
      var bookMeta = computed(function () {
        var c = store.catalog;
        if (!c || !c.bookById) return null;
        return c.bookById.get(bookId.value) || null;
      });
      var bookTitle = computed(function () {
        var b = cmpBook.value;
        if (b && (b.title || b.book)) return b.title || b.book;
        var m = bookMeta.value;
        return (m && m.title) || bookId.value;
      });
      var versions = computed(function () {
        var b = cmpBook.value;
        return b && Array.isArray(b.versions) ? b.versions : [];
      });
      var units = computed(function () {
        var b = cmpBook.value;
        return b && Array.isArray(b.units) ? b.units : [];
      });
      var unitLabel = computed(function () {
        var b = cmpBook.value;
        return (b && b.unitLabel) || "单元";
      });
      var curUnit = computed(function () {
        var us = units.value, n = unitN.value;
        for (var i = 0; i < us.length; i++) if (us[i].n === n) return us[i];
        return null;
      });
      var curUnitIdx = computed(function () {
        var us = units.value, n = unitN.value;
        for (var i = 0; i < us.length; i++) if (us[i].n === n) return i;
        return -1;
      });
      var hasPrev = computed(function () { return curUnitIdx.value > 0; });
      var hasNext = computed(function () { return curUnitIdx.value >= 0 && curUnitIdx.value < units.value.length - 1; });
      var unitGroups = computed(function () {
        var us = units.value, out = [], map = {};
        us.forEach(function (u) {
          var p = u.part != null ? String(u.part) : "";
          if (!map[p]) { map[p] = { part: p, units: [] }; out.push(map[p]); }
          map[p].units.push(u);
        });
        return out;
      });
      function findVer(key) {
        var vs = versions.value;
        for (var i = 0; i < vs.length; i++) if (vs[i] && vs[i].key === key) return vs[i];
        return null;
      }
      var leftVer = computed(function () { return findVer(leftKey.value); });
      var rightVer = computed(function () { return findVer(rightKey.value); });
      var leftGroups = computed(function () {
        var b = cmpBook.value;
        if (!b) return [];
        var list = versions.value.filter(function (v) { return v && v.key && v.canBase !== false; });
        return cmpGroupVersions(list, b);
      });
      var rightGroups = computed(function () {
        return cmpGroupVersions(versions.value, cmpBook.value);
      });
      var canSwap = computed(function () {
        if (!rightKey.value) return false;
        var rv = rightVer.value;
        return !!(rv && rv.canBase !== false);
      });
      var swapTitle = computed(function () {
        if (!rightKey.value) return "右栏未选择版本，无法互换";
        if (!canSwap.value) return "右栏版本不可作底本（canBase=false），不能换到左栏";
        return "交换左右两栏版本";
      });
      var hasAncient = computed(function () {
        return !!((leftVer.value && leftVer.value.ancient) || (rightVer.value && rightVer.value.ancient));
      });

      function unitHas(u, key) {
        return !!(u && u.refs && key && Object.prototype.hasOwnProperty.call(u.refs, key));
      }
      function unitMissing(u) {
        var lk = leftKey.value, rk = rightKey.value;
        if (!lk && !rk) return false;
        if (lk && !unitHas(u, lk)) return true;
        if (rk && !unitHas(u, rk)) return true;
        return false;
      }
      // 某一侧缺此单元时，给出本单元有内容的其它版本，供一键切换
      function altsFor(side) {
        if (bookState.value !== "ok" || !cmpBook.value) return [];
        var us = units.value, n = unitN.value, u = null, i;
        for (i = 0; i < us.length; i++) if (us[i].n === n) { u = us[i]; break; }
        if (!u) return [];
        var cur = side === "a" ? leftKey.value : rightKey.value;
        var other = side === "a" ? rightKey.value : leftKey.value;
        var out = [];
        for (i = 0; i < versions.value.length; i++) {
          var v = versions.value[i];
          if (!v || !v.key || v.key === cur || v.key === other) continue;
          if (side === "a" && v.canBase === false) continue;
          if (!unitHas(u, v.key)) continue;
          out.push(v);
        }
        return out;
      }

      // ----- 载入 -----
      // 某版本是否收有第 n 单元（n 为空表示不过滤，退回全书默认）
      function keyHasUnit(b, key, n) {
        if (n == null) return true;
        var us = (b && b.units) || [];
        for (var i = 0; i < us.length; i++) {
          if (us[i].n === n) return !!(us[i].refs && key && Object.prototype.hasOwnProperty.call(us[i].refs, key));
        }
        return false;
      }
      // 左栏（底本）候选：底本优先，其次可作底本者，最后任意；同一优先级内取版本表顺序
      function pickLeft(b, n, exclude) {
        var vs = (b && b.versions) || [], i;
        var ok = function (v) { return v && v.key && v.key !== exclude && keyHasUnit(b, v.key, n); };
        for (i = 0; i < vs.length; i++) if (ok(vs[i]) && vs[i].role === "底本" && vs[i].canBase !== false) return vs[i].key;
        for (i = 0; i < vs.length; i++) if (ok(vs[i]) && vs[i].canBase !== false) return vs[i].key;
        for (i = 0; i < vs.length; i++) if (ok(vs[i])) return vs[i].key;
        return "";
      }
      // 右栏（对读 / 译文）候选：对读优先，其次译文，最后任意非左栏版本
      function pickRight(b, n, lk) {
        var vs = (b && b.versions) || [], i, r;
        var roles = ["对读", "译文"];
        var ok = function (v) { return v && v.key && v.key !== lk && keyHasUnit(b, v.key, n); };
        for (r = 0; r < roles.length; r++) {
          for (i = 0; i < vs.length; i++) if (ok(vs[i]) && vs[i].role === roles[r]) return vs[i].key;
        }
        for (i = 0; i < vs.length; i++) if (ok(vs[i])) return vs[i].key;
        return "";
      }
      // 默认版本对必须覆盖当前单元：一书多作品时各单元的版本对不同，按单元取版本；
      // 当前单元无任何版本可收时退回全书默认（此时页面显示「缺此单元」并给出可切换的版本）。
      function initVersions(b) {
        var n = unitN.value;
        var lk = pickLeft(b, n, "") || pickLeft(b, null, "");
        var rk = pickRight(b, n, lk) || pickRight(b, null, lk);
        leftKey.value = lk;
        rightKey.value = rk;
      }
      function resetSides() {
        sides.a = { state: "idle", blocks: null, err: "" };
        sides.b = { state: "idle", blocks: null, err: "" };
      }
      function loadBookData() {
        var id = bookId.value;
        var my = ++bookToken;
        loadToken++;
        cmpBook.value = null;
        bookState.value = "loading";
        bookErr.value = "";
        leftKey.value = "";
        rightKey.value = "";
        resetSides();
        if (!Cmp) { bookState.value = "error"; bookErr.value = "对读数据脚本（classics-compare.js）未载入"; return; }
        if (!id) { bookState.value = "error"; bookErr.value = "缺少书目编号"; return; }
        Cmp.loadBook(id).then(function (b) {
          if (my !== bookToken) return;
          cmpBook.value = b;
          initVersions(b);
          bookState.value = "ok";
        }).catch(function (e) {
          if (my !== bookToken) return;
          bookState.value = "error";
          bookErr.value = e && e.message ? e.message : String(e);
        });
      }
      function loadUnitsNow() {
        var b = cmpBook.value;
        if (!Cmp || !b || bookState.value !== "ok") return;
        var n = unitN.value;
        var unit = null, us = units.value;
        for (var i = 0; i < us.length; i++) if (us[i].n === n) { unit = us[i]; break; }
        var my = ++loadToken;
        if (!unit) {
          sides.a = { state: "nounit", blocks: null, err: "" };
          sides.b = { state: "nounit", blocks: null, err: "" };
          return;
        }
        [["a", leftKey.value], ["b", rightKey.value]].forEach(function (pair) {
          var side = pair[0], key = pair[1];
          if (!key) { sides[side] = { state: "noversion", blocks: null, err: "" }; return; }
          sides[side] = { state: "loading", blocks: null, err: "" };
          Cmp.loadUnit(b, key, n).then(function (blocks) {
            if (my !== loadToken) return;
            if (blocks == null) sides[side] = { state: "missing", blocks: null, err: "" };
            else sides[side] = { state: "ok", blocks: blocks, err: "" };
          }).catch(function (e) {
            if (my !== loadToken) return;
            var v = findVer(key);
            var prefix = v ? (v.short || v.name || key) : key;
            sides[side] = { state: "error", blocks: null, err: prefix + "：" + (e && e.message ? e.message : String(e)) };
          });
        });
      }
      function retrySide() { loadUnitsNow(); }

      // ----- 显示文本（注疏开关 / 释文通行字 / 繁简） -----
      function displayBlocks(st, ver) {
        if (!st || st.state !== "ok" || !Array.isArray(st.blocks)) return [];
        var useTx = !!(ver && ver.ancient && tx.value);
        var simp = simpOn.value;
        var out = [];
        for (var i = 0; i < st.blocks.length; i++) {
          var b = st.blocks[i];
          if (!b) continue;
          if (!prefs.zhu && !cmpIsMainK(b.k)) continue;
          var x = b.x != null ? String(b.x) : "";
          if (useTx) x = tongxingText(x);
          if (simp) x = toSimp(x);
          out.push({ t: b.t, lv: b.lv || 2, k: b.k || "", x: x });
        }
        return out;
      }
      var visA = computed(function () { return displayBlocks(sides.a, leftVer.value); });
      var visB = computed(function () { return displayBlocks(sides.b, rightVer.value); });
      var diffRes = computed(function () {
        if (sides.a.state !== "ok" || sides.b.state !== "ok") return null;
        if (!visA.value.length || !visB.value.length) return null;
        if (!Cmp || !Cmp.diffBlocks) return null;
        // 注疏本把注文与经文混在一起，与底本逐字比对没有意义，不做异文高亮
        var ra = leftVer.value && leftVer.value.role, rb = rightVer.value && rightVer.value.role;
        if (ra === "注疏" || rb === "注疏") return null;
        try { return Cmp.diffBlocks(visA.value, visB.value); } catch (e) { return null; }
      });
      function buildRender(blocks, entries) {
        var out = [];
        for (var i = 0; i < blocks.length; i++) {
          var b = blocks[i];
          var ent = entries && entries[i] ? entries[i] : null;
          var x = b.x != null ? String(b.x) : "";
          var html = ent && ent.d ? cmpMarkHtml(ent.x != null ? ent.x : x, ent.d) : esc(x);
          var k = b.k || "";
          out.push({
            tag: b.t === "h" ? "h4" : "p",
            t: b.t, lv: clampN(Number(b.lv) | 0, 1, 6),
            k: k, kLabel: CMP_KLABEL[k] || "",
            html: html,
          });
        }
        return out;
      }
      var renderA = computed(function () { return buildRender(visA.value, diffRes.value ? diffRes.value.a : null); });
      var renderB = computed(function () { return buildRender(visB.value, diffRes.value ? diffRes.value.b : null); });
      var diffStat = computed(function () {
        if (sides.a.state !== "ok" || sides.b.state !== "ok") return "";
        var dr = diffRes.value;
        if (!dr) return "";
        var ca = cmpCountMarks(dr.a), cb = cmpCountMarks(dr.b);
        if (!ca && !cb) return "两侧正文一致（仅比对经文 / 正文汉字）";
        return "异文：左 " + ca + " 字、右 " + cb + " 字不同（仅比对经文 / 正文汉字，不计标点）";
      });
      var diffNote = computed(function () {
        if (sides.a.state !== "ok" || sides.b.state !== "ok") return "";
        if (!visA.value.length || !visB.value.length) return "";
        if (diffRes.value) return "";
        var ra = leftVer.value && leftVer.value.role, rb = rightVer.value && rightVer.value.role;
        if (ra === "注疏" || rb === "注疏") return "所选版本含注疏：注文与底本不是逐字对应，未做异文高亮。";
        return "当前内容未做字级异文高亮（仅两侧均为中文且长度适中的正文启用）。";
      });
      function makeCol(side, label, key, ver, st, groups, rendered) {
        var sim = null, simPct = 0, simLow = false;
        if (ver && ver.sim && ver.sim[String(unitN.value)] != null) {
          var s = Number(ver.sim[String(unitN.value)]);
          if (isFinite(s)) { sim = s; simPct = Math.round(s * 100); simLow = s < 0.5; }
        }
        var dateText = "", alignText = "";
        if (ver) {
          if (ver.dateText) dateText = String(ver.dateText);
          else if (ver.year != null && isFinite(Number(ver.year))) {
            var yv = Number(ver.year);
            dateText = yv < 0 ? "前" + (-yv) + "年" : yv + "年";
          }
          if (ver.align) alignText = CMP_ALIGN_LABEL[ver.align] || String(ver.align);
        }
        return {
          side: side, label: label, key: key, ver: ver || null, state: st, groups: groups || [],
          blocks: rendered || [], rawCount: st && st.blocks ? st.blocks.length : 0,
          sim: sim, simPct: simPct, simLow: simLow, dateText: dateText, alignText: alignText,
        };
      }
      var cols = computed(function () {
        var sa = sides.a, sb = sides.b;
        return [
          makeCol("a", "左栏", leftKey.value, leftVer.value, sa, leftGroups.value, renderA.value),
          makeCol("b", "右栏", rightKey.value, rightVer.value, sb, rightGroups.value, renderB.value),
        ];
      });

      // ----- 交互 -----
      function setSide(side, key) {
        if (side === "a") leftKey.value = key;
        else rightKey.value = key;
      }
      function swapSides() {
        if (!canSwap.value) return;
        var l = leftKey.value, r = rightKey.value;
        leftKey.value = r;
        rightKey.value = l;
      }
      function goUnit(n) {
        if (!cmpBook.value) return;
        tocDrawer.value = false;
        var us = units.value, ok = false;
        for (var i = 0; i < us.length; i++) if (us[i].n === n) { ok = true; break; }
        if (!ok) return;
        navigate("#/compare/" + enc(bookId.value) + "/" + n);
      }
      function stepUnit(delta) {
        var us = units.value;
        if (!us.length) return;
        var idx = curUnitIdx.value;
        if (idx < 0) idx = 0;
        var t = idx + delta;
        if (t < 0 || t >= us.length) return;
        goUnit(us[t].n);
      }
      function bumpFs(delta) { prefs.fs = clampN(prefs.fs + delta, 13, 30); }
      function bumpLh(delta) { prefs.lh = Math.round(clampN(prefs.lh + delta * 0.1, 1.3, 2.8) * 10) / 10; }
      // 对读页版心：0 表示不限；首次调整时从常用宽度起步
      function bumpW(delta) {
        if (!prefs.cw) { prefs.cw = delta < 0 ? 1600 : 1920; return; }
        prefs.cw = clampN(prefs.cw + delta, 900, 1920);
      }
      function resetLook() { prefs.fs = 18; prefs.lh = 1.9; prefs.cw = 0; prefs.serif = true; }
      var tocLabel = computed(function () {
        if (narrow.value) return "目录";
        return prefs.tocOpen ? "收起目录" : "展开目录";
      });
      function toggleToc() {
        if (narrow.value) tocDrawer.value = true;
        else prefs.tocOpen = !prefs.tocOpen;
      }
      function onResize() { narrow.value = window.innerWidth <= 900; }
      function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        var editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (editing) return;
        if (e.key === "ArrowLeft") { e.preventDefault(); stepUnit(-1); }
        else if (e.key === "ArrowRight") { e.preventDefault(); stepUnit(1); }
        else if (e.key === "d") { e.preventDefault(); prefs.dark = !prefs.dark; }
        else if (e.key === "t") { e.preventDefault(); toggleToc(); }
        else if (e.key === "Escape") { lookOpen.value = false; tocDrawer.value = false; }
      }

      // ----- 朗读：按栏连续朗读本单元（本地离线 TTS，按需懒加载；引擎自绘控制条） -----
      var ttsEl = ref(null);
      var ttsOpen = ref(false);
      var ttsSide = ref(""); // "a" 左栏 | "b" 右栏
      var ttsIdx = ref(0);
      var ttsBusy = ref(false);
      var ttsLive = ref(false); // 引擎正在朗读或暂停中：只有这时才高亮当前块
      var ttsInfo = reactive({ state: "idle", msg: "", frac: 0, notes: 0, subs: [], skipped: null });
      var ttsCtl = null;
      var TTS_CJK_RE = /[\u4E00-\u9FFF]/;

      function sideState(side) { return side === "a" ? sides.a : sides.b; }
      function sideBlocks(side) { return side === "a" ? visA.value : visB.value; }
      function sideVer(side) { return side === "a" ? leftVer.value : rightVer.value; }
      // 朗读文本与显示一致（注疏开关 / 通行字 / 繁简）；出土文献再按释文括注读通行字，生僻字查同音字表
      function speakTextOf(side, i) {
        var bl = sideBlocks(side);
        var b = bl[i];
        var raw = b && b.x != null ? String(b.x) : "";
        var v = sideVer(side);
        var rd = v && v.ancient ? readAncientText(raw) : { text: raw, notes: 0 };
        var res = applyReadings(rd.text);
        return { text: res.text, notes: rd.notes, subs: res.subs };
      }
      function readTextOf(side, i) {
        var r = speakTextOf(side, i);
        ttsInfo.notes = r.notes;
        ttsInfo.subs = r.subs;
        return r.text;
      }
      function hasReadable(text) { return TTS_CJK_RE.test(String(text || "")); }
      function nextReadable(side, from) {
        var bl = sideBlocks(side);
        for (var i = Math.max(0, from); i < bl.length; i++) {
          if (hasReadable(speakTextOf(side, i).text)) return i;
        }
        return -1;
      }
      // 朗读引擎只认汉字：非中文版本或以非汉字为主的内容不提供朗读
      function sideReadable(side) {
        var st = sideState(side);
        if (!st || st.state !== "ok") return { ok: false, why: "本栏内容尚未载入" };
        var v = sideVer(side);
        var lang = v && v.lang ? String(v.lang) : "";
        if (lang && lang !== "zh") return { ok: false, why: "该版本为" + langName(lang) + "，朗读引擎仅支持中文" };
        var bl = sideBlocks(side);
        if (!bl.length) return { ok: false, why: "本栏当前没有可朗读的内容" };
        var cjk = 0, latin = 0;
        for (var i = 0; i < bl.length; i++) {
          var s = bl[i] && bl[i].x != null ? String(bl[i].x) : "";
          for (var j = 0; j < s.length; j++) {
            var c = s.charCodeAt(j);
            if (c >= 0x4E00 && c <= 0x9FFF) cjk++;
            else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) latin++;
          }
        }
        if (!cjk || cjk < latin) return { ok: false, why: "本栏内容以非汉字为主，朗读引擎仅支持中文" };
        return { ok: true, why: "" };
      }
      var speakable = computed(function () {
        return { a: sideReadable("a"), b: sideReadable("b") };
      });
      function canSpeak(side) { return speakable.value[side].ok; }
      function speakTitle(side) {
        var r = speakable.value[side];
        return r.ok ? "从本栏第 1 块开始连续朗读本" + unitLabel.value + "（本地离线合成）" : r.why;
      }
      var ttsTotal = computed(function () { return ttsSide.value ? sideBlocks(ttsSide.value).length : 0; });
      var ttsSideLabel = computed(function () {
        if (!ttsSide.value) return "";
        var v = sideVer(ttsSide.value);
        return (ttsSide.value === "a" ? "左栏" : "右栏") + (v ? " · " + (v.short || v.name || v.key) : "");
      });
      function ensureTts() {
        if (ttsCtl) return Promise.resolve(ttsCtl);
        return loadTTS().then(function (TTS) {
          if (!TTS) { ttsInfo.msg = "朗读引擎载入失败"; return null; }
          var el = ttsEl.value;
          if (!el) return null;
          ttsCtl = TTS.mount(el, {
            getText: function () { return Promise.resolve(readTextOf(ttsSide.value, ttsIdx.value)); },
            label: "朗读本块",
            onState: function (s, msg) {
              ttsInfo.state = s;
              ttsInfo.msg = msg || "";
              ttsBusy.value = (s === "speaking" || s === "loading");
              ttsLive.value = (s === "speaking" || s === "loading" || s === "paused");
            },
            onProgress: function (p) { ttsInfo.frac = p.fraction || 0; },
            onSkip: function (st) { ttsInfo.skipped = st; },
            onError: function (m) { ttsInfo.msg = m; },
            onDone: function () { advanceSpeak(); },
          });
          return ttsCtl;
        });
      }
      function startSpeak() {
        if (!ttsCtl) return;
        try { ttsCtl.stop(); } catch (e) {}
        window.setTimeout(function () { try { ttsCtl.start(); } catch (e) {} }, 0);
      }
      function scrollToSpeaking() {
        nextTick(function () {
          var el = document.querySelector(".cmp-blk.cmp-speaking");
          if (!el || !el.scrollIntoView) return;
          try { el.scrollIntoView({ block: "center" }); } catch (e) { el.scrollIntoView(); }
        });
      }
      function advanceSpeak() {
        var i = nextReadable(ttsSide.value, ttsIdx.value + 1);
        if (i < 0) { ttsBusy.value = false; ttsInfo.msg = "已读完本" + unitLabel.value; return; }
        ttsIdx.value = i;
        scrollToSpeaking();
        startSpeak();
      }
      function stopSpeak(msg) {
        if (ttsCtl) { try { ttsCtl.stop(); } catch (e) {} }
        ttsBusy.value = false;
        ttsLive.value = false;
        ttsIdx.value = 0; // 内容已变：下次从第 1 块重新开始
        if (msg) ttsInfo.msg = msg;
      }
      function speakFrom(side) {
        if (!canSpeak(side)) return;
        if (ttsCtl) { try { ttsCtl.stop(); } catch (e) {} }
        var i = nextReadable(side, 0);
        if (i < 0) { ttsInfo.msg = "本" + unitLabel.value + "没有可朗读的汉字"; return; }
        ttsSide.value = side;
        ttsIdx.value = i;
        ttsInfo.msg = "";
        ttsInfo.skipped = null;
        ttsOpen.value = true;
        nextTick(function () {
          ensureTts().then(function (c) { if (c) { scrollToSpeaking(); startSpeak(); } });
        });
      }
      function closeTts() {
        if (ttsCtl) {
          try { ttsCtl.stop(); } catch (e) {}
          try { ttsCtl.destroy(); } catch (e) {}
          ttsCtl = null;
        }
        ttsBusy.value = false;
        ttsOpen.value = false;
      }
      function toggleSpeak(side) {
        if (ttsOpen.value && ttsSide.value === side) closeTts();
        else speakFrom(side);
      }
      watch([unitN, leftKey, rightKey], function () {
        if (ttsOpen.value) stopSpeak("内容已切换，朗读已停止");
      });
      watch([function () { return prefs.zhu; }, tx, simpOn], function () {
        if (ttsOpen.value) stopSpeak("显示设置已变更，朗读已停止");
      });
      watch(bookId, function () { loadBookData(); });
      watch([bookState, leftKey, rightKey, unitN], function () {
        if (bookState.value === "ok") loadUnitsNow();
      });
      watch(unitN, function () {
        try { window.scrollTo(0, 0); } catch (e) {}
        // 换单元时，若某一栏所选版本未收此单元，就地换成收有此单元的版本（用户的选择只要仍适用就保留）
        var b = cmpBook.value;
        if (!b || bookState.value !== "ok") return;
        var n = unitN.value;
        if (!keyHasUnit(b, leftKey.value, n)) {
          var lk = pickLeft(b, n, "");
          if (lk) leftKey.value = lk;
        }
        if (!keyHasUnit(b, rightKey.value, n) || rightKey.value === leftKey.value) {
          var rk = pickRight(b, n, leftKey.value);
          if (rk) rightKey.value = rk;
        }
      });
      onMounted(function () {
        window.addEventListener("keydown", onKey);
        window.addEventListener("resize", onResize);
        ensureCatalog().catch(function () {});
        loadBookData();
      });
      onBeforeUnmount(function () {
        bookToken++;
        loadToken++;
        closeTts();
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("resize", onResize);
      });

      return {
        prefs: prefs, tocDrawer: tocDrawer, tx: tx, bookId: bookId, unitN: unitN,
        cmpBook: cmpBook, bookState: bookState, bookErr: bookErr, bookTitle: bookTitle,
        unitLabel: unitLabel, units: units, unitGroups: unitGroups, curUnit: curUnit,
        hasPrev: hasPrev, hasNext: hasNext, leftKey: leftKey, rightKey: rightKey,
        leftVer: leftVer, rightVer: rightVer, leftGroups: leftGroups, rightGroups: rightGroups,
        canSwap: canSwap, swapTitle: swapTitle, hasAncient: hasAncient, hasSimp: hasSimp,
        cols: cols, diffStat: diffStat, diffNote: diffNote,
        unitMissing: unitMissing, altsFor: altsFor, setSide: setSide, swapSides: swapSides, goUnit: goUnit,
        stepUnit: stepUnit, bumpFs: bumpFs, bumpLh: bumpLh, bumpW: bumpW, resetLook: resetLook,
        lookOpen: lookOpen, tocLabel: tocLabel, toggleToc: toggleToc,
        retrySide: retrySide, loadBookData: loadBookData,
        ttsEl: ttsEl, ttsOpen: ttsOpen, ttsSide: ttsSide, ttsIdx: ttsIdx, ttsBusy: ttsBusy, ttsLive: ttsLive, ttsInfo: ttsInfo,
        ttsTotal: ttsTotal, ttsSideLabel: ttsSideLabel,
        canSpeak: canSpeak, speakTitle: speakTitle, toggleSpeak: toggleSpeak, closeTts: closeTts,
        d: d, esc: esc, fmtNum: fmtNum, enc: enc, licenseLabel: licenseLabel,
      };
    },
  };

  // ============================================================
  // 划字查词（现代词典 data/dict.js + 古汉语字书 data/dict-classical.js，按需懒加载）
  // ============================================================
  var CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007\u{20000}-\u{323AF}]/u;
  var DICT_MAX_SEL = 24, DICT_MAX_WORD = 8, DICT_MAX_WORDS = 12;
  var dictLoading = {};
  var dictState = reactive({
    open: false, x: 0, y: 0, loading: false, err: "", note: "",
    clsLoading: false, clsErr: "", ruby: [], chars: [], words: [], classical: [], expanded: {},
  });

  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("无法载入 " + src)); };
      document.head.appendChild(s);
    });
  }
  function loadOnce(name, src, pick) {
    var hit = pick();
    if (hit) return Promise.resolve(hit);
    if (dictLoading[name]) return dictLoading[name];
    dictLoading[name] = loadScriptOnce(src).then(function () {
      var v = pick();
      if (v) return v;
      delete dictLoading[name];
      throw new Error("数据文件已载入但未找到内容：" + src);
    }, function (err) { delete dictLoading[name]; throw err; });
    return dictLoading[name];
  }
  function loadDictData() { return loadOnce("dict", "data/dict.js", function () { return window.CLASSICS_DICT; }); }
  function loadClassicalData() { return loadOnce("dict-classical", "data/dict-classical.js", function () { return window.CLASSICS_DICT_CLASSICAL; }); }

  function fmtPinyin(p) {
    var out = [];
    String(p || "").split(/[、,，\s]+/).forEach(function (v) { v = v.trim(); if (v && out.indexOf(v) < 0) out.push(v); });
    if (!out.length) return "";
    return out.slice(0, 4).join(" ") + (out.length > 4 ? " …" : "");
  }
  function blankChar(ch) { return { ch: ch, p: "", d: "", r: "", s: "", alt: "" }; }
  // 单字：先取本字自己的注音，释义缺失时回退到规范字（繁体、异体）
  function lookupChar(D, ch) {
    var e = D.chars[ch] || null, t = D.alias[ch] ? D.chars[D.alias[ch]] : null;
    if (!e && !t) return blankChar(ch);
    return {
      ch: ch,
      p: fmtPinyin((e && e.p) || (t && t.p)),
      d: (e && e.d) || (t && t.d) || "",
      r: (e && e.r) || (t && t.r) || "",
      s: (e && e.s) || (t && t.s) || "",
      alt: t && !(e && e.d) ? D.alias[ch] : "",
    };
  }
  // 词语：最长匹配切分（上限 DICT_MAX_WORD 字），去重
  function segmentWords(D, cps) {
    var out = [], seen = {};
    for (var i = 0; i < cps.length; ) {
      var hit = null, len = 0;
      for (var L = Math.min(DICT_MAX_WORD, cps.length - i); L >= 2; L--) {
        var w = cps.slice(i, i + L).join("");
        var key = D.words[w] ? w : (D.walias[w] && D.words[D.walias[w]] ? D.walias[w] : "");
        if (key) { hit = { w: w, key: key }; len = L; break; }
      }
      if (hit) {
        if (!seen[hit.key] && out.length < DICT_MAX_WORDS) {
          seen[hit.key] = 1;
          var e = D.words[hit.key];
          out.push({ w: hit.w, k: hit.key, p: e.p || "", d: e.d || "", e: e.e || "", x: e.x ? 1 : 0 });
        }
        i += len;
      } else i++;
    }
    return out;
  }
  function lookupClassical(K, chars) {
    var out = [];
    chars.forEach(function (ch) {
      var e = K.chars[ch] || (K.alias[ch] ? K.chars[K.alias[ch]] : null);
      if (!e) return;
      out.push({ ch: ch, head: K.chars[ch] ? "" : K.alias[ch], kq: e.kq || "", kx: e.kx || "", sq: e.sq || "", sw: e.sw || "", sd: e.sd || "", ey: e.ey || "" });
    });
    return out;
  }
  // ---------- 朗读（本地离线 TTS，按需懒加载；引擎自绘控制条） ----------
  var ttsPromise = null;
  function loadTTS() {
    if (ttsPromise) return ttsPromise;
    ttsPromise = loadScriptOnce("assets/tts.js").then(function () {
      return loadScriptOnce("data/tts-readings.js").catch(function () { return null; });
    }).then(function () { return window.ClassicsTTS || null; });
    return ttsPromise;
  }
  // 出土释文：X（Y）读 Y（整理者所加通行字）、X〈Y〉读 Y（校改字）
  function readAncientText(raw) {
    var notes = 0;
    var out = String(raw == null ? "" : raw).replace(/[^\s（）〔〕〈〉｛｝](?:（([^（）〈〉]{1,4})）|〈([^（）〈〉]{1,4})〉)/g, function (m, a, b) {
      notes++;
      return a || b;
    });
    return { text: out, notes: notes };
  }
  // 生僻字按同音字表替换（只用于朗读，不改显示与检索）
  function applyReadings(text) {
    var R = window.CLASSICS_TTS_READINGS || {};
    var subs = {}, out = "";
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i), r = R[ch];
      var to = r && (Array.isArray(r) ? r[0] : r);
      if (to && to !== ch) { out += to; subs[ch] = (subs[ch] || 0) + 1; }
      else out += ch;
    }
    return {
      text: out,
      subs: Object.keys(subs).map(function (c) { return { ch: c, to: Array.isArray(R[c]) ? R[c][0] : R[c], count: subs[c] }; })
        .sort(function (a, b) { return b.count - a.count; }),
    };
  }

  // 只在正文里划选才触发（目录、工具栏、检索结果不弹）
  function inReadingText(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(el && el.closest && el.closest(".r-body, .cmp-body, .blk, .cmp-blk"));
  }

  var DictPop = {
    name: "dict-pop",
    template: "#tpl-dict",
    data: function () { return { st: dictState, prefs: prefs }; },
    beforeCreate: function () { this.token = 0; this.anchor = null; this.uniq = []; },
    mounted: function () {
      var self = this;
      this.onUp = function (e) { self.onPointerUp(e); };
      this.onKeyUp = function (e) { self.onKeyUpEvt(e); };
      this.onMove = function () { self.reposition(); };
      document.addEventListener("mouseup", this.onUp);
      document.addEventListener("keyup", this.onKeyUp);
      window.addEventListener("scroll", this.onMove, true);
      window.addEventListener("resize", this.onMove);
      this.unwatch = [
        watch(function () { return prefs.dict; }, function (v) { if (!v) self.close(); }),
        watch(function () { return prefs.classical; }, function (v) { if (v && dictState.open && !dictState.classical.length) self.loadClassical(); }),
      ];
    },
    unmounted: function () {
      document.removeEventListener("mouseup", this.onUp);
      document.removeEventListener("keyup", this.onKeyUp);
      window.removeEventListener("scroll", this.onMove, true);
      window.removeEventListener("resize", this.onMove);
      (this.unwatch || []).forEach(function (f) { f(); });
    },
    methods: {
      close: function () { dictState.open = false; },
      toggle: function (id) {
        var e = Object.assign({}, dictState.expanded);
        e[id] = !e[id];
        dictState.expanded = e;
      },
      onPointerUp: function (e) {
        var t = e.target;
        var inPop = !!(t && t.closest && t.closest(".dict-pop"));
        var sel = window.getSelection();
        var text = sel ? String(sel) : "";
        if (!text.trim()) { if (!inPop) this.close(); return; }
        if (inPop) return;
        if (t && t.closest && t.closest("input, textarea, select")) return;
        if (!inReadingText(sel.anchorNode)) return;
        this.show(text, sel);
      },
      onKeyUpEvt: function (e) {
        if (e.key === "Escape") { this.close(); return; }
        var tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        var sel = window.getSelection();
        var text = sel ? String(sel) : "";
        if (text.trim() && inReadingText(sel.anchorNode)) this.show(text, sel);
      },
      show: function (text, sel) {
        if (!prefs.dict) return;
        var chars = Array.from(text).filter(function (c) { return CJK_RE.test(c); });
        if (!chars.length) return;
        if (chars.length > DICT_MAX_SEL) { chars = chars.slice(0, DICT_MAX_SEL); dictState.note = "选区较长，只取前 " + DICT_MAX_SEL + " 字"; }
        else dictState.note = "";
        var rect;
        try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (err) { return; }
        if (!rect || (!rect.width && !rect.height)) return;
        this.anchor = { x: rect.left + window.scrollX, top: rect.top + window.scrollY, bottom: rect.bottom + window.scrollY };
        var token = (this.token = this.token + 1);
        var uniq = [], seen = {};
        chars.forEach(function (c) { if (!seen[c]) { seen[c] = 1; uniq.push(c); } });
        this.uniq = uniq;
        dictState.expanded = {};
        dictState.ruby = chars.map(function (c) { return { ch: c, p: "" }; });
        dictState.chars = uniq.map(blankChar);
        dictState.words = [];
        dictState.classical = [];
        dictState.err = "";
        dictState.clsErr = "";
        dictState.open = true;
        dictState.loading = true;
        var self = this;
        this.$nextTick(function () { self.reposition(); });
        var cps = chars.slice();
        loadDictData().then(function (D) {
          if (token !== self.token) return;
          dictState.ruby = chars.map(function (c) { return { ch: c, p: lookupChar(D, c).p }; });
          dictState.chars = self.uniq.map(function (c) { return lookupChar(D, c); });
          dictState.words = segmentWords(D, cps);
          dictState.loading = false;
        }).catch(function (err) {
          if (token !== self.token) return;
          dictState.loading = false;
          dictState.err = err && err.message ? err.message : String(err);
        });
        if (prefs.classical) this.loadClassical();
      },
      loadClassical: function () {
        var token = this.token;
        dictState.clsLoading = true;
        dictState.clsErr = "";
        loadClassicalData().then(function (K) {
          if (token !== this.token) return;
          dictState.classical = lookupClassical(K, dictState.chars.map(function (c) { return c.ch; }));
          dictState.clsLoading = false;
        }.bind(this)).catch(function (err) {
          if (token !== this.token) return;
          dictState.clsLoading = false;
          dictState.clsErr = err && err.message ? err.message : String(err);
        }.bind(this));
      },
      // 浮层定位在选区下方；下方放不下就放到上方；滚动、缩放时重新定位
      reposition: function () {
        if (!dictState.open || !this.anchor) return;
        var el = this.$el;
        if (!el || !el.offsetWidth) return;
        var w = el.offsetWidth, h = el.offsetHeight;
        var vw = window.innerWidth, vh = window.innerHeight, sx = window.scrollX, sy = window.scrollY;
        var x = this.anchor.x, y = this.anchor.bottom + 8;
        if (x + w > sx + vw - 8) x = sx + vw - w - 8;
        if (x < sx + 8) x = sx + 8;
        if (y + h > sy + vh - 8) {
          var above = this.anchor.top - h - 8;
          y = above >= sy + 8 ? above : Math.max(sy + 8, sy + vh - h - 8);
        }
        dictState.x = Math.round(x);
        dictState.y = Math.round(y);
      },
    },
  };

  // ============================================================
  // 根组件与挂载
  // ============================================================
  var VIEWS = { home: "view-home", catalog: "view-catalog", book: "view-book", read: "view-read", search: "view-search", compare: "view-compare" };
  var App = {
    template: "#tpl-app",
    setup: function () {
      var viewComp = computed(function () { return VIEWS[store.route.name] || "view-notfound"; });
      var viewKey = computed(function () {
        var r = store.route;
        return r.name + ":" + ((r.params && (r.params.textId || r.params.bookId)) || "");
      });
      var catalog = computed(function () { return store.catalog; });
      watch(viewKey, function () { window.scrollTo(0, 0); });
      onMounted(function () { ensureCatalog().catch(function () {}); });
      return {
        route: store.route, prefs: prefs, fixture: Data.isFixture,
        viewComp: viewComp, viewKey: viewKey, catalog: catalog, fmtDate: fmtDate, licenseLabel: licenseLabel,
      };
    },
  };

  var app = createApp(App);
  app.component("view-home", HomeView);
  app.component("view-catalog", CatalogView);
  app.component("view-book", BookView);
  app.component("view-read", ReadView);
  app.component("view-search", SearchView);
  app.component("view-compare", CompareView);
  app.component("dict-pop", DictPop);
  app.component("view-notfound", {
    template:
      '<div class="page notfound"><h1>页面不存在</h1>' +
      '<p class="dim">地址中的路径无法识别。</p>' +
      '<p><a class="btn primary" href="#/">返回首页</a> <a class="btn" href="#/catalog">浏览目录</a></p></div>',
  });
  app.mount("#app");
})();
