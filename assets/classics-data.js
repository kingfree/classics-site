/* 经典文本库 · 数据层
 * 目录（data/classics-catalog.json）、文本 meta/分片、/api/search 检索与本地目录筛选。
 * 数据根：默认 data/；URL 参数 ?data=fixture 时用 data/fixture/（仅开发用示例数据）。
 * 公开为 window.ClassicsData（原生全局脚本，无打包器）。
 */
(function () {
  "use strict";

  var searchParams = new URLSearchParams(location.search);
  var dataName = searchParams.get("data");
  var validName = dataName && /^[a-zA-Z0-9_-]+$/.test(dataName);
  var ROOT = validName ? "data/" + dataName + "/" : "data/";

  var LIC_ORDER = ["pd", "nc", "sa", "restricted"];

  // ---------- 基础工具 ----------
  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  function isFileProtocol() { return location.protocol === "file:"; }

  // 本地开发禁用缓存；部署到 CDN 后交给 _headers 里的 Cache-Control，避免每次访问都回源。
  var DEV_HOST = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var FETCH_OPTS = DEV_HOST ? { cache: "no-store" } : undefined;

  function fetchJSON(url) {
    return fetch(url, FETCH_OPTS).then(function (res) {
      if (!res.ok) {
        var err = new Error("HTTP " + res.status + "（" + url + "）");
        err.status = res.status;
        throw err;
      }
      return res.json();
    });
  }

  // ---------- 目录 ----------
  var catalogPromise = null;

  function loadCatalog() {
    if (catalogPromise) return catalogPromise;
    catalogPromise = new Promise(function (resolve, reject) {
      var url = ROOT + "classics-catalog.json";
      fetchJSON(url).then(function (raw) {
        resolve(normalizeCatalog(raw));
      }).catch(function (firstErr) {
        // file:// 或 fetch 不可用时的兜底：window.CLASSICS_CATALOG 或动态加载 classics-catalog.js
        if (window.CLASSICS_CATALOG) {
          try { resolve(normalizeCatalog(window.CLASSICS_CATALOG)); return; } catch (e) {}
        }
        loadCatalogScript().then(function (raw) {
          resolve(normalizeCatalog(raw));
        }).catch(function () {
          var msg;
          if (isFileProtocol()) {
            msg = "无法以 file:// 读取目录数据。请在本目录运行 node serve.mjs，然后访问 http://127.0.0.1:8787/ 。";
          } else if (firstErr && firstErr.status === 404) {
            msg = "目录数据不存在（" + url + "）。请先运行数据构建生成 classics-catalog.json。";
          } else {
            msg = "目录数据载入失败：" + (firstErr && firstErr.message ? firstErr.message : String(firstErr));
          }
          var err = new Error(msg);
          err.cause = firstErr;
          reject(err);
        });
      });
    }).catch(function (e) {
      catalogPromise = null;
      throw e;
    });
    return catalogPromise;
  }

  function loadCatalogScript() {
    return new Promise(function (resolve, reject) {
      if (isFileProtocol()) { reject(new Error("file://")); return; }
      var s = document.createElement("script");
      s.src = ROOT + "classics-catalog.js";
      s.onload = function () {
        if (window.CLASSICS_CATALOG) resolve(window.CLASSICS_CATALOG);
        else reject(new Error("classics-catalog.js 未提供 window.CLASSICS_CATALOG"));
      };
      s.onerror = function () { reject(new Error("无法加载 " + s.src)); };
      document.head.appendChild(s);
    });
  }

  function unique(arr) {
    var out = [], seen = {};
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (v == null || v === "") continue;
      var k = String(v);
      if (!seen[k]) { seen[k] = 1; out.push(v); }
    }
    return out;
  }

  function normalizeCatalog(raw) {
    if (!raw || typeof raw !== "object") throw new Error("目录数据格式无效");
    var c = {
      generated: raw.generated || "",
      version: raw.version || 1,
      stats: Object.assign({ streams: 0, books: 0, texts: 0, chars: 0, words: 0 }, raw.stats || {}),
      streams: Array.isArray(raw.streams) ? raw.streams.slice() : [],
      books: Array.isArray(raw.books) ? raw.books.slice() : [],
      texts: Array.isArray(raw.texts) ? raw.texts.slice() : [],
    };
    c.streams = c.streams.map(function (s) {
      if (typeof s === "string") return { id: s, title: s, books: 0, texts: 0 };
      return s && s.id ? s : { id: String(s), title: String(s) };
    });
    c.streamTitle = {};
    c.streams.forEach(function (s) { c.streamTitle[s.id] = s.title || s.id; });

    c.bookById = new Map();
    c.textById = new Map();
    c.textsByBook = new Map();

    c.books.forEach(function (b) {
      if (!b.id) b.id = "b?" + Math.random().toString(36).slice(2, 8);
      b.title = b.title || "";
      b.author = b.author || "";
      b.era = b.era || "";
      // 经典年代：year 为排序键（公元前年份为负数），缺年代时为 null
      b.year = typeof b.year === "number" && isFinite(b.year) ? b.year : null;
      b.yearText = b.yearText || b.era || "";
      b.yearNote = b.yearNote || "";
      b.yearConfidence = b.yearConfidence || "";
      b.textIds = Array.isArray(b.texts) ? b.texts.slice() : [];
      c.bookById.set(b.id, b);
    });
    c.texts.forEach(function (t) {
      if (!t.id) return;
      t.book = t.book || "";
      t.title = t.title || t.file || t.id;
      t.licenseClass = t.licenseClass || "pd";
      t.lang = t.lang || "";
      c.textById.set(t.id, t);
      if (!c.textsByBook.has(t.bookId)) c.textsByBook.set(t.bookId, []);
      c.textsByBook.get(t.bookId).push(t);
    });

    // 派生字段（以文本为准补齐书目）
    c.books.forEach(function (b) {
      var tlist = [];
      var seen = {};
      b.textIds.forEach(function (id) { var t = c.textById.get(id); if (t) { tlist.push(t); seen[id] = 1; } });
      var extra = c.textsByBook.get(b.id) || [];
      extra.forEach(function (t) { if (!seen[t.id]) { tlist.push(t); seen[t.id] = 1; } });
      b.textIds = tlist.map(function (t) { return t.id; });
      b._textObjs = tlist;
      b._textCount = tlist.length;
      var chars = 0, langs = [];
      var lcSet = {}, srcSet = {};
      tlist.forEach(function (t) {
        chars += Number(t.chars) || 0;
        if (t.lang && langs.indexOf(t.lang) < 0) langs.push(t.lang);
        if (t.licenseClass) lcSet[t.licenseClass] = 1;
        if (t.source) srcSet[t.source] = 1;
      });
      if (Array.isArray(b.langs) && b.langs.length) {
        b.langs.forEach(function (l) { if (langs.indexOf(l) < 0) langs.push(l); });
      }
      b._langs = langs;
      b._chars = Number.isFinite(Number(b.chars)) && Number(b.chars) > 0 ? Number(b.chars) : chars;
      b._licenseClasses = LIC_ORDER.filter(function (k) { return lcSet[k]; });
      Object.keys(lcSet).forEach(function (k) { if (LIC_ORDER.indexOf(k) < 0) b._licenseClasses.push(k); });
      b._sources = Object.keys(srcSet);
      var hayParts = [b.title, b.author, b.era, b.yearText, b.yearNote, b.stream, c.streamTitle[b.stream] || "", b.id];
      tlist.forEach(function (t) {
        hayParts.push(t.title, t.author, t.edition, t.source, t.file);
      });
      b._hayRaw = hayParts.filter(Boolean).join("\n").toLowerCase();
    });

    c.texts.forEach(function (t) {
      t._hayRaw = [t.book, t.title, t.author, t.edition, t.source, t.stream, c.streamTitle[t.stream] || "", t.lang, t.file, t.id]
        .filter(Boolean).join("\n").toLowerCase();
    });

    // 汇总统计兜底
    if (!c.stats.books) c.stats.books = c.books.length;
    if (!c.stats.texts) c.stats.texts = c.texts.length;
    if (!c.stats.streams) c.stats.streams = c.streams.length;
    if (!c.stats.chars) c.stats.chars = c.texts.reduce(function (s, t) { return s + (Number(t.chars) || 0); }, 0);
    if (!c.stats.words) c.stats.words = c.texts.reduce(function (s, t) { return s + (Number(t.words) || 0); }, 0);

    return c;
  }

  // ---------- 本地目录筛选 ----------
  function entryHay(entry, conv) {
    if (!conv) return entry._hayRaw || "";
    if (!entry._haySimp) {
      var s = "";
      try { s = String(conv(entry._hayRaw || "")).toLowerCase(); } catch (e) { s = ""; }
      entry._haySimp = s;
    }
    return (entry._hayRaw || "") + "\n" + entry._haySimp;
  }

  function searchLocal(catalog, q, opts) {
    opts = opts || {};
    var empty = { books: [], texts: [], total: 0, more: false };
    if (!catalog || !q) return empty;
    var tokens = String(q).trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return empty;
    var conv = opts.conv || null;
    var limitBooks = opts.limitBook == null ? 12 : opts.limitBook;
    var limitTexts = opts.limitText == null ? 12 : opts.limitText;
    var out = { books: [], texts: [], total: 0, more: false };

    function match(entry) {
      var hay = entryHay(entry, conv);
      for (var i = 0; i < tokens.length; i++) {
        if (hay.indexOf(tokens[i]) < 0) return false;
      }
      return true;
    }

    (catalog.books || []).forEach(function (b) {
      if (!match(b)) return;
      out.total++;
      if (out.books.length < limitBooks) out.books.push(b); else out.more = true;
    });
    (catalog.texts || []).forEach(function (t) {
      if (!match(t)) return;
      out.total++;
      if (out.texts.length < limitTexts) out.texts.push(t); else out.more = true;
    });
    return out;
  }

  // ---------- 文本 meta / 分片 ----------
  var metaCache = new Map();
  var partCache = new Map();

  function loadMeta(textId) {
    if (metaCache.has(textId)) return metaCache.get(textId);
    var url = ROOT + "texts/" + encodeURIComponent(textId) + "/meta.json";
    var p = fetchJSON(url).then(function (m) {
      if (!m || typeof m !== "object") throw new Error("meta.json 格式无效");
      if (!Array.isArray(m.parts) || !m.parts.length) {
        m.parts = [{ file: "p001.json.gz", blocks: Number(m.blocks) || 0 }];
      }
      if (!Number.isFinite(Number(m.blocks))) {
        m.blocks = m.parts.reduce(function (s, p2) { return s + (Number(p2.blocks) || 0); }, 0);
      }
      if (!Array.isArray(m.sections)) m.sections = [];
      return m;
    }).catch(function (e) {
      metaCache.delete(textId);
      var err;
      if (isFileProtocol()) err = new Error("无法以 file:// 读取文本数据，请运行 node serve.mjs 后访问 http://127.0.0.1:8787/");
      else if (e && e.status === 404) err = new Error("文本元数据不存在（texts/" + textId + "/meta.json）");
      else err = new Error("文本元数据载入失败：" + (e && e.message ? e.message : String(e)));
      throw err;
    });
    metaCache.set(textId, p);
    return p;
  }

  function decodeGzipBytes(buf) {
    if (typeof DecompressionStream === "undefined") {
      return Promise.reject(new Error("此浏览器不支持 gzip 解压（DecompressionStream），请升级浏览器"));
    }
    var ds = new DecompressionStream("gzip");
    var stream = new Blob([buf]).stream().pipeThrough(ds);
    return new Response(stream).text();
  }

  function parsePartBuffer(buf) {
    var bytes = new Uint8Array(buf);
    // 原始 gzip 字节（服务端未透明解压）：1f 8b 魔数
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      return decodeGzipBytes(buf).then(function (text) {
        return JSON.parse(text);
      });
    }
    // 已解压（服务端 Content-Encoding: gzip 由浏览器自动解压）或非压缩 JSON
    var text = new TextDecoder("utf-8").decode(bytes);
    try { return Promise.resolve(JSON.parse(text)); }
    catch (e) {
      // 少数情况：响应头声明了编码但浏览器未解码
      return decodeGzipBytes(buf).then(function (t2) { return JSON.parse(t2); }).catch(function () {
        throw new Error("分片内容无法解析为 JSON");
      });
    }
  }

  function loadPart(textId, file) {
    var key = textId + "/" + file;
    if (partCache.has(key)) return partCache.get(key);
    var url = ROOT + "texts/" + encodeURIComponent(textId) + "/" + encodeURIComponent(file);
    var p = fetch(url, FETCH_OPTS).then(function (res) {
      if (!res.ok) {
        var err = new Error("分片 " + file + " 载入失败（HTTP " + res.status + "）");
        err.status = res.status;
        throw err;
      }
      return res.arrayBuffer();
    }).then(parsePartBuffer).then(function (json) {
      if (!json || !Array.isArray(json.blocks)) throw new Error("分片 " + file + " 缺少 blocks");
      return json;
    }).catch(function (e) {
      partCache.delete(key);
      if (isFileProtocol()) throw new Error("无法以 file:// 读取分片，请运行 node serve.mjs 后访问 http://127.0.0.1:8787/");
      throw e;
    });
    partCache.set(key, p);
    return p;
  }

  // ---------- 检索 API ----------
  function search(opts) {
    opts = opts || {};
    var q = (opts.q || "").trim();
    if (!q) return Promise.resolve({ q: "", total: 0, truncated: false, took_ms: 0, hits: [] });
    var p = new URLSearchParams();
    p.set("q", q);
    if (opts.stream) p.set("stream", opts.stream);
    if (opts.lang) p.set("lang", opts.lang);
    if (opts.book) p.set("book", opts.book);
    if (opts.limit) p.set("limit", String(opts.limit));
    if (opts.ctx) p.set("ctx", String(opts.ctx));
    var url = "/api/search?" + p.toString();
    return fetch(url, { cache: "no-store", headers: { Accept: "application/json" } }).then(function (res) {
      var ct = res.headers.get("content-type") || "";
      if (!res.ok) {
        var err = new Error("检索接口返回 HTTP " + res.status);
        err.status = res.status;
        throw err;
      }
      if (ct.indexOf("json") < 0) {
        // 静态服务器对 /api/search 返回了 HTML 占位：服务尚未实现
        var err2 = new Error("检索服务尚未就绪（/api/search 未返回 JSON）");
        err2.status = 503;
        throw err2;
      }
      return res.json();
    }).then(function (j) {
      if (!j || !Array.isArray(j.hits)) throw new Error("检索结果格式无效");
      return {
        q: j.q || q,
        total: Number(j.total) || j.hits.length,
        truncated: !!j.truncated,
        took_ms: Number(j.took_ms) || 0,
        hits: j.hits,
      };
    }).catch(function (e) {
      if (isFileProtocol()) throw new Error("以 file:// 打开时无法调用检索服务，请运行 node serve.mjs");
      throw e;
    });
  }

  // ---------- 本地记忆：阅读进度 / 最近阅读 ----------
  var PROG_KEY = "classics.progress";
  var RECENT_KEY = "classics.recent";

  function getProgress(textId) {
    var m = readJSON(PROG_KEY, {});
    var v = m && m[textId];
    return typeof v === "number" && isFinite(v) ? v : null;
  }
  function setProgress(textId, block) {
    var m = readJSON(PROG_KEY, {});
    if (!m || typeof m !== "object") m = {};
    m[textId] = block;
    var keys = Object.keys(m);
    if (keys.length > 400) {
      keys.sort(function (a, b) { return (m[a] || 0) - (m[b] || 0); });
      // 简单裁剪：超过 400 条时重建（保留最近的键）
      m = {};
      keys.slice(-400).forEach(function (k) { m[k] = readJSON(PROG_KEY, {})[k]; });
    }
    writeJSON(PROG_KEY, m);
  }
  function getRecent() {
    var list = readJSON(RECENT_KEY, []);
    return Array.isArray(list) ? list.filter(function (r) { return r && r.textId; }) : [];
  }
  function touchRecent(entry) {
    var list = getRecent().filter(function (r) { return r.textId !== entry.textId; });
    list.unshift({
      textId: entry.textId,
      block: Number(entry.block) || 0,
      title: entry.title || "",
      book: entry.book || "",
      ts: Date.now(),
    });
    writeJSON(RECENT_KEY, list.slice(0, 12));
  }

  window.ClassicsData = {
    ROOT: ROOT,
    isFixture: !!validName,
    dataName: validName ? dataName : "",
    LIC_ORDER: LIC_ORDER,
    loadCatalog: loadCatalog,
    searchLocal: searchLocal,
    entryHay: entryHay,
    loadMeta: loadMeta,
    loadPart: loadPart,
    search: search,
    getProgress: getProgress,
    setProgress: setProgress,
    getRecent: getRecent,
    touchRecent: touchRecent,
    readJSON: readJSON,
    writeJSON: writeJSON,
  };
})();
