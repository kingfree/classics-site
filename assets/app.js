/*!
 * 经典文献对读站 · 前端（Vue 3）
 * 经典脚本（非 ES module）、无构建步骤，可直接以 file:// 打开。
 * 依赖：vendor/vue.global.prod.js（含运行时编译器）、data/index.js（索引）、
 *       vendor/opencc/t2cn.js（繁简转换，缺省时保持繁体原文）。
 * 按需载入：data/<book>/<key>.js（各版本文本）、data/<book>/catalog.js（书目）、
 *           data/dict.js（现代词典）、data/dict-classical.js（古汉语字书）。
 * 模板：index.html 里的 <script type="text/x-template">。
 */
(function () {
  "use strict";

  const IDX = window.CLASSICS_INDEX;
  const root = document.getElementById("app");
  if (!IDX || !IDX.books || !IDX.books.length) {
    root.innerHTML = '<div class="notice">未能载入数据索引 <code>data/index.js</code>。请先运行 <code>node site/build/build.mjs</code> 生成数据。</div>';
    return;
  }
  if (!window.Vue) {
    root.innerHTML = '<div class="notice">未能载入 <code>vendor/vue.global.prod.js</code>。</div>';
    return;
  }
  const Vue = window.Vue;

  // ---------- 常量 ----------
  const RAW_BOOK = IDX.books[0];
  const BOOK = Vue.reactive(JSON.parse(JSON.stringify(RAW_BOOK)));   // 展示用副本：繁简切换时原地改写
  const BID = BOOK.id;
  const UNITS = BOOK.units;
  const UNIT_TITLES = BOOK.unitTitles || [];
  const VERS = BOOK.versions.slice().sort((a, b) => a.year - b.year || (a.id < b.id ? -1 : 1));
  const VMAP = {};
  VERS.forEach((v) => { VMAP[v.key] = v; });
  const GROUPS = BOOK.groups;
  const GCOLOR = { "出土文獻": "var(--g0)", "傳世本": "var(--g1)", "古注": "var(--g2)", "參考": "var(--g3)" };
  const KIND_NAME = { base: "以经文为主", commentary: "经注合刊", ref: "参考文本" };
  const ALIGN_NAME = { marker: "底本自带章题", seq: "依章题顺序编号", auto: "程序自动比对", none: "未做章节对齐" };
  const ALIGN_DESC = {
    marker: "底本每章带有章题或章次，直接采用；章题讹误之处在校勘说明中注明。",
    seq: "章题有序但无通行章次，按出现顺序编号；章题讹误之处据经文校正。",
    auto: "底本无章题或章次不可用，由程序与通行本比对归章，偶有错位；重合度可作参考。",
    none: "非逐章文本（通论、研究资料等），只在版本详情页全文显示。"
  };
  const LAB = { zhu: "注", shu: "疏", yi: "義", rel: "相关" };
  const DEFAULT_BASE = VMAP["wangbi-ws"] ? "wangbi-ws" : (VERS.filter((v) => v.canBase)[0] || {}).key;

  // ---------- 偏好：筛选与视图状态，存 localStorage ----------
  const PREFIX = "classics." + BID + ".";
  const store = {
    get(k, d) { try { const v = window.localStorage.getItem(PREFIX + k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { window.localStorage.setItem(PREFIX + k, String(v)); } catch (e) { /* file:// 下可能不可用 */ } }
  };
  const PREF_KEYS = {
    base: "base", tx: "tx", zhu: "zhu", grp: "grp", dark: "dark", flip: "flip",
    tocOpen: "toc", sideOpen: "side", cardsOpen: "cards", dict: "dict", classical: "classical", scope: "scope", jing: "jing", simp: "simp"
  };
  const loadBool = (k, d) => { const v = store.get(PREF_KEYS[k], null); return v == null ? d : v === "1"; };
  const loadStr = (k, d) => { const v = store.get(PREF_KEYS[k], null); return v == null ? d : v; };
  const prefs = Vue.reactive({
    base: loadStr("base", DEFAULT_BASE),
    tx: loadBool("tx", false),            // 出土文献：false 释文原字，true 通行字
    zhu: loadBool("zhu", true),           // 阅读页是否显示注疏
    grp: loadStr("grp", "全部"),          // 侧栏分组
    dark: loadBool("dark", false),
    flip: loadBool("flip", false),        // 并排对照左右交换
    tocOpen: loadBool("tocOpen", true),
    sideOpen: loadBool("sideOpen", true),
    cardsOpen: loadBool("cardsOpen", true),
    dict: loadBool("dict", true),         // 划字查词
    classical: loadBool("classical", true), // 查词浮层里的古汉语字书
    scope: loadStr("scope", "all"),       // 检索范围
    jing: loadBool("jing", false),        // 检索：仅查经文
    simp: loadBool("simp", false)          // 繁简：true 用 OpenCC 显示简体
  });
  if (!VMAP[prefs.base] || !VMAP[prefs.base].canBase) prefs.base = DEFAULT_BASE;
  if (prefs.grp !== "全部" && GROUPS.indexOf(prefs.grp) < 0) prefs.grp = "全部";
  if (prefs.scope !== "base") prefs.scope = "all";
  Vue.watch(prefs, (v) => {
    for (const k in PREF_KEYS) store.set(PREF_KEYS[k], typeof v[k] === "boolean" ? (v[k] ? "1" : "0") : v[k]);
  });
  Vue.watch(() => prefs.dark, (v) => { document.documentElement.classList.toggle("dark", !!v); }, { immediate: true });

  // ---------- 繁简：OpenCC（vendor/opencc/t2cn.js，MIT） ----------
  // 原文不动；简体模式下正文与说明文字取转换后的副本（按原始对象缓存），切换时不重载数据。
  const OPENCC = window.OpenCC;
  let toSimp = null;
  if (OPENCC && OPENCC.Converter) {
    try { toSimp = OPENCC.Converter({ from: "t", to: "cn" }); } catch (e) { toSimp = null; }
  }
  if (prefs.simp && !toSimp) prefs.simp = false;
  const SKIP_KEYS = { group: 1, key: 1, file: 1, cov: 1, align: 1, kind: 1, id: 1, k: 1, url: 1 };
  function conv(s) { return typeof s === "string" && toSimp && prefs.simp ? toSimp(s) : s; }
  function deepConv(v, key) {
    if (typeof v === "string") return key && SKIP_KEYS[key] ? v : toSimp(v);
    if (Array.isArray(v)) return v.map((x) => deepConv(x, ""));
    if (v && typeof v === "object") {
      const o = {};
      for (const k in v) o[k] = deepConv(v[k], k);
      return o;
    }
    return v;
  }
  const CONV_CACHE = new WeakMap();
  function viewRec(raw) {
    if (!raw || !toSimp || !prefs.simp) return raw;
    let v = CONV_CACHE.get(raw);
    if (!v) { v = deepConv(raw, ""); CONV_CACHE.set(raw, v); }
    return v;
  }
  // 索引里的文字（版本名、章题、导言、朝代名）在响应式副本上原地改写，视图自动重算
  function applyBookScript() {
    const simp = !!(toSimp && prefs.simp), src = RAW_BOOK, dst = BOOK;
    const put = (o, k, v) => { if (typeof v === "string" && o[k] !== v) o[k] = v; };
    const txt = (v) => (simp ? toSimp(v) : v);
    ["title", "subtitle", "intro"].forEach((k) => put(dst, k, txt(src[k])));
    (src.unitTitles || []).forEach((t, i) => put(dst.unitTitles, i, txt(t)));
    (src.eras || []).forEach((e, i) => put(dst.eras[i], "name", txt(e.name)));
    (src.versions || []).forEach((sv, i) => {
      ["name", "short", "dateText", "desc", "caveat"].forEach((k) => put(dst.versions[i], k, txt(sv[k])));
    });
  }
  Vue.watch(() => prefs.simp, applyBookScript);
  applyBookScript();

  // ---------- 工具 ----------
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  const CN = "零一二三四五六七八九";
  function cn(n) {
    if (n < 10) return CN.charAt(n);
    if (n < 20) return "十" + (n % 10 ? CN.charAt(n % 10) : "");
    if (n < 100) return CN.charAt(Math.floor(n / 10)) + "十" + (n % 10 ? CN.charAt(n % 10) : "");
    return String(n);
  }
  function clamp(n, a, b) { return n < a ? a : n > b ? b : n; }
  function yearText(y) { return y < 0 ? "前" + (-y) : y + "年"; }
  function has(v, n) { return !!v && !!v.cov && v.cov.charAt(n - 1) === "1"; }
  function groupIndex(g) { return Math.max(0, GROUPS.indexOf(g)); }
  function gcolor(g) { return GCOLOR[g] || "var(--muted)"; }
  function chTitle(n) { return "第" + cn(n) + "章" + (UNIT_TITLES[n - 1] ? " · " + UNIT_TITLES[n - 1] : ""); }
  // 釋文 → 通行字：X（Y）→ Y
  function tongxing(s) { return s.replace(/[^\s（）〔〕]（([^（）]{1,4})）/g, "$1"); }
  // 释文显示：括注的通行字与底本符号（墨钉、句读、重文号等）用不同颜色标出，含义不作改动
  const SYM = /[●◯◍■∟∠〼﹦＝‧]/;
  function txMarkup(s) {
    return esc(s).replace(/（([^（）]{1,4})）/g, '（<span class="tx">$1</span>）').replace(/([●◯◍■∟∠〼﹦＝‧])/g, '<span class="sym">$1</span>');
  }
  const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007\u{20000}-\u{323AF}]/u;

  // ---------- 正文渲染 ----------
  function markUp(s, marks, cls) {
    let out = "", open = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charAt(i);
      if (SYM.test(ch)) {
        if (open) { out += "</span>"; open = false; }
        out += '<span class="sym">' + esc(ch) + "</span>";
        continue;
      }
      const m = !!marks[i];
      if (m !== open) { out += m ? '<span class="' + cls + '">' : "</span>"; open = m; }
      out += esc(ch);
    }
    if (open) out += "</span>";
    return out;
  }
  // 一个正文块的内部 HTML；<p> 外壳、标签与章题标签由模板渲染
  function blockInner(b, o, i) {
    o = o || {};
    if (b.k === "note") return esc(b.s); // 声明文本原样显示，不做释文/通行字转换
    const s = o.ancient && o.tx ? tongxing(b.s) : b.s;
    const m = o.marks ? o.marks[i] : null;
    if (m) return markUp(s, m, o.markCls || "d");
    if (o.ancient && !o.tx) return txMarkup(s);
    return esc(s);
  }
  function blocksView(blocks, o) {
    return (blocks || []).map((b, i) => ({ k: b.k, tag: b.tag || "", html: blockInner(b, o, i) }));
  }

  // ---------- 逐字比对（只比经文） ----------
  function normIdx(s) {
    let q = "";
    const idx = [];
    for (let i = 0; i < s.length; i++) if (CJK.test(s.charAt(i))) { q += s.charAt(i); idx.push(i); }
    return { q, idx };
  }
  function jingText(rec, n, tx) {
    const bs = rec.chapters[n] || [], parts = [], lens = [];
    for (const b of bs) {
      if (b.k !== "jing" && b.k !== "text") continue;
      const s = rec.ancient && tx ? tongxing(b.s) : b.s;
      parts.push(s); lens.push(s.length);
    }
    return { text: parts.join(""), lens };
  }
  function diffMarks(A, B) {
    const na = normIdx(A), nb = normIdx(B), a = na.q, b = nb.q, n = a.length, m = b.length;
    const ma = new Uint8Array(A.length), mb = new Uint8Array(B.length);
    if (n * m > 6000000) return { a: ma, b: mb, skipped: true };
    const W = m + 1, dp = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * W + j] = a.charCodeAt(i) === b.charCodeAt(j) ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
      }
    }
    let p = 0, q = 0;
    while (p < n && q < m) {
      if (a.charCodeAt(p) === b.charCodeAt(q)) { p++; q++; }
      else if (dp[(p + 1) * W + q] >= dp[p * W + q + 1]) { ma[na.idx[p]] = 1; p++; }
      else { mb[nb.idx[q]] = 1; q++; }
    }
    while (p < n) { ma[na.idx[p]] = 1; p++; }
    while (q < m) { mb[nb.idx[q]] = 1; q++; }
    return { a: ma, b: mb, skipped: false };
  }
  function splitMarks(marks, lens) {
    const out = [];
    let p = 0;
    for (const L of lens) { out.push(marks.subarray(p, p + L)); p += L; }
    return out;
  }
  function byBlock(rec, n, m) {
    const bs = rec.chapters[n] || [], out = {};
    let j = 0;
    for (let i = 0; i < bs.length; i++) if (bs[i].k === "jing" || bs[i].k === "text") out[i] = m[j++];
    return out;
  }
  function countMarks(m) { let c = 0; for (let i = 0; i < m.length; i++) c += m[i]; return c; }
  function defaultCmp(n, baseKey) {
    const bv = VMAP[baseKey];
    const same = VERS.filter((v) => v.key !== baseKey && v.align !== "none" && has(v, n) && v.group === bv.group);
    const any = VERS.filter((v) => v.key !== baseKey && v.align !== "none" && has(v, n));
    return (same[0] || any[0] || {}).key || "";
  }

  // ---------- 数据载入（按需插入 <script>，file:// 下可用） ----------
  const loading = {};
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("无法载入 " + src));
      document.head.appendChild(s);
    });
  }
  function loadOnce(name, src, pick) {
    const hit = pick();
    if (hit) return Promise.resolve(hit);
    if (loading[name]) return loading[name];
    loading[name] = loadScript(src).then(() => {
      const v = pick();
      if (v) return v;
      delete loading[name];
      throw new Error("数据文件已载入但未找到内容：" + src);
    }, (err) => { delete loading[name]; throw err; });
    return loading[name];
  }
  const textOf = (key) => ((window.CLASSICS_TEXT || {})[BID] || {})[key];
  function loadVersion(key) {
    if (textOf(key)) return Promise.resolve(textOf(key));
    if (loading[key]) return loading[key];
    const v = VMAP[key];
    if (!v) return Promise.reject(new Error("没有这个版本：" + key));
    loading[key] = loadScript(v.file).then(() => {
      const rec = textOf(key);
      if (rec) return rec;
      delete loading[key];
      throw new Error("数据文件已载入但未找到版本：" + key);
    }, (err) => { delete loading[key]; throw err; });
    return loading[key];
  }
  const loadCatalog = () => loadOnce("catalog", "data/" + BID + "/catalog.js", () => (window.CLASSICS_CATALOG || {})[BID]);
  const loadDictData = () => loadOnce("dict", "data/dict.js", () => window.CLASSICS_DICT);
  const loadClassicalData = () => loadOnce("dict-classical", "data/dict-classical.js", () => window.CLASSICS_DICT_CLASSICAL);

  // ---------- 路由 ----------
  let VIEWS = {};
  const route = Vue.reactive({ view: "read", arg: "", q: {} });
  function parseHash() {
    const h = location.hash.replace(/^#\/?/, "");
    const qi = h.indexOf("?");
    const path = qi < 0 ? h : h.slice(0, qi);
    const q = {};
    if (qi >= 0) {
      h.slice(qi + 1).split("&").forEach((kv) => {
        if (!kv) return;
        const i = kv.indexOf("=");
        const k = i < 0 ? kv : kv.slice(0, i);
        try { q[decodeURIComponent(k)] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1)); } catch (e) { /* 忽略坏参数 */ }
      });
    }
    const seg = path.split("/");
    return { view: seg[0] || "read", arg: seg[1] || "", q };
  }
  function hashOf(view, arg, q) {
    let s = "#/" + view + (arg != null && arg !== "" ? "/" + arg : "");
    const qs = [];
    for (const k in q) if (q[k]) qs.push(encodeURIComponent(k) + "=" + encodeURIComponent(q[k]));
    if (qs.length) s += "?" + qs.join("&");
    return s;
  }
  // 返回 false 表示地址没变（调用方需要自己重做一遍）
  function go(view, arg, q) {
    const s = hashOf(view, arg, q);
    if (location.hash === s) return false;
    location.hash = s;
    return true;
  }
  function applyHash() {
    let r = parseHash();
    if (!VIEWS[r.view]) r = { view: "read", arg: r.arg, q: r.q };
    if (route.view === r.view && route.arg === r.arg && JSON.stringify(route.q) === JSON.stringify(r.q)) return;
    route.view = r.view; route.arg = r.arg; route.q = r.q;
    const b = r.q.base;
    if (b && VMAP[b] && VMAP[b].canBase && b !== prefs.base) prefs.base = b;
    const keep = {};
    for (const k in r.q) if (k !== "v") keep[k] = r.q[k];
    store.set("last", hashOf(r.view, r.arg, keep));
  }
  function readHref(n, base, cmp, focus) {
    let s = "#/read/" + n + "?base=" + encodeURIComponent(base || prefs.base);
    if (cmp) s += "&cmp=" + encodeURIComponent(cmp);
    if (focus) s += "&v=" + encodeURIComponent(focus);
    return s;
  }
  function setBase(key) {
    if (!VMAP[key] || !VMAP[key].canBase) return;
    prefs.base = key;
    if (route.view === "read") {
      const n = clamp(parseInt(route.arg, 10) || 1, 1, UNITS);
      const cmp = route.q.cmp && route.q.cmp !== key ? route.q.cmp : "";
      go("read", n, { base: key, cmp });
    }
  }

  // ---------- 侧栏卡片：同章他本 ----------
  const CardItem = {
    name: "card-item",
    template: "#tpl-card",
    props: {
      v: { type: Object, required: true },
      n: { type: Number, required: true },
      open: { type: Boolean, default: false },
      tx: { type: Boolean, default: false }
    },
    data() { return { raw: null, err: "" }; },
    computed: {
      rec() { return viewRec(this.raw); },
      html() {
        const rec = this.rec, v = this.v, n = this.n;
        if (!rec) return "";
        const blocks = rec.chapters[n] || [];
        const sim = rec.sim ? rec.sim[n] : null;
        let h = '<div class="cmeta"><span class="badge g' + groupIndex(v.group) + '">' + esc(conv(v.group)) + "</span><span>" + esc(v.dateText) + "</span><span>" + (ALIGN_NAME[rec.align] || "") + "</span>";
        if (sim != null) h += '<span title="该章经文的三字片段落在王弼本同章经文中的比例；低值表示异文多，或自动归章可能有误">重合 ' + Math.round(sim * 100) + "%</span>";
        h += "</div>";
        h += blocks.length
          ? '<div class="blocks side-blocks">' + blocks.map((b, i) => '<p class="b b-' + b.k + '">' +
              (LAB[b.k] ? '<span class="lab">' + conv(LAB[b.k]) + "</span>" : "") +
              (b.tag ? '<span class="tag">' + esc(b.tag) + "</span>" : "") +
              blockInner(b, { ancient: rec.ancient, tx: this.tx }, i) + "</p>").join("") + "</div>"
          : '<p class="dim">此本无此章。</p>';
        h += '<div class="cact"><button class="btn ico sm" data-act="play" data-key="' + v.key + '" title="加入播放列表并朗读此本本章">▶</button>' +
          '<button class="btn" data-act="cmp" data-key="' + v.key + '">并排对照</button>' +
          (v.canBase ? '<button class="btn" data-act="setbase" data-key="' + v.key + '">设为底本</button>' : "") +
          '<a href="#/version/' + v.key + '">版本详情</a></div>';
        return h;
      }
    },
    watch: {
      open: { immediate: true, handler(v) { if (v) this.load(); } }
    },
    beforeCreate() { this.pending = false; },
    methods: {
      load() {
        if (this.raw || this.pending) return;
        this.pending = true;
        loadVersion(this.v.key).then((rec) => { this.pending = false; this.raw = rec; })
          .catch((err) => { this.pending = false; this.err = err && err.message ? err.message : String(err); });
      },
      onToggle(e) { if (e.target && e.target.open) this.load(); }
    }
  };

  // ---------- 阅读页 ----------
  const ReadView = {
    name: "read-view",
    template: "#tpl-read",
    props: { route: { type: Object, required: true } },
    data() { return { raw: null, cmpRaw: null, loading: true, err: "", tocDrawer: false }; },
    computed: {
      rec() { return viewRec(this.raw); },
      cmpRec() { return viewRec(this.cmpRaw); },
      n() { return clamp(parseInt(this.route.arg, 10) || 1, 1, UNITS); },
      baseKey() { return prefs.base; },
      baseV() { return VMAP[this.baseKey]; },
      cmpKey() {
        const c = this.route.q.cmp;
        return c && VMAP[c] && VMAP[c].align !== "none" && c !== this.baseKey ? c : "";
      },
      focus() { return this.route.q.v || ""; },
      loadKey() { return this.n + "|" + this.baseKey + "|" + this.cmpKey; },
      part() { return this.rec ? (this.rec.parts || {})[this.n] || "" : ""; },
      title() { return UNIT_TITLES[this.n - 1] || ""; },
      alignName() { return this.rec ? ALIGN_NAME[this.rec.align] || "" : ""; },
      blocks() { return this.rec ? this.rec.chapters[this.n] || [] : []; },
      mainBlocks() { return blocksView(this.blocks, { ancient: this.rec.ancient, tx: prefs.tx }); },
      cmp() {
        if (!this.rec || !this.cmpRec || this.cmpRec.key !== this.cmpKey || !this.blocks.length) return null;
        const n = this.n, tx = prefs.tx;
        const A = jingText(this.rec, n, tx), B = jingText(this.cmpRec, n, tx);
        const d = diffMarks(A.text, B.text);
        const ma = byBlock(this.rec, n, splitMarks(d.a, A.lens)), mb = byBlock(this.cmpRec, n, splitMarks(d.b, B.lens));
        const col = (rec, key, marks) => {
          const v = VMAP[key];
          return { key, name: v.name, dateText: v.dateText, blocks: blocksView(rec.chapters[n] || [], { ancient: rec.ancient, tx, marks, markCls: "d" }) };
        };
        return {
          cols: [col(this.rec, this.baseKey, ma), col(this.cmpRec, this.cmpKey, mb)],
          stat: d.skipped
            ? "两栏经文过长，未逐字比对。"
            : "左 " + countMarks(d.a) + " 字、右 " + countMarks(d.b) + " 字不同（只比经文）"
        };
      },
      missingAlts() {
        const n = this.n, bk = this.baseKey;
        return VERS.filter((v) => v.key !== bk && v.canBase && v.align !== "none" && has(v, n));
      },
      sideCards() {
        const n = this.n, bk = this.baseKey;
        return VERS.filter((v) => v.key !== bk && v.align !== "none" && has(v, n))
          .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.year - b.year);
      },
      chips() {
        const cards = this.sideCards, out = [{ g: "全部", n: cards.length }];
        GROUPS.forEach((g) => {
          const c = cards.filter((v) => v.group === g).length;
          if (c) out.push({ g, n: c });
        });
        return out;
      },
      visibleCards() {
        const g = prefs.grp, cards = this.sideCards;
        if (g === "全部") return cards;
        const f = cards.filter((v) => v.group === g);
        return f.length ? f : cards;
      },
      absent() {
        const n = this.n, bk = this.baseKey;
        return VERS.filter((v) => v.key !== bk && v.align !== "none" && !has(v, n));
      },
      cmpBaseOptions() {
        const n = this.n;
        return VERS.filter((v) => v.canBase && v.align !== "none" && has(v, n));
      },
      cmpOtherOptions() {
        const n = this.n, bk = this.baseKey;
        return VERS.filter((v) => v.key !== bk && v.align !== "none" && has(v, n));
      }
    },
    watch: {
      loadKey: { immediate: true, handler() { this.load(); } }
    },
    // 注意：immediate 监视器在 created 之前执行，实例字段要在 beforeCreate 里初始化
    beforeCreate() { this.token = 0; },
    methods: {
      load() {
        const token = (this.token = this.token + 1);
        this.tocDrawer = false;
        const baseKey = this.baseKey, cmpKey = this.cmpKey;
        if (!this.raw || this.raw.key !== baseKey) { this.raw = null; this.loading = true; }
        if (!this.cmpRaw || this.cmpRaw.key !== cmpKey) this.cmpRaw = null;
        this.err = "";
        const jobs = [loadVersion(baseKey)];
        if (cmpKey) jobs.push(loadVersion(cmpKey));
        Promise.all(jobs).then((res) => {
          if (token !== this.token) return;
          this.raw = res[0];
          this.cmpRaw = cmpKey ? res[1] : null;
          this.loading = false;
          if (!cmpKey) window.scrollTo(0, 0);
          this.focusCard();
        }).catch((err) => {
          if (token !== this.token) return;
          this.loading = false;
          this.err = err && err.message ? err.message : String(err);
        });
      },
      // 地址里带 ?v=<版本> 时，把侧栏滚动到那一张卡片
      focusCard() {
        const focus = this.focus;
        if (!focus) return;
        this.$nextTick(() => {
          const box = this.$refs.cards;
          if (!box) return;
          const el = box.querySelector('.card[data-key="' + focus + '"]');
          const panel = box.closest(".side");
          if (!el || !panel) return;
          const top = el.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
          panel.scrollTop = Math.max(0, top - panel.clientHeight / 3);
        });
      },
      readHref(n) { return readHref(n, this.baseKey, this.cmpKey); },
      goChapter(n) { go("read", clamp(n, 1, UNITS), { base: this.baseKey, cmp: this.route.q.cmp }); },
      // key 为空：当前已在对照则关闭，否则用默认对栏打开
      openCmp(key) {
        if (key) { go("read", this.n, { base: this.baseKey, cmp: key }); return; }
        if (this.cmpKey) { go("read", this.n, { base: this.baseKey }); return; }
        const k = defaultCmp(this.n, this.baseKey);
        if (k) go("read", this.n, { base: this.baseKey, cmp: k });
      },
      setCmpBase(key) {
        if (!VMAP[key] || !VMAP[key].canBase) return;
        const cmp = this.route.q.cmp === key ? defaultCmp(this.n, key) : this.route.q.cmp;
        go("read", this.n, { base: key, cmp });
      },
      setCmpOther(key) { go("read", this.n, { base: this.baseKey, cmp: key }); },
      setBase(key) { setBase(key); },
      onCardsClick(e) {
        const t = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
        if (!t || t.disabled) return;
        const act = t.getAttribute("data-act"), key = t.getAttribute("data-key");
        if (act === "cmp" && key) this.openCmp(key);
        else if (act === "setbase" && key) setBase(key);
        else if (act === "play" && key) playNow(key, this.n);
      }
    }
  };

  // ---------- 版本脉络 ----------
  function matrixHtml() {
    let h = '<div class="mx-wrap"><div class="mx-row mx-head"><span class="mx-name">版本 ＼ 章次</span><span class="mx-cells">';
    for (let i = 1; i <= UNITS; i++) h += "<span>" + (i % 10 === 1 || i === UNITS ? i : "") + "</span>";
    h += "</span></div>";
    VERS.forEach((v) => {
      h += '<div class="mx-row" style="--c:' + gcolor(v.group) + '"><span class="mx-name"><a href="#/version/' + v.key + '" title="' + esc(v.name + " · " + v.dateText) + '">' + esc(v.short) + '</a></span><span class="mx-cells">';
      if (v.align === "none") {
        h += '<span class="dim" style="background:none;width:auto;height:auto;line-height:11px;font-size:12px">未做章节对齐</span>';
      } else {
        for (let n = 1; n <= UNITS; n++) {
          if (has(v, n)) h += '<a class="on" href="' + (v.canBase ? readHref(n, v.key) : readHref(n, prefs.base, "", v.key)) + '" title="' + esc(chTitle(n) + " · " + v.name) + '"></a>';
          else h += '<i title="' + esc(chTitle(n) + "：" + v.short + "未收") + '"></i>';
        }
      }
      h += "</span></div>";
    });
    return h + "</div>";
  }
  function timelineHtml(hl, width) {
    const MINY = -500, MAXY = 2030, PAD = 46, LANE = 30, TOP = 34, AXIS = 30;
    const W = clamp((width || 1400) - 110, 1100, 1440);
    const X = (y) => PAD + (y - MINY) / (MAXY - MINY) * (W - 2 * PAD);
    const lanes = [], pos = {};
    VERS.forEach((v) => {
      const x = X(v.year), w = v.short.length * 14 + 30;
      let lane = 0;
      const rev = x + w > W - 8;                      // 贴近右缘的节点把标签放到圆点左侧
      const a = rev ? x - w : x, b = rev ? x + 14 : x + w;
      while (lanes[lane] && lanes[lane].some((iv) => iv[0] < b + 8 && a - 8 < iv[1])) lane++;
      (lanes[lane] = lanes[lane] || []).push([a, b]);
      pos[v.key] = { x, lane, rev };
    });
    const H = TOP + lanes.length * LANE + 14 + AXIS, axisY = H - AXIS;
    let h = '<div class="page wide"><h1>版本脉络</h1><p class="intro">' + esc(BOOK.intro) + "</p>";
    h += '<div class="tl-wrap"><div class="tl" style="width:' + W + "px;height:" + H + 'px">';
    BOOK.eras.forEach((e) => {
      const l = X(e.from), r = X(e.to);
      h += '<div class="tl-era" style="left:' + l + "px;width:" + (r - l) + 'px"><span>' + esc(e.name) + "</span></div>";
    });
    h += '<div class="tl-axis" style="top:' + axisY + 'px"></div>';
    for (let y = -500; y <= 2000; y += 100) {
      if (y === 0) continue;
      h += '<span class="tl-tick" style="left:' + X(y) + "px;top:" + (axisY + 5) + 'px">' + yearText(y) + "</span>";
    }
    VERS.forEach((v) => {
      const p = pos[v.key], top = TOP + p.lane * LANE;
      h += '<a class="tl-node' + (p.rev ? " rev" : "") + (v.key === hl ? " hl" : "") + '" href="#/version/' + v.key + '" style="left:' + (p.rev ? p.x + 9 : p.x - 4) + "px;top:" + top + "px;--c:" + gcolor(v.group) +
        '" title="' + esc(v.name + " · " + v.dateText) + '"><span class="ln" style="height:' + (axisY - top - 13) + 'px"></span><span class="dot"></span><span class="lb">' + esc(v.short) + "</span></a>";
    });
    h += "</div></div>";
    h += '<div class="legend">' + GROUPS.map((g) => '<span><i style="background:' + gcolor(g) + '"></i>' + esc(conv(g)) + "</span>").join("") +
      '<span class="dim">按年代排列，点击查看详情</span></div>';
    h += "<h2>收录情况</h2><p class=\"dim\">每格一章，点击进入。</p>" + matrixHtml();
    return h + "</div>";
  }
  const TimelineView = {
    name: "timeline-view",
    template: "#tpl-timeline",
    props: { route: { type: Object, required: true } },
    data() { return { winW: window.innerWidth || 1400 }; },
    computed: {
      html() { return timelineHtml(this.route.q.hl || "", this.winW); }
    },
    mounted() {
      this.onResize = () => { this.winW = window.innerWidth || 1400; };
      window.addEventListener("resize", this.onResize);
    },
    unmounted() { window.removeEventListener("resize", this.onResize); }
  };

  // ---------- 版本详情 ----------
  const FM_FIELDS = [["题名", "title"], ["撰者", "author"], ["版本", "edition"], ["来源", "source"], ["网址", "url"], ["许可", "license"], ["取得日期", "retrieved"], ["转换", "converter"], ["备注", "note"]];
  const KIND_TEXT = { jing: "经", zhu: "注", shu: "疏", yi: "義", text: "正文", rel: "相关" };
  const VersionView = {
    name: "version-view",
    template: "#tpl-version",
    props: { route: { type: Object, required: true } },
    data() { return { raw: null, err: "" }; },
    computed: {
      rec() { return viewRec(this.raw); },
      key() { return this.route.arg; },
      v() { return VMAP[this.key] || null; },
      kindName() { return this.v ? KIND_NAME[this.v.kind] || "" : ""; },
      alignName() { return this.rec ? ALIGN_NAME[this.rec.align] || "" : ""; },
      alignDesc() { return this.rec ? ALIGN_DESC[this.rec.align] || "" : ""; },
      covText() {
        const rec = this.rec;
        if (!rec) return "";
        const kinds = (rec.counts && rec.counts.kinds) || {};
        const ktext = Object.keys(kinds).map((k) => (conv(KIND_TEXT[k]) || k) + " " + kinds[k] + " 段").join("、");
        const head = rec.order.length
          ? "共 " + rec.order.length + " 章、" + rec.counts.chars + " 字" + (ktext ? "（" + ktext + "）" : "") + "。"
          : "未做章节对齐，共 " + rec.counts.chars + " 字。";
        return head + "色块越深，与王弼本同章重合度越高。";
      },
      fmList() {
        const fm = (this.rec && this.rec.fm) || {};
        return FM_FIELDS.map((p) => [p[0], fm[p[1]]]).filter((p) => !!p[1]);
      }
    },
    watch: {
      key: { immediate: true, handler() { this.load(); } }
    },
    beforeCreate() { this.token = 0; },
    methods: {
      load() {
        const token = (this.token = this.token + 1), key = this.key;
        this.raw = null;
        if (!VMAP[key]) { this.err = "没有这个版本：" + key; return; }
        this.err = "";
        loadVersion(key).then((rec) => {
          if (token !== this.token) return;
          this.raw = rec;
          window.scrollTo(0, 0);
        }).catch((err) => {
          if (token !== this.token) return;
          this.err = err && err.message ? err.message : String(err);
        });
      },
      simOf(i) { return this.rec && this.rec.sim ? this.rec.sim[i] : null; },
      simStyle(i) { const s = this.simOf(i); return s == null ? 0.3 : s; },
      simText(i) { const s = this.simOf(i); return s == null ? "" : " · 与王弼本此章重合度 " + Math.round(s * 100) + "%"; },
      chTitle(n) { return chTitle(n); },
      unitHref(i) { const v = this.v; return v && v.canBase ? readHref(i, v.key) : readHref(i, prefs.base, "", this.key); },
      readHref(n, base) { return readHref(n, base); },
      snippet(nn) {
        const rec = this.rec;
        if (!rec) return "";
        const all = rec.chapters[nn] || [];
        const bs = all.filter((b) => b.k === "jing" || b.k === "text");
        const s = bs.map((b) => b.s).join("") || all.map((b) => b.s).join("");
        return s.slice(0, 44);
      },
      blockHtml(b) { return blockInner(b, { ancient: this.rec.ancient, tx: prefs.tx }); }
    }
  };

  // ---------- 检索 ----------
  function snippet(s, terms) {
    const low = s.toLowerCase();
    let p = -1;
    terms.forEach((t) => { const i = low.indexOf(t); if (i >= 0 && (p < 0 || i < p)) p = i; });
    if (p < 0) p = 0;
    const a = Math.max(0, p - 24), b = Math.min(s.length, p + 48);
    let html = esc((a > 0 ? "…" : "") + s.slice(a, b) + (b < s.length ? "…" : ""));
    terms.forEach((t) => { html = html.split(esc(t)).join("<mark>" + esc(t) + "</mark>"); });
    return html;
  }
  function searchTerms(q) { return String(q).toLowerCase().split(/\s+/).filter(Boolean).map(conv); }
  function collect(rec, terms, jingOnly) {
    const hits = [];
    const scan = (blocks, n, where) => {
      for (const b of blocks || []) {
        if (jingOnly && b.k !== "jing" && b.k !== "text") continue;
        const s = rec.ancient && b.k !== "note" ? tongxing(b.s) : b.s;
        const low = s.toLowerCase();
        if (terms.every((t) => low.indexOf(t) >= 0)) hits.push({ n, k: b.k, s, where });
      }
    };
    rec.order.forEach((n) => scan(rec.chapters[n], n, ""));
    (rec.extra || []).forEach((ex) => scan(ex.paras, null, ex.title || "序"));
    return { key: rec.key, hits };
  }
  const SearchView = {
    name: "search-view",
    template: "#tpl-search",
    props: { route: { type: Object, required: true } },
    data() { return { formQ: "", raw: [], progress: "" }; },
    computed: {
      q() { return String(this.route.q.q || "").trim(); },
      baseShort() { return VMAP[prefs.base].short; },
      total() { let t = 0; this.raw.forEach((r) => { t += r.hits.length; }); return t; },
      withHits() { let n = 0; this.raw.forEach((r) => { if (r.hits.length) n++; }); return n; },
      results() {
        const terms = searchTerms(this.q);
        return this.raw.filter((r) => r.error || r.hits.length).map((r) => {
          const v = VMAP[r.key];
          return {
            key: r.key, name: v.name, dateText: v.dateText, hits: r.hits, error: r.error || "",
            shown: r.hits.slice(0, 60).map((h) => ({
              href: h.n != null ? (v.canBase ? readHref(h.n, r.key) : readHref(h.n, prefs.base, "", r.key)) : "#/version/" + r.key,
              sn: h.n != null ? "第" + cn(h.n) + "章" : "附",
              sk: conv(LAB[h.k]) || (h.n == null ? h.where : ""),
              html: snippet(h.s, terms)
            }))
          };
        });
      }
    },
    watch: {
      "route.q": {
        immediate: true,
        deep: true,
        handler(v) {
          this.formQ = String(v.q || "").trim();
          this.syncing = true;
          if (v.scope === "base" || v.scope === "all") prefs.scope = v.scope;
          if (v.jing === "1") prefs.jing = true; else if (v.jing === "0") prefs.jing = false;
          this.syncing = false;
          this.run();
        }
      }
    },
    beforeCreate() {
      this.token = 0;
      this.syncing = false;
    },
    created() {
      this.unwatch = [
        Vue.watch(() => prefs.scope, () => this.onPref()),
        Vue.watch(() => prefs.jing, () => this.onPref()),
        Vue.watch(() => prefs.simp, () => this.run())
      ];
    },
    unmounted() { (this.unwatch || []).forEach((f) => f()); },
    mounted() { if (!this.q && this.$refs.sq) this.$refs.sq.focus(); },
    methods: {
      navigate(q) { return go("search", "", { q, scope: prefs.scope === "base" ? "base" : "", jing: prefs.jing ? "1" : "" }); },
      // 改了范围或"仅查经文"：地址带上新参数并重查
      onPref() {
        if (this.syncing || !this.q) return;
        if (!this.navigate(this.q)) this.run();
      },
      submit() {
        const q = this.formQ.trim();
        if (!q) { if (this.$refs.sq) this.$refs.sq.focus(); return; }
        if (!this.navigate(q)) this.run();
      },
      run() {
        const token = (this.token = this.token + 1), q = this.q;
        this.raw = [];
        if (!q) { this.progress = ""; return; }
        const terms = searchTerms(q);
        const keys = prefs.scope === "base" ? [prefs.base] : VERS.map((v) => v.key);
        let i = 0;
        const step = () => {
          if (token !== this.token) return;
          if (i >= keys.length) { this.progress = ""; return; }
          const key = keys[i++];
          this.progress = "载入中 " + i + "/" + keys.length + " …";
          loadVersion(key).then((rec) => {
            if (token !== this.token) return;
            this.raw.push(collect(viewRec(rec), terms, prefs.jing));
            step();
          }).catch((err) => {
            if (token !== this.token) return;
            this.raw.push({ key, hits: [], error: err && err.message ? err.message : String(err) });
            step();
          });
        };
        step();
      }
    }
  };

  // ---------- 书目 ----------
  const CatalogView = {
    name: "catalog-view",
    template: "#tpl-catalog",
    props: { route: { type: Object, required: true } },
    data() { return { raw: null, err: "" }; },
    computed: {
      cat() { return viewRec(this.raw); },
      k() {
        const c = (this.cat && this.cat.counts) || {};
        return { total: 0, obtained: 0, substitute: 0, notDownloaded: 0, modernCopyrighted: 0, textFiles: 0, ...c };
      }
    },
    created() {
      loadCatalog().then((c) => { this.raw = c; window.scrollTo(0, 0); })
        .catch((err) => { this.err = err && err.message ? err.message : String(err); });
    },
    methods: {
      isNo(b) { return /未下载/.test(b.status || ""); }
    }
  };

  // ---------- 说明 ----------
  const AboutView = {
    name: "about-view",
    template: "#tpl-about",
    props: { route: { type: Object, required: true } },
    data() { return { k: null }; },
    computed: {
      cntText() {
        const k = this.k;
        if (!k) return "";
        return "共 " + k.total + " 种：已获取 " + (k.obtained || 0) + "、替代文本 " + (k.substitute || 0) + "、未下载 " + (k.notDownloaded || 0) + "（现代版权专著 " + (k.modernCopyrighted || 0) + "），详见“书目”页。";
      }
    },
    created() {
      loadCatalog().then((c) => { const k = c.counts || {}; if (k.total != null) this.k = k; }).catch(() => { /* 载入失败时保留默认说明 */ });
    }
  };

  // ---------- 划字查词 ----------
  const MAX_SEL = 24, MAX_WORD = 8, MAX_WORDS = 12;
  const dictState = Vue.reactive({
    open: false, x: 0, y: 0, loading: false, err: "", note: "",
    clsLoading: false, clsErr: "", ruby: [], chars: [], words: [], classical: [], expanded: {}
  });
  function fmtPinyin(p) {
    const out = [];
    String(p || "").split(/[、,，\s]+/).forEach((v) => { v = v.trim(); if (v && out.indexOf(v) < 0) out.push(v); });
    if (!out.length) return "";
    return out.slice(0, 4).join(" ") + (out.length > 4 ? " …" : "");
  }
  const blankChar = (ch) => ({ ch, p: "", d: "", r: "", s: "", alt: "" });
  // 单字：先取本字自己的注音，释义缺失时回退到规范字（繁体、异体）
  function lookupChar(D, ch) {
    const e = D.chars[ch] || null, t = D.alias[ch] ? D.chars[D.alias[ch]] : null;
    if (!e && !t) return blankChar(ch);
    const d = (e && e.d) || (t && t.d) || "";
    return {
      ch,
      p: fmtPinyin((e && e.p) || (t && t.p)),
      d,
      r: (e && e.r) || (t && t.r) || "",
      s: (e && e.s) || (t && t.s) || "",
      alt: t && !(e && e.d) ? D.alias[ch] : ""
    };
  }
  // 词语：最长匹配切分（上限 MAX_WORD 字），去重
  function segmentWords(D, cps) {
    const out = [], seen = {};
    for (let i = 0; i < cps.length; ) {
      let hit = null, len = 0;
      for (let L = Math.min(MAX_WORD, cps.length - i); L >= 2; L--) {
        const w = cps.slice(i, i + L).join("");
        const key = D.words[w] ? w : (D.walias[w] && D.words[D.walias[w]] ? D.walias[w] : "");
        if (key) { hit = { w, key }; len = L; break; }
      }
      if (hit) {
        if (!seen[hit.key] && out.length < MAX_WORDS) {
          seen[hit.key] = 1;
          const e = D.words[hit.key];
          out.push({ w: hit.w, k: hit.key, p: e.p || "", d: e.d || "", e: e.e || "", x: e.x ? 1 : 0 });
        }
        i += len;
      } else i++;
    }
    return out;
  }
  function lookupClassical(K, chars) {
    const out = [];
    chars.forEach((ch) => {
      const e = K.chars[ch] || (K.alias[ch] ? K.chars[K.alias[ch]] : null);
      if (!e) return;
      out.push({ ch, head: K.chars[ch] ? "" : K.alias[ch], kq: e.kq || "", kx: e.kx || "", sq: e.sq || "", sw: e.sw || "", sd: e.sd || "", ey: e.ey || "" });
    });
    return out;
  }
  const DictPop = {
    name: "dict-pop",
    template: "#tpl-dict",
    data() { return { st: dictState }; },
    beforeCreate() { this.token = 0; this.anchor = null; this.uniq = []; },
    mounted() {
      this.onUp = (e) => this.onPointerUp(e);
      this.onKeyUp = (e) => this.onKeyUpEvt(e);
      this.onMove = () => this.reposition();
      document.addEventListener("mouseup", this.onUp);
      document.addEventListener("keyup", this.onKeyUp);
      window.addEventListener("scroll", this.onMove, true);
      window.addEventListener("resize", this.onMove);
      this.unwatch = [
        Vue.watch(() => prefs.dict, (v) => { if (!v) this.close(); }),
        Vue.watch(() => prefs.classical, (v) => { if (v && dictState.open && !dictState.classical.length) this.loadClassical(); })
      ];
    },
    unmounted() {
      document.removeEventListener("mouseup", this.onUp);
      document.removeEventListener("keyup", this.onKeyUp);
      window.removeEventListener("scroll", this.onMove, true);
      window.removeEventListener("resize", this.onMove);
      (this.unwatch || []).forEach((f) => f());
    },
    methods: {
      close() { dictState.open = false; },
      toggle(id) {
        const e = Object.assign({}, dictState.expanded);
        e[id] = !e[id];
        dictState.expanded = e;
      },
      onPointerUp(e) {
        const t = e.target;
        const inPop = !!(t && t.closest && t.closest(".dict-pop"));
        const sel = window.getSelection();
        const text = sel ? String(sel) : "";
        if (!text.trim()) { if (!inPop) this.close(); return; }
        if (inPop) return;
        if (t && t.closest && t.closest("input, textarea, select")) return;
        this.show(text, sel);
      },
      onKeyUpEvt(e) {
        if (e.key === "Escape") { this.close(); return; }
        const tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        const sel = window.getSelection();
        const text = sel ? String(sel) : "";
        if (text.trim()) this.show(text, sel);
      },
      show(text, sel) {
        if (!prefs.dict) return;
        let chars = Array.from(text).filter((c) => CJK.test(c));
        if (!chars.length) return;
        if (chars.length > MAX_SEL) { chars = chars.slice(0, MAX_SEL); dictState.note = "选区较长，只取前 " + MAX_SEL + " 字"; }
        else dictState.note = "";
        let rect;
        try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (err) { return; }
        if (!rect || (!rect.width && !rect.height)) return;
        this.anchor = { x: rect.left + window.scrollX, top: rect.top + window.scrollY, bottom: rect.bottom + window.scrollY };
        const token = (this.token = this.token + 1);
        // 注音按选区顺序逐字显示；单字与字书部分去重，避免同一个字重复列出
        const uniq = [], seen = {};
        chars.forEach((c) => { if (!seen[c]) { seen[c] = 1; uniq.push(c); } });
        this.uniq = uniq;
        dictState.expanded = {};
        dictState.ruby = chars.map((c) => ({ ch: c, p: "" }));
        dictState.chars = uniq.map(blankChar);
        dictState.words = [];
        dictState.classical = [];
        dictState.err = "";
        dictState.clsErr = "";
        dictState.open = true;
        dictState.loading = true;
        this.$nextTick(() => this.reposition());
        const cps = chars.slice();
        loadDictData().then((D) => {
          if (token !== this.token) return;
          dictState.ruby = chars.map((c) => ({ ch: c, p: lookupChar(D, c).p }));
          dictState.chars = this.uniq.map((c) => lookupChar(D, c));
          dictState.words = segmentWords(D, cps);
          dictState.loading = false;
        }).catch((err) => {
          if (token !== this.token) return;
          dictState.loading = false;
          dictState.err = err && err.message ? err.message : String(err);
        });
        if (prefs.classical) this.loadClassical();
      },
      loadClassical() {
        const token = this.token;
        dictState.clsLoading = true;
        dictState.clsErr = "";
        loadClassicalData().then((K) => {
          if (token !== this.token) return;
          dictState.classical = lookupClassical(K, dictState.chars.map((c) => c.ch));
          dictState.clsLoading = false;
        }).catch((err) => {
          if (token !== this.token) return;
          dictState.clsLoading = false;
          dictState.clsErr = err && err.message ? err.message : String(err);
        });
      },
      // 浮层定位在选区下方；下方放不下就放到上方；滚动、缩放时重新定位
      reposition() {
        if (!dictState.open || !this.anchor) return;
        const el = this.$el;
        if (!el || !el.offsetWidth) return;
        const w = el.offsetWidth, h = el.offsetHeight;
        const vw = window.innerWidth, vh = window.innerHeight, sx = window.scrollX, sy = window.scrollY;
        let x = this.anchor.x, y = this.anchor.bottom + 8;
        if (x + w > sx + vw - 8) x = sx + vw - w - 8;
        if (x < sx + 8) x = sx + 8;
        if (y + h > sy + vh - 8) {
          const above = this.anchor.top - h - 8;
          y = above >= sy + 8 ? above : Math.max(sy + 8, sy + vh - h - 8);
        }
        dictState.x = Math.round(x);
        dictState.y = Math.round(y);
      }
    }
  };

  // ---------- 全局朗读播放器（播放条常驻底部，跨视图继续播放） ----------
  const TTS = window.ClassicsTTS;
  const player = Vue.reactive({
    supported: !!(TTS && TTS.isSupported()),
    open: false, showList: false,
    list: [], idx: -1,
    state: "idle", msg: "", frac: 0, charIndex: 0, total: 0, subs: [], notes: 0,
    skipped: null,
    rate: 1, rates: [0.75, 1, 1.25, 1.5],
    model: TTS ? TTS.defaultModel : "tiny_3bit",
    models: TTS ? TTS.models().map((m) => ({ id: m.id, label: String(m.label || m.id).split("（")[0] })) : []
  });
  try { const r = parseFloat(window.localStorage.getItem("classics.tts.rate")); if (r > 0) player.rate = r; } catch (e) { /* 忽略 */ }
  let ttsCtl = null;

  // 朗读用本章文本：不随「释文/通行字」显示开关变化，朗读一律先按括注取通行字
  function chapterText(rec, n) {
    const bs = rec.chapters[n] || [];
    if (!bs.length) return "";
    const all = bs.map((b) => b.s);
    if (prefs.zhu) return all.join("\n");
    const main = bs.filter((b) => b.k !== "zhu" && b.k !== "shu" && b.k !== "yi" && b.k !== "rel").map((b) => b.s);
    return (main.length ? main : all).join("\n");
  }
  // 释文括注优先：X（Y）是整理者所加通行字、X〈Y〉是校改字，朗读取 Y、不读 X（仅出土释文）
  function readText(text, ancient) {
    const s = String(text == null ? "" : text);
    if (!ancient) return { text: s, notes: 0 };
    let notes = 0;
    const out = s.replace(/[^\s（）〔〕〈〉｛｝](?:（([^（）〈〉]{1,4})）|〈([^（）〈〉]{1,4})〉)/g, (m, a, b) => { notes++; return a || b; });
    return { text: out, notes: notes };
  }
  // 预设同音字表：字 → [同音字, 读音, 依据]；只用于朗读，不影响显示与检索。待校表不参与朗读。
  const READINGS = window.CLASSICS_TTS_READINGS || {};
  const PENDING = window.CLASSICS_TTS_READINGS_PENDING || {};
  function applyReadings(text) {
    const subs = new Map();
    let out = "";
    for (const ch of text) {
      const r = READINGS[ch];
      const to = r && (Array.isArray(r) ? r[0] : r);
      if (to && to !== ch) { out += to; subs.set(ch, (subs.get(ch) || 0) + 1); }
      else out += ch;
    }
    return {
      text: out,
      subs: [...subs].map(([ch, count]) => ({ ch, to: Array.isArray(READINGS[ch]) ? READINGS[ch][0] : READINGS[ch], count }))
        .sort((a, b) => b.count - a.count)
    };
  }
  function playerText() {
    const it = player.list[player.idx];
    if (!it) return "";
    return loadVersion(it.key).then((raw) => {
      const rec = viewRec(raw);
      const rd = readText(chapterText(rec, it.n), !!rec.ancient);
      const res = applyReadings(rd.text);
      player.notes = rd.notes;
      player.subs = res.subs;
      return res.text;
    });
  }
  function ensureEngine() {
    if (ttsCtl || !TTS) return ttsCtl;
    const el = document.getElementById("ttsEngine");
    if (!el) return null;
    ttsCtl = TTS.mount(el, {
      getText: playerText,
      label: "播放",
      model: player.model,
      rate: player.rate,
      rates: player.rates.slice(),
      onState(s, msg) { player.state = s; player.msg = msg || ""; },
      onProgress(info) { player.frac = info.fraction || 0; player.charIndex = info.charIndex || 0; player.total = info.total || 0; },
      onSkip(st) { player.skipped = st; },
      onError(m) { player.msg = m; },
      onDone() { advance(true); }
    });
    return ttsCtl;
  }
  function itemOf(key, n) {
    const v = VMAP[key];
    return { id: key + "#" + n, key, n, name: v ? v.name : key, short: v ? v.short : key, title: UNIT_TITLES[n - 1] || "" };
  }
  function enqueue(key, n) {
    const id = key + "#" + n;
    let i = player.list.findIndex((x) => x.id === id);
    if (i < 0) { player.list.push(itemOf(key, n)); i = player.list.length - 1; }
    return i;
  }
  function startCurrent() {
    const c = ensureEngine();
    if (!c) return;
    player.skipped = null;
    player.subs = [];
    player.notes = 0;
    try { c.stop(); } catch (e) { /* 忽略 */ }
    window.setTimeout(() => { try { c.start(); } catch (e) { /* 忽略 */ } }, 0);
  }
  function playNow(key, n) {
    player.open = true;
    if (!player.supported) { player.state = "unavailable"; player.msg = "朗读不可用：需经 HTTP 服务访问本页"; return; }
    player.idx = enqueue(key, n);
    startCurrent();
  }
  function advance(auto) {
    if (player.idx < player.list.length - 1) { player.idx++; startCurrent(); }
    else if (!auto) return;
  }
  function prevItem() { if (player.idx > 0) { player.idx--; startCurrent(); } }
  function playAt(i) { if (i >= 0 && i < player.list.length) { player.idx = i; startCurrent(); } }
  function removeAt(i) {
    const cur = player.idx;
    player.list.splice(i, 1);
    if (!player.list.length) { player.idx = -1; stopAll(); return; }
    if (i < cur) player.idx = cur - 1;
    else if (i === cur) { player.idx = Math.min(cur, player.list.length - 1); startCurrent(); }
  }
  function clearAll() { player.list = []; player.idx = -1; stopAll(); }
  function stopAll() {
    if (ttsCtl) { try { ttsCtl.stop(); } catch (e) { /* 忽略 */ } }
    player.frac = 0; player.charIndex = 0;
  }
  function togglePlay() {
    const c = ensureEngine();
    if (!c || player.idx < 0) return;
    if (player.state === "speaking" || player.state === "loading" || player.state === "paused") c.toggle();
    else startCurrent();
  }
  function setRate(r) {
    player.rate = r;
    const sel = document.querySelector("#ttsEngine [data-act=rate]");
    if (sel) { sel.value = String(r); sel.dispatchEvent(new Event("change", { bubbles: true })); }
  }
  function setModel(id) {
    const busy = player.state === "speaking" || player.state === "loading" || player.state === "paused";
    player.model = id;
    const sel = document.querySelector("#ttsEngine [data-act=model]");
    if (!sel) return;
    sel.value = id;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    if (busy) window.setTimeout(startCurrent, 80);
  }
  function currentChapter() {
    if (route.view === "read") return clamp(parseInt(route.arg, 10) || 1, 1, UNITS);
    const it = player.list[player.idx];
    return it ? it.n : 1;
  }
  function addChapterAll() {
    const n = currentChapter();
    VERS.filter((v) => has(v, n)).forEach((v) => enqueue(v.key, n));
    player.open = true;
    if (player.idx < 0) { player.idx = 0; startCurrent(); }
  }
  function enqueueVersion(key) {
    loadVersion(key).then((raw) => {
      const rec = viewRec(raw);
      (rec.order || []).forEach((n) => enqueue(key, n));
      player.open = true;
      if (player.idx < 0) { player.idx = 0; startCurrent(); }
    }).catch(() => { /* 载入失败时保持原列表 */ });
  }
  function hidePlayer() { stopAll(); player.open = false; player.showList = false; }
  Vue.watch(() => player.open, (v) => { document.documentElement.classList.toggle("has-player", !!v); });

  const PlayerBar = {
    name: "player-bar",
    template: "#tpl-player",
    data() { return { p: player }; },
    computed: {
      busy() { return player.state === "speaking" || player.state === "loading"; },
      title() {
        const it = player.list[player.idx];
        if (!it) return player.state === "unavailable" ? "朗读不可用" : "未在播放";
        return it.name + " · 第" + cn(it.n) + "章" + (it.title ? " · " + it.title : "");
      },
      skipTitle() {
        const st = player.skipped;
        if (!st || !st.items) return "";
        return st.items.slice(0, 12).map((x) => x.ch + "×" + x.count + (PENDING[x.ch] ? "（待校）" : "")).join("  ");
      },
      pendingSkip() {
        const st = player.skipped;
        return st && st.items ? st.items.filter((x) => PENDING[x.ch]).length : 0;
      },
      subsTitle() {
        return (player.subs || []).slice(0, 20).map((x) => x.ch + "→" + x.to + "×" + x.count).join("  ");
      },
      subsTotal() {
        return (player.subs || []).reduce((a, x) => a + (x.count || 0), 0);
      }
    },
    methods: {
      toggle: togglePlay, stop: stopAll, next: function () { advance(false); }, prev: prevItem,
      playAt, removeAt, clearAll, addChapterAll, setRate, setModel, hide: hidePlayer
    }
  };

  // ---------- 应用外壳 ----------
  VIEWS = { read: ReadView, timeline: TimelineView, version: VersionView, search: SearchView, catalog: CatalogView, about: AboutView };
  const App = {
    name: "app",
    template: "#tpl-app",
    data() { return { route }; },
    computed: {
      viewComp() { return VIEWS[route.view] || ReadView; },
      baseGroups() {
        return GROUPS.map((g) => ({ name: g, list: VERS.filter((v) => v.canBase && v.group === g) })).filter((g) => g.list.length);
      }
    },
    watch: {
      "route.view"() { window.scrollTo(0, 0); }
    },
    methods: {
      onBaseChange() { setBase(prefs.base); }
    },
    mounted() {
      this.onKey = (e) => {
        const tag = e.target && e.target.tagName;
        if (e.key === "Escape") { dictState.open = false; return; }
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === "/") { e.preventDefault(); go("search"); return; }
        if (route.view !== "read") return;
        const n = clamp(parseInt(route.arg, 10) || 1, 1, UNITS);
        if (e.key === "ArrowLeft" && n > 1) go("read", n - 1, { base: prefs.base, cmp: route.q.cmp });
        else if (e.key === "ArrowRight" && n < UNITS) go("read", n + 1, { base: prefs.base, cmp: route.q.cmp });
      };
      document.addEventListener("keydown", this.onKey);
    },
    unmounted() { document.removeEventListener("keydown", this.onKey); }
  };

  const app = Vue.createApp(App);
  const gp = app.config.globalProperties;
  gp.prefs = prefs;
  gp.units = UNITS;
  gp.unitTitles = UNIT_TITLES;
  gp.lab = LAB;
  gp.cn = cn;
  gp.has = has;
  gp.groupIndex = groupIndex;
  gp.gcolor = gcolor;
  gp.yearText = yearText;
  gp.t = conv;
  app.component("dict-pop", DictPop);
  app.component("card-item", CardItem);
  app.component("player-bar", PlayerBar);
  gp.playNow = playNow;
  gp.enqueueVersion = enqueueVersion;

  // ---------- 启动 ----------
  window.addEventListener("hashchange", applyHash);
  if (!location.hash || location.hash === "#" || location.hash === "#/") {
    const last = store.get("last", "");
    if (last && last !== "#/read/1") location.hash = last;   // 直接打开文件时回到上次的视图
  }
  applyHash();
  app.mount(root);
  root.setAttribute("data-ready", "1");
})();
