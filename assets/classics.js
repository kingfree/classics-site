/* 经典文本库 · 前端应用（Vue 3 全局构建，无打包器）
 * 路由（hash）：#/ 、#/catalog 、#/book/<bookId> 、#/read/<textId>[/<block>][?q=] 、#/search?q=…
 * 依赖：vendor/vue.global.prod.js、vendor/opencc/t2cn.js（可选）、assets/classics-data.js
 */
(function () {
  "use strict";

  var Vue = window.Vue;
  var Data = window.ClassicsData;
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
  });
  var OPENCC = window.OpenCC, toSimp = null;
  if (OPENCC && OPENCC.Converter) {
    try { toSimp = OPENCC.Converter({ from: "t", to: "cn" }); } catch (e) { toSimp = null; }
  }
  if (prefs.simp && !toSimp) prefs.simp = false;
  var simpOn = computed(function () { return !!(toSimp && prefs.simp); });
  watch(prefs, function () {
    Data.writeJSON(PREF_KEY, { simp: !!prefs.simp, fs: prefs.fs, lh: prefs.lh, tocOpen: !!prefs.tocOpen });
  }, { deep: true });
  watch(function () { return prefs.simp; }, function (v) { if (v && !toSimp) prefs.simp = false; });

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
      var catalog = computed(function () { return store.catalog; });
      var catStatus = computed(function () { return store.catalogStatus; });
      var catError = computed(function () { return store.catalogError; });
      var fq = computed(function () { return props.route.query.q || ""; });
      var stream = computed(function () { return props.route.query.stream || ""; });
      var lang = computed(function () { return props.route.query.lang || ""; });
      var lc = computed(function () { return props.route.query.lc || ""; });
      var src = computed(function () { return props.route.query.src || ""; });
      var sort = computed(function () {
        var s = props.route.query.sort || "title";
        return ["title", "stream", "texts", "chars", "langs", "lc"].indexOf(s) >= 0 ? s : "title";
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
        if (k === "sort" && qy.sort === "title") delete qy.sort;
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
      });
      onBeforeUnmount(function () { window.removeEventListener("keydown", onKey); });

      return {
        qin: qin, catalog: catalog, catStatus: catStatus, catError: catError, fq: fq,
        stream: stream, lang: lang, lc: lc, src: src, sort: sort, dir: dir,
        langs: langs, licenses: licenses, sourceList: sourceList,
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
      function reload() { ensureCatalog(true).catch(function () {}); }
      onMounted(function () { ensureCatalog().catch(function () {}); });
      return {
        catalog: catalog, catStatus: catStatus, bookId: bookId, book: book, texts: texts,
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
        if (mode === "nearest") {
          if (rect.top >= 72 && rect.bottom <= window.innerHeight - 24) return;
          mode = "edge";
        }
        var off;
        if (mode === "start") off = 104;
        else if (mode === "center") off = Math.max(90, (window.innerHeight - Math.min(rect.height, window.innerHeight - 160)) / 2);
        else off = Math.max(72, window.innerHeight * 0.28);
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
          while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (els[mid].getBoundingClientRect().top <= 150) { ans = mid; lo = mid + 1; } else hi = mid - 1;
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
          else if (tocDrawer.value) tocDrawer.value = false;
          return;
        }
        if (editing) return;
        if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); moveCur(1); }
        else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); moveCur(-1); }
        else if (e.key === "]") { e.preventDefault(); jumpPart(1); }
        else if (e.key === "[") { e.preventDefault(); jumpPart(-1); }
        else if (e.key === "/") { e.preventDefault(); openSearch(); }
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
        clearTimeout(flashTimer); clearTimeout(progTimer); clearTimeout(apiTimer);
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
        openHit: openHit, bumpFs: bumpFs, bumpLh: bumpLh, retryParts: retryParts, reload: reload,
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
  // 根组件与挂载
  // ============================================================
  var VIEWS = { home: "view-home", catalog: "view-catalog", book: "view-book", read: "view-read", search: "view-search" };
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
  app.component("view-notfound", {
    template:
      '<div class="page notfound"><h1>页面不存在</h1>' +
      '<p class="dim">地址中的路径无法识别。</p>' +
      '<p><a class="btn primary" href="#/">返回首页</a> <a class="btn" href="#/catalog">浏览目录</a></p></div>',
  });
  app.mount("#app");
})();
