/* 经典文本库 · 统一对读数据层
 * 只认 data/compare/index.json、data/compare/<bookId>.json、data/compare/<bookId>/<key>.json。
 * 公开为 window.ClassicsCompare（原生全局脚本，无打包器）。
 */
(function () {
  "use strict";

  function root() {
    var d = window.ClassicsData;
    return (d && d.ROOT) || "data/";
  }
  function msgOf(e) { return e && e.message ? e.message : String(e); }

  // 本地开发禁用缓存；部署到 CDN 后交给 _headers 里的 Cache-Control。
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

  // ---------- index ----------
  var indexPromise = null;
  function loadIndex(force) {
    if (!force && indexPromise) return indexPromise;
    var url = root() + "compare/index.json";
    indexPromise = fetchJSON(url).then(function (raw) {
      var books = raw && typeof raw === "object" && raw.books && typeof raw.books === "object" ? raw.books : {};
      return { books: books };
    }).catch(function () {
      // 大多数书还没有对读配置：文件不存在或不可读时返回空表，不抛错
      return { books: {} };
    });
    return indexPromise;
  }

  // ---------- 单书配置 ----------
  var bookCache = new Map();
  function loadBook(bookId) {
    bookId = String(bookId || "");
    if (!bookId) return Promise.reject(new Error("缺少书目编号"));
    if (bookCache.has(bookId)) return bookCache.get(bookId);
    var url = root() + "compare/" + encodeURIComponent(bookId) + ".json";
    var p = fetchJSON(url).then(function (b) {
      if (!b || typeof b !== "object") throw new Error("对读数据格式无效");
      if (!Array.isArray(b.versions)) b.versions = [];
      if (!Array.isArray(b.units)) b.units = [];
      for (var i = 0; i < b.units.length; i++) {
        var u = b.units[i];
        if (!u || typeof u !== "object") { u = {}; b.units[i] = u; }
        var n = Number(u.n);
        u.n = isFinite(n) ? n : i + 1;
        if (!u.refs || typeof u.refs !== "object") u.refs = {};
        if (u.title == null) u.title = "";
      }
      b.units.sort(function (x, y) { return x.n - y.n; });
      if (!b.unitLabel) b.unitLabel = "";
      return b;
    }).catch(function (e) {
      bookCache.delete(bookId);
      if (e && e.status === 404) throw new Error("本书暂无对读数据（compare/" + bookId + ".json 不存在）");
      if (location.protocol === "file:") throw new Error("无法以 file:// 读取对读数据，请运行 node serve.mjs 后访问");
      throw new Error("对读数据载入失败：" + msgOf(e));
    });
    bookCache.set(bookId, p);
    return p;
  }

  // ---------- 块规范化 ----------
  // 契约：{t:"h", lv?, x} | {t:"p", x}；可选 k（jing / text / zhu / shu / yi / rel）
  function normalizeBlock(b) {
    if (!b || typeof b !== "object") return null;
    var x = b.x != null ? String(b.x) : "";
    if (!x) return null;
    var isH = b.t === "h";
    if (!isH && (b.t === "hr" || b.t === "img")) return null;
    if (!isH && !x.trim()) return null;
    var out = isH ? { t: "h", lv: 1, x: x } : { t: "p", x: x };
    if (isH) {
      var lv = Number(b.lv);
      out.lv = isFinite(lv) && lv >= 1 ? Math.min(6, Math.floor(lv)) : 1;
    }
    if (b.k != null && b.k !== "") out.k = String(b.k);
    return out;
  }
  function normalizeBlocks(arr) {
    var out = [];
    if (!Array.isArray(arr)) return out;
    for (var i = 0; i < arr.length; i++) {
      var nb = normalizeBlock(arr[i]);
      if (nb) out.push(nb);
    }
    return out;
  }

  // ---------- 版本文件（kind:inline） ----------
  var fileCache = new Map();
  function loadInlineFile(url) {
    if (fileCache.has(url)) return fileCache.get(url);
    var p = fetchJSON(url).then(function (j) {
      if (!j || typeof j !== "object") throw new Error("版本文件格式无效（" + url + "）");
      return j;
    }).catch(function (e) {
      fileCache.delete(url);
      if (e && e.status === 404) throw new Error("版本文件不存在（" + url + "）");
      if (location.protocol === "file:") throw new Error("无法以 file:// 读取版本文件，请运行 node serve.mjs 后访问");
      throw new Error("版本文件载入失败：" + msgOf(e));
    });
    fileCache.set(url, p);
    return p;
  }
  function inlineUrl(compareBook, v) {
    if (v.file) {
      var f = String(v.file);
      if (/^(data\/|https?:|\/)/.test(f)) return f;
      return root() + f.replace(/^\/+/, "");
    }
    return root() + "compare/" + encodeURIComponent(compareBook.bookId || "") + "/" + encodeURIComponent(v.key) + ".json";
  }

  // ---------- 单元载入 ----------
  var unitCache = new Map();
  function findVersion(compareBook, key) {
    var vs = compareBook && compareBook.versions ? compareBook.versions : [];
    for (var i = 0; i < vs.length; i++) if (vs[i] && vs[i].key === key) return vs[i];
    return null;
  }
  function findUnit(compareBook, n) {
    var us = compareBook && compareBook.units ? compareBook.units : [];
    n = Number(n);
    for (var i = 0; i < us.length; i++) if (us[i] && us[i].n === n) return us[i];
    return null;
  }
  function hasRef(unit, key) {
    return !!(unit && unit.refs && key && Object.prototype.hasOwnProperty.call(unit.refs, key));
  }

  function loadTextUnit(v, ref) {
    if (!Array.isArray(ref) || ref.length !== 2) return Promise.reject(new Error("块区间格式无效：" + JSON.stringify(ref)));
    var start = Number(ref[0]), end = Number(ref[1]);
    if (!isFinite(start) || !isFinite(end) || start < 0 || end <= start) {
      return Promise.reject(new Error("块区间无效：[" + ref[0] + ", " + ref[1] + ")"));
    }
    var Data = window.ClassicsData;
    if (!Data || !Data.loadMeta || !Data.loadPart) return Promise.reject(new Error("数据脚本 ClassicsData 未载入"));
    var textId = v.textId || v.key;
    return Data.loadMeta(textId).then(function (meta) {
      var parts = Array.isArray(meta.parts) ? meta.parts : [];
      var ranges = [], off = 0;
      for (var idx = 0; idx < parts.length; idx++) {
        var pt = parts[idx] || {};
        var cnt = Number(pt.blocks) || 0;
        var file = pt.file || ("p" + String(idx + 1).padStart(3, "0") + ".json.gz");
        ranges.push({ start: off, end: off + cnt, file: file });
        off += cnt;
      }
      var hits = ranges.filter(function (r) { return r.end > start && r.start < end; });
      if (!hits.length) return [];
      return Promise.all(hits.map(function (r) {
        return Data.loadPart(textId, r.file).then(function (json) {
          return { r: r, blocks: json && Array.isArray(json.blocks) ? json.blocks : [] };
        });
      })).then(function (loaded) {
        var out = [];
        for (var k = 0; k < loaded.length; k++) {
          var item = loaded[k], r = item.r, bl = item.blocks;
          var from = Math.max(start, r.start) - r.start;
          var to = Math.min(end, r.end) - r.start;
          if (from < 0) from = 0;
          if (to > bl.length) to = bl.length;
          for (var i = from; i < to; i++) {
            var nb = normalizeBlock(bl[i]);
            if (nb) out.push(nb);
          }
        }
        return out;
      });
    });
  }

  function loadInlineUnit(compareBook, v, ref) {
    var url = inlineUrl(compareBook, v);
    return loadInlineFile(url).then(function (j) {
      var units = j && j.units && typeof j.units === "object" ? j.units : {};
      var key = String(ref);
      if (!Object.prototype.hasOwnProperty.call(units, key)) return null;
      return normalizeBlocks(units[key]);
    });
  }

  function loadUnit(compareBook, versionKey, unitN) {
    if (!compareBook) return Promise.resolve(null);
    var v = findVersion(compareBook, versionKey);
    if (!v) return Promise.reject(new Error("版本不存在：" + (versionKey || "（未选）")));
    var unit = findUnit(compareBook, unitN);
    if (!unit) return Promise.resolve(null);
    // 该版本缺这个单元：refs 里没有这个 key
    if (!hasRef(unit, versionKey)) return Promise.resolve(null);
    var ref = unit.refs[versionKey];
    if (ref == null) return Promise.resolve(null);
    var cacheKey = (compareBook.bookId || "") + "|" + versionKey + "|" + unit.n;
    if (unitCache.has(cacheKey)) return unitCache.get(cacheKey);
    var p = (v.kind === "inline" ? loadInlineUnit(compareBook, v, ref) : loadTextUnit(v, ref))
      .catch(function (e) {
        unitCache.delete(cacheKey);
        throw e;
      });
    unitCache.set(cacheKey, p);
    return p;
  }

  // ---------- 字级 LCS 差异（仅两侧均为中文时启用） ----------
  var MAIN_KINDS = { jing: 1, text: 1 };
  function isMainBlock(b) {
    var k = b && b.k;
    return !k || !!MAIN_KINDS[k];
  }
  function isCJK(code) {
    return (code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3400 && code <= 0x4DBF) || (code >= 0xF900 && code <= 0xFAFF);
  }
  function blockText(b) { return String(b && b.x != null ? b.x : ""); }
  function cjkStats(blocks) {
    var cjk = 0, latin = 0;
    for (var bi = 0; bi < blocks.length; bi++) {
      var b = blocks[bi];
      if (!b || b.t !== "p" || !isMainBlock(b)) continue;
      var s = blockText(b);
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (isCJK(c)) cjk++;
        else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) latin++;
      }
    }
    return { cjk: cjk, latin: latin };
  }
  function mostlyCjk(st) { return st.cjk > 0 && st.cjk >= st.latin; }
  function zeroMarks(len) {
    var a = new Array(len);
    for (var i = 0; i < len; i++) a[i] = 0;
    return a;
  }
  function zerosOut(blocks) {
    var out = [];
    for (var i = 0; i < blocks.length; i++) {
      var s = blockText(blocks[i]);
      out.push({ x: s, d: zeroMarks(s.length) });
    }
    return out;
  }
  // 只比正文：取 t=p 且 k 为缺省 / jing / text 的块；比对对象为汉字，标点与空白不计
  function prepText(blocks) {
    var text = "", pos = [];
    for (var bi = 0; bi < blocks.length; bi++) {
      var b = blocks[bi];
      if (!b || b.t !== "p" || !isMainBlock(b)) continue;
      var s = blockText(b);
      for (var i = 0; i < s.length; i++) {
        if (isCJK(s.charCodeAt(i))) { text += s.charAt(i); pos.push([bi, i]); }
      }
    }
    return { text: text, pos: pos };
  }

  function diffBlocks(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return null;
    if (!a.length || !b.length) return null;
    if (!mostlyCjk(cjkStats(a)) || !mostlyCjk(cjkStats(b))) return null;
    var pa = prepText(a), pb = prepText(b);
    var n = pa.text.length, m = pb.text.length;
    if (n * m > 6000000 || n > 60000 || m > 60000) return null;
    var outA = zerosOut(a), outB = zerosOut(b);
    var W = m + 1;
    var dp = new Uint16Array((n + 1) * W);
    for (var i = n - 1; i >= 0; i--) {
      var ca = pa.text.charCodeAt(i);
      for (var j = m - 1; j >= 0; j--) {
        dp[i * W + j] = ca === pb.text.charCodeAt(j)
          ? dp[(i + 1) * W + j + 1] + 1
          : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
      }
    }
    function mark(pos, idx, out) {
      var bp = pos[idx];
      if (!bp) return;
      var d = out[bp[0]] && out[bp[0]].d;
      if (d && bp[1] < d.length) d[bp[1]] = 1;
    }
    var p = 0, q = 0;
    while (p < n && q < m) {
      if (pa.text.charCodeAt(p) === pb.text.charCodeAt(q)) { p++; q++; }
      else if (dp[(p + 1) * W + q] >= dp[p * W + q + 1]) { mark(pa.pos, p, outA); p++; }
      else { mark(pb.pos, q, outB); q++; }
    }
    while (p < n) { mark(pa.pos, p, outA); p++; }
    while (q < m) { mark(pb.pos, q, outB); q++; }
    return { a: outA, b: outB };
  }

  window.ClassicsCompare = {
    loadIndex: loadIndex,
    loadBook: loadBook,
    loadUnit: loadUnit,
    diffBlocks: diffBlocks,
    hasRef: hasRef,
    findVersion: findVersion,
    findUnit: findUnit,
    normalizeBlocks: normalizeBlocks,
  };
})();
