/*!
 * ClassicsTTS —— 经典文献「语音朗读」（本地离线 TTS，经典脚本，不依赖 Vue / 打包器）
 *
 * 引擎：anytts-zh 预编译 WASM（https://github.com/rgrluo/anytts-zh）
 *   - 代码：Apache License 2.0（衍生自 kantiai/kanti-tts；见 vendor/tts/LICENSE、NOTICE）
 *   - 预训练女声权重（BZNSYP 语料）：仅限非商业科研使用，不得商用
 *
 * 加载方式（相对站点根，不写死主机/端口）：
 *   <script src="assets/tts.js"></script>          // 本文件
 *   权重：fetch(new URL("vendor/tts/tiny_3bit.wasm", document.baseURI)) → WebAssembly.instantiate
 *   合成线程：new Worker(new URL("assets/tts-worker.js", document.baseURI))；不可用时退回主线程
 *
 * 运行环境要求：http(s) 协议（file:// 下浏览器禁止 fetch 本地 .wasm，朗读将显示为不可用）、
 *   WebAssembly、TextEncoder、fetch、Web Audio（AudioContext）；Worker 缺失时自动走主线程。
 *
 * 用法：
 *   var ctl = ClassicsTTS.mount(containerEl, {
 *     getText: function () { return "道可道，非常道。"; },   // 点击「朗读」时调用，可返回字符串或 Promise
 *     label: "朗读本章",
 *     onProgress: function (info) { ... }                   // info.charIndex 为原文下标（UTF-16），可用于高亮
 *   });
 *   ctl.stop(); ctl.destroy();
 *
 * 语料注意：引擎 G2P 只认 U+4E00–U+9FFF 的汉字（另支持阿拉伯数字与常见标点），其余字符静默丢弃；
 *   本模块会统计这些字符并在控制条上提示「有 N 个生僻字无法朗读」。
 */
(function (global) {
  "use strict";

  if (global.ClassicsTTS && global.ClassicsTTS.__ctts) return;

  var VERSION = "2.0.0";

  // ---------- 引擎常量 ----------
  var SAMPLE_RATE = 24000;          // 引擎输出 24 kHz 单声道 PCM16
  var SEED = 0x5EED1234 >>> 0;      // 固定采样种子（同文本同种子 → 同音频）
  var DEFAULT_MODEL = "tiny_3bit";
  var MODELS = [
    { id: "tiny_3bit", file: "vendor/tts/tiny_3bit.wasm", label: "标准（tiny_3bit · 约 325 KB）" },
    { id: "s_q3", file: "vendor/tts/s_q3.wasm", label: "清晰（s_q3 · 约 1.2 MB）" }
  ];
  var WORKER_FILE = "assets/tts-worker.js";

  // ---------- 分块 / 播放参数 ----------
  var AHEAD_SEC = 4.5;              // 已排定音频剩余不足该秒数时才请求下一块（边合成边播放）
  var MAX_UNITS = 64;               // 每块最多"可读单元"：汉字 + 数字 + 标点/空白（远低于 512 码点 / 1024 ids 上限）
  var COMMA_MIN_UNITS = 32;         // 逗号类标点处提前切块的最小单元数
  var HARD_MAX_CP = 160;            // 每块最多码点数（保护 8192 字节文本缓冲与 MAX_CP=512）

  // ---------- 其它 ----------
  var DEFAULT_RATE = 1.0;
  var DEFAULT_RATES = [0.75, 1.0, 1.25, 1.5];
  var RATE_KEY = "classics.tts.rate";
  var WORKER_BOOT_TIMEOUT = 3000;
  var WORKER_INIT_TIMEOUT = 15000;
  var SAY_TIMEOUT = 30000;
  var STYLE_ID = "ctts-style";

  function errText(e) {
    return (e && e.message) ? String(e.message) : String(e);
  }
  function noop() {}
  function safeCall(fn, args) {
    if (typeof fn !== "function") return;
    try { fn.apply(null, args || []); }
    catch (e) { if (global.console && global.console.error) global.console.error("[ClassicsTTS] 回调出错：", e); }
  }
  function clampRate(v) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) return DEFAULT_RATE;
    if (n < 0.5) return 0.5;
    if (n > 3) return 3;
    return Math.round(n * 100) / 100;
  }

  // =====================================================================
  // 文本分析：与引擎 g2p_zh.c 的实际行为对齐
  //   汉字 U+4E00–U+9FFF → 可读；阿拉伯数字（含小数/%/K/M/G/T 单位）→ 可读；
  //   常见标点 , . ? ! : ; ，。、？！：； → 读作停顿；空白 → 停顿；
  //   引号 " “ ” ‘ ’ → 引擎略过；其余（含扩展区汉字、〇、拉丁字母、底本符号等）→ 静默丢弃
  // =====================================================================
  var PUNCT_READ = { ",": 1, ".": 1, "?": 1, "!": 1, ":": 1, ";": 1, "，": 1, "。": 1, "？": 1, "！": 1, "：": 1, "；": 1, "、": 1, "%": 1, "-": 1 };
  var PUNCT_SPACE = { " ": 1, "\t": 1, "\n": 1, "\r": 1, "　": 1 };
  // 引擎会静默略过的引号 / 括号（不算「其它字母符号」，不计入可读单元）
  var SKIP_PUNCT = { "\"": 1, "'": 1, "“": 1, "”": 1, "‘": 1, "’": 1, "「": 1, "」": 1, "『": 1, "』": 1, "（": 1, "）": 1, "(": 1, ")": 1, "《": 1, "》": 1, "〈": 1, "〉": 1, "【": 1, "】": 1, "〔": 1, "〕": 1, "[": 1, "]": 1, "{": 1, "}": 1 };
  var PUNCT_SENT = { "。": 1, "！": 1, "？": 1, "!": 1, "?": 1, "；": 1, ";": 1, "…": 1, "\n": 1, "\r": 1 };
  var PUNCT_SOFT = { "，": 1, "、": 1, ",": 1, "：": 1, ":": 1, "—": 1, "－": 1, "-": 1, "·": 1, "　": 1 };

  // 分类：1 可读汉字 | 2 数字 | 3 可读标点 | 4 空白（停顿）| 5 引号/括号（引擎略过）| 0 丢弃（计入 other）
  function catOf(cp) {
    if (cp >= 0x4E00 && cp <= 0x9FFF) return 1;
    if (cp >= 0x30 && cp <= 0x39) return 2;
    if (cp <= 0xFFFF) {          // 标点 / 空白 / 括号都在 BMP 内（含全角 U+FF00 区）
      var c = String.fromCharCode(cp);
      if (PUNCT_SPACE[c] === 1) return 4;
      if (PUNCT_READ[c] === 1) return 3;
      if (SKIP_PUNCT[c] === 1) return 5;
    }
    return 0;
  }
  // 属于「字」但不在引擎可读范围（U+4E00–U+9FFF）内：扩展 A/B+ 区、兼容汉字、〇、部首、々
  function isRareHan(cp) {
    return (cp >= 0x3400 && cp <= 0x4DBF) || (cp >= 0xF900 && cp <= 0xFAFF) ||
      (cp >= 0x20000 && cp <= 0x323AF) || cp === 0x3007 ||
      (cp >= 0x2E80 && cp <= 0x2FDF) || cp === 0x3005;
  }

  function codePoints(s) {
    var arr = [];
    for (var i = 0; i < s.length;) {
      var cp = s.codePointAt(i);
      var len = cp > 0xFFFF ? 2 : 1;
      arr.push({ ch: s.substr(i, len), cp: cp, i: i, len: len, cat: catOf(cp) });
      i += len;
    }
    return arr;
  }

  // 把文本切成可朗读的块。返回 [{ index, text, start, end, units, readable }]
  //   start/end 为原文 UTF-16 下标（end 不含），text === 原文.slice(start, end)
  //   优先在句末标点切，其次在逗号类标点（单元数 ≥ COMMA_MIN_UNITS）切，最后硬切（MAX_UNITS / HARD_MAX_CP）
  function chunkText(text) {
    var s = (text == null) ? "" : String(text);
    var arr = codePoints(s);
    var out = [];
    var started = false, a = 0, units = 0, cps = 0, readable = 0;

    function cut(j) {
      var last = arr[j];
      var start = arr[a].i;
      var end = last.i + last.len;
      out.push({ index: out.length, text: s.slice(start, end), start: start, end: end, units: units, readable: readable });
      started = false; units = 0; cps = 0; readable = 0;
    }

    for (var j = 0; j < arr.length; j++) {
      var e = arr[j];
      var cat = e.cat;
      if (!started) {
        if (cat === 1 || cat === 2) { started = true; a = j; units = 1; cps = 1; readable = 1; }
        else continue;
      } else {
        cps++;
        if (cat === 1 || cat === 2) { units++; readable++; }
        else if (cat === 3 || cat === 4) units++;
      }
      if (PUNCT_SENT[e.ch] === 1) { cut(j); continue; }              // 句末：一定切
      if (units >= MAX_UNITS || cps >= HARD_MAX_CP || (PUNCT_SOFT[e.ch] === 1 && units >= COMMA_MIN_UNITS)) cut(j);
    }
    if (started) cut(arr.length - 1);
    return out;
  }

  // 与引擎 g2p_zh.c 的数字解析保持一致：数字串（含小数点、%、紧跟的单位字母 T/G/M/K[i][B]）整体会被读出。
  // 返回数字串结束后的 UTF-16 下标；s[i] 必须为 ASCII 数字。
  function numberEnd(s, i) {
    var n = s.length, j = i;
    var isDig = function (k) { return k < n && s.charCodeAt(k) >= 0x30 && s.charCodeAt(k) <= 0x39; };
    while (isDig(j)) j++;
    if (j + 1 < n && s.charAt(j) === "." && isDig(j + 1)) { j++; while (isDig(j)) j++; }
    var pct = false;
    if (j < n && s.charAt(j) === "%") { j++; pct = true; }
    if (!pct) {
      var k = j;
      if (k < n && s.charAt(k) === " ") k++;
      if (k < n) {
        var u = s.charAt(k);
        var ul = (u === "T" || u === "t") ? 1 : (u === "G" || u === "g") ? 2 : (u === "M" || u === "m") ? 3 : (u === "K" || u === "k") ? 4 : 0;
        if (ul) {
          var e = k + 1;
          var c1 = s.charAt(e);
          if (c1 === "i" || c1 === "I") e++;
          var c2 = s.charAt(e);
          if (c2 === "B" || c2 === "b") e++;
          if (!/[A-Za-z]/.test(s.charAt(e))) j = e;
        }
      }
    }
    return j;
  }

  // 统计引擎读不出来的字符。返回 { total, distinct, items:[{ch,count}], other, readable, units }
  //   total/distinct/items：落在扩展区等范围外的「生僻字」（去重列表 + 次数，按次数降序）
  //   other：其它被静默丢弃的字母/符号数量（引号、空白、数字、常见标点不计）
  function scanSkipped(text) {
    var s = (text == null) ? "" : String(text);
    var map = Object.create(null);
    var total = 0, other = 0, readable = 0, units = 0;
    for (var i = 0; i < s.length;) {
      var cp = s.codePointAt(i);
      var len = cp > 0xFFFF ? 2 : 1;
      var ch = s.substr(i, len);
      var cat = catOf(cp);
      if (cat === 2) {                       // 数字串整体按引擎的读法统计
        var end = numberEnd(s, i);
        for (var q = i; q < end; q++) {
          var nc = s.charAt(q);
          if (nc >= "0" && nc <= "9") { readable++; units++; }
          else if (nc === ".") { /* 小数点不单独出声 */ }
          else if (nc === " " || nc === "%") { units++; }
          else readable++;                   // 单位字母（K/M/G/T…）会被读出来，不算丢弃
        }
        i = end;
        continue;
      }
      i += len;
      if (cat === 1) { readable++; units++; continue; }
      if (cat === 3 || cat === 4) { units++; continue; }
      if (cat === 5) continue;
      if (isRareHan(cp)) { total++; if (map[ch]) map[ch]++; else map[ch] = 1; }
      else if (cp !== 0xFEFF && cp !== 0x200B && cp !== 0x200D) other++;
    }
    var keys = Object.keys(map);
    keys.sort(function (x, y) { return map[y] - map[x] || (x < y ? -1 : x > y ? 1 : 0); });
    var items = [];
    for (var k = 0; k < keys.length; k++) items.push({ ch: keys[k], count: map[keys[k]] });
    return { total: total, distinct: items.length, items: items, other: other, readable: readable, units: units };
  }

  // =====================================================================
  // 地址解析：全部相对 document.baseURI（站点根可挂在任意路径下）
  // =====================================================================
  function baseHref() {
    if (typeof document !== "undefined" && document && document.baseURI) return String(document.baseURI);
    if (global.location && global.location.href) return String(global.location.href);
    return "";
  }
  function relUrl(path) {
    var base = baseHref();
    if (typeof URL === "function" && base) {
      try { return new URL(path, base).href; } catch (e) { /* 退化到字符串拼接 */ }
    }
    if (!base) return path;
    return base.replace(/[?#].*$/, "").replace(/[^/]*$/, "") + path;   // 以 base 所在目录为基准
  }
  function modelInfo(id) {
    for (var i = 0; i < MODELS.length; i++) if (MODELS[i].id === id) return MODELS[i];
    return null;
  }
  function wasmUrl(model) {
    var m = modelInfo(model || DEFAULT_MODEL);
    return m ? relUrl(m.file) : "";
  }
  function workerUrl() {
    return relUrl(WORKER_FILE);
  }
  function models() {
    var out = [];
    for (var i = 0; i < MODELS.length; i++) {
      out.push({ id: MODELS[i].id, label: MODELS[i].label, url: relUrl(MODELS[i].file), isDefault: MODELS[i].id === DEFAULT_MODEL });
    }
    return out;
  }
  // 候选音色顺序：请求的优先，其次默认，再其余
  function modelCandidates(preferred) {
    var list = [];
    var push = function (id) { if (id && modelInfo(id) && list.indexOf(id) < 0) list.push(id); };
    push(preferred); push(DEFAULT_MODEL);
    for (var i = 0; i < MODELS.length; i++) push(MODELS[i].id);
    return list;
  }

  // 同步能力检测（不发网络请求）。返回 { ok, reason }
  function syncSupport() {
    if (typeof WebAssembly === "undefined" || !WebAssembly || typeof WebAssembly.instantiate !== "function") {
      return { ok: false, reason: "当前浏览器不支持 WebAssembly" };
    }
    if (typeof TextEncoder === "undefined") return { ok: false, reason: "当前浏览器缺少 TextEncoder" };
    if (typeof global.fetch !== "function") return { ok: false, reason: "当前浏览器缺少 fetch" };
    if (typeof URL !== "function") return { ok: false, reason: "当前浏览器缺少 URL" };
    if (!(global.AudioContext || global.webkitAudioContext)) return { ok: false, reason: "当前浏览器不支持 Web Audio（AudioContext）" };
    var proto = global.location && global.location.protocol;
    if (proto && proto !== "http:" && proto !== "https:") {
      return { ok: false, reason: "需经 HTTP 服务访问本页（" + proto + " 下无法载入语音权重）" };
    }
    return { ok: true, reason: "" };
  }

  // =====================================================================
  // 引擎（模块级，所有控制器共享）
  //   bytes[model]      : Promise<ArrayBuffer>（fetch 缓存）
  //   mainRunners[model]: Promise<runner>（主线程兜底）
  //   worker            : Worker 实例；mode: "" → "worker" | "main"
  // =====================================================================
  var eng = {
    mode: "",
    broken: false,
    bytes: Object.create(null),
    mainRunners: Object.create(null),
    worker: null,
    starting: null,
    seq: 0,
    pending: Object.create(null),
    ready: Object.create(null)
  };

  function infraError(msg) {
    var e = new Error(msg);
    e.cttsInfra = true;
    return e;
  }

  function loadBytes(model) {
    if (eng.bytes[model]) return eng.bytes[model];
    var url = wasmUrl(model);
    if (!url) return Promise.reject(new Error("无法解析语音权重地址"));
    var p = Promise.resolve().then(function () {
      return global.fetch(url, { credentials: "same-origin" });
    }).then(function (res) {
      if (!res || !res.ok) throw new Error("HTTP " + (res && res.status != null ? res.status : "?") + " · " + url);
      return res.arrayBuffer();
    });
    eng.bytes[model] = p;
    p.then(null, function () { if (eng.bytes[model] === p) delete eng.bytes[model]; });
    return p;
  }

  // 探测朗读是否真的可用：同步能力 + 实际取权重 + WebAssembly.validate。返回 Promise<{ ok, model } | { ok:false, reason }>
  function probe(preferred) {
    var sup = syncSupport();
    if (!sup.ok) return Promise.resolve({ ok: false, reason: sup.reason });
    var cands = modelCandidates(preferred);
    var i = 0;
    var lastErr = "";
    function next() {
      if (i >= cands.length) return Promise.resolve({ ok: false, reason: lastErr || "没有可用的语音权重" });
      var id = cands[i++];
      return loadBytes(id).then(function (buf) {
        var ok = false;
        try { ok = (typeof WebAssembly.validate === "function") ? WebAssembly.validate(buf) : true; } catch (e) { ok = false; }
        if (!ok) { lastErr = "语音权重文件无效或已损坏：" + wasmUrl(id); return next(); }
        return { ok: true, model: id };
      }, function (e) {
        lastErr = "无法载入语音权重（" + errText(e) + "）";
        return next();
      });
    }
    return next();
  }

  var availPromise = null;
  function available() {
    if (availPromise) return availPromise;
    var p = probe(DEFAULT_MODEL).then(function (r) { return !!r.ok; });
    availPromise = p;
    p.then(function (ok) { if (!ok) availPromise = null; }, function () { availPromise = null; });
    return p;
  }

  // ---------- 主线程兜底用的 WASM 运行器 ----------
  // 注意：与 assets/tts-worker.js 的 createRunner 等价，改动时两边保持一致。
  function createRunner(bytes) {
    var mem = null;
    var handler = null;
    var imports = {
      env: {
        on_pcm: function (ptr, n) {
          if (handler && n > 0) handler(new Int16Array(mem.buffer, ptr, n));
        }
      }
    };
    return WebAssembly.instantiate(bytes, imports).then(function (inst) {
      var ex = inst.instance.exports;
      mem = ex.memory;
      ex.wasm_init();
      var enc = new TextEncoder();
      return {
        say: function (text, seed) {
          var view = new Uint8Array(mem.buffer, ex.wasm_text_buf(), ex.wasm_text_cap());
          var u = enc.encode(String(text));
          var len = Math.min(u.length, view.length - 1);
          view.set(u.subarray(0, len));
          view[len] = 0;
          var g2p = ex.wasm_g2p_count();
          var parts = [];
          var total = 0;
          handler = function (pcm) { var c = pcm.slice(); parts.push(c); total += c.length; };
          var ret = 0;
          try { ret = ex.wasm_say(seed >>> 0); } finally { handler = null; }
          var out = new Int16Array(total);
          var off = 0;
          var peak = 0;
          for (var i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
          for (var j = 0; j < total; j++) { var a = out[j] < 0 ? -out[j] : out[j]; if (a > peak) peak = a; }
          return { pcm: out, samples: total, ret: ret, g2p: g2p, peak: peak };
        }
      };
    });
  }

  function mainEnsure(model) {
    if (eng.mainRunners[model]) return eng.mainRunners[model];
    var p = loadBytes(model).then(createRunner);
    eng.mainRunners[model] = p;
    p.then(null, function () { if (eng.mainRunners[model] === p) delete eng.mainRunners[model]; });
    return p;
  }
  // 主线程兜底：合成会阻塞主线程，放到 setTimeout 里让界面先刷新
  function mainSay(model, text) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        mainEnsure(model).then(function (r) {
          try { resolve(r.say(text, SEED)); } catch (e) { reject(e); }
        }, reject);
      }, 0);
    });
  }

  // ---------- Worker 路径（真实脚本文件 assets/tts-worker.js） ----------
  function failAllPending(err) {
    for (var id in eng.pending) {
      var p = eng.pending[id];
      if (!p) continue;
      delete eng.pending[id];
      if (p.timer) clearTimeout(p.timer);
      p.reject(err);
    }
  }

  function ensureWorker() {
    if (eng.worker) return Promise.resolve(eng.worker);
    if (eng.broken || eng.mode === "main") return Promise.reject(infraError("Worker 已停用"));
    if (eng.starting) return eng.starting;
    var p = new Promise(function (resolve, reject) {
      var W = global.Worker;
      if (typeof W !== "function") { reject(infraError("当前环境不支持 Web Worker")); return; }
      var url = workerUrl();
      if (!url) { reject(infraError("无法解析 Worker 脚本地址")); return; }
      var w = null, settled = false, timer = 0;
      function fail(reason) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try { if (w) { w.onmessage = null; w.onerror = null; w.onmessageerror = null; w.terminate(); } } catch (e) {}
        eng.worker = null; eng.starting = null; eng.broken = true; eng.mode = "main";
        reject(infraError(reason));
      }
      timer = setTimeout(function () { fail("Worker 启动超时"); }, WORKER_BOOT_TIMEOUT);
      try { w = new W(url); } catch (e) { fail("无法创建 Worker：" + errText(e)); return; }
      w.onerror = function (ev) {
        var msg = (ev && ev.message) ? "：" + ev.message : "";
        if (!settled) { fail("Worker 启动失败" + msg); return; }
        eng.broken = true; eng.worker = null; eng.mode = "main";
        try { w.terminate(); } catch (e) {}
        failAllPending(infraError("Worker 运行出错" + msg));
      };
      w.onmessageerror = function () {
        if (!settled) { fail("Worker 握手失败"); return; }
        failAllPending(infraError("Worker 消息无法解析"));
      };
      w.onmessage = function (ev) {
        var m = (ev && ev.data) || {};
        if (m.type === "boot") {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          eng.worker = w; eng.mode = "worker"; eng.starting = null;
          resolve(w);
          return;
        }
        var pend = eng.pending[m.id];
        if (!pend) return;
        delete eng.pending[m.id];
        if (pend.timer) clearTimeout(pend.timer);
        if (m.type === "fail") pend.reject(new Error(m.message || "合成失败"));
        else pend.resolve(m);
      };
    });
    eng.starting = p;
    p.then(null, function () { if (eng.starting === p) eng.starting = null; });
    return p;
  }

  function workerRequest(msg, timeoutMs, transfer) {
    return ensureWorker().then(function (w) {
      return new Promise(function (resolve, reject) {
        var id = ++eng.seq;
        msg.id = id;
        var timer = setTimeout(function () {
          delete eng.pending[id];
          reject(infraError("合成线程响应超时"));
        }, timeoutMs);
        eng.pending[id] = { resolve: resolve, reject: reject, timer: timer };
        try {
          w.postMessage(msg, transfer || []);
        } catch (e) {
          clearTimeout(timer);
          delete eng.pending[id];
          reject(infraError("无法向合成线程发送消息：" + errText(e)));
        }
      });
    });
  }

  function workerEnsureModel(model) {
    if (eng.ready[model]) return Promise.resolve();
    return ensureWorker().then(function () {
      return loadBytes(model).then(function (buf) {
        // 复制一份转移给 Worker，主线程缓存保留（供重试 / 主线程兜底 / 其它音色）
        var copy = buf.slice(0);
        return workerRequest({ type: "init", model: model, bytes: copy }, WORKER_INIT_TIMEOUT, [copy]);
      }).then(function () { eng.ready[model] = true; });
    });
  }

  function workerSay(model, text) {
    return workerEnsureModel(model).then(function () {
      return workerRequest({ type: "say", model: model, text: String(text), seed: SEED }, SAY_TIMEOUT);
    }).then(function (m) {
      return {
        pcm: new Int16Array(m.pcm), samples: m.samples | 0, g2p: m.g2p | 0, peak: m.peak | 0, ms: m.ms || 0
      };
    });
  }

  // 统一合成入口：优先 Worker，Worker 基础设施不可用（创建失败/启动超时/运行期崩溃）时退回主线程
  function say(model, text) {
    if (eng.broken || eng.mode === "main") return mainSay(model, text);
    return workerSay(model, text).then(function (r) {
      eng.mode = "worker";
      return r;
    }, function (e) {
      if (e && e.cttsInfra) {
        eng.broken = true; eng.mode = "main";
        if (eng.worker) { try { eng.worker.terminate(); } catch (x) {} }
        eng.worker = null;
        failAllPending(infraError("合成线程不可用"));
        return mainSay(model, text);
      }
      throw e;
    });
  }

  // 调试 / 验证用：合成一段文本（不播放）。返回 Promise<{ pcm, samples, g2p, peak, mode, model }>
  function synthesize(text, opts) {
    var o = opts || {};
    return probe(o.model).then(function (pr) {
      if (!pr.ok) throw new Error(pr.reason);
      return say(pr.model, String(text == null ? "" : text)).then(function (res) {
        return { pcm: res.pcm, samples: res.samples, g2p: res.g2p, peak: res.peak, mode: eng.mode, model: pr.model };
      });
    });
  }

  function execMode() { return eng.mode; }

  // =====================================================================
  // 界面（自带样式，全部类名以 ctts- 前缀，不改 style.css）
  // =====================================================================
  var CSS = [
    '.ctts { display: flex; flex-direction: column; gap: 5px; margin: 10px 0; padding: 6px 10px 5px; font-family: var(--sans, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif); font-size: 13px; line-height: 1.5; color: var(--ink2, #4d443a); background: var(--panel, #fdfaf3); border: 1px solid var(--line, #e2d8c6); border-radius: 6px; }',
    '.ctts [hidden] { display: none !important; }',
    '.ctts-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }',
    '.ctts-btn { font: inherit; font-size: 13px; line-height: 1.4; color: var(--ink, #2a2520); background: var(--bg, #f6f1e7); border: 1px solid var(--line2, #cfc3ad); border-radius: 4px; padding: 3px 12px; cursor: pointer; }',
    '.ctts-btn:hover:not(:disabled) { border-color: var(--accent, #8c3b2b); }',
    '.ctts-btn:focus-visible { outline: 2px solid var(--accent2, #2f6f8f); outline-offset: 1px; }',
    '.ctts-btn:disabled { opacity: .55; cursor: not-allowed; }',
    '.ctts-btn.ctts-primary { min-width: 70px; color: #fff; background: var(--accent, #8c3b2b); border-color: var(--accent, #8c3b2b); }',
    '.ctts-btn.ctts-primary:hover:not(:disabled) { filter: brightness(1.08); }',
    '.ctts-lab { display: inline-flex; align-items: center; gap: 4px; color: var(--muted, #857a6b); white-space: nowrap; }',
    '.ctts-lab select { font: inherit; font-size: 13px; color: var(--ink, #2a2520); background: var(--panel, #fdfaf3); border: 1px solid var(--line2, #cfc3ad); border-radius: 4px; padding: 2px 4px; }',
    '.ctts-lab select:disabled { opacity: .55; }',
    '.ctts-prog { flex: 1 1 120px; min-width: 80px; height: 6px; background: var(--line, #e2d8c6); border-radius: 3px; overflow: hidden; }',
    '.ctts-prog > i { display: block; height: 100%; width: 0; background: var(--accent2, #2f6f8f); transition: width .15s linear; }',
    '.ctts-state { color: var(--muted, #857a6b); white-space: nowrap; }',
    '.ctts-msg { font-size: 12.5px; color: var(--ink2, #4d443a); background: var(--bg, #f6f1e7); border-left: 3px solid var(--mark, #f3d999); border-radius: 3px; padding: 3px 8px; }',
    '.ctts-msg.warn { border-left-color: var(--accent, #8c3b2b); }',
    '.ctts-note { font-size: 11.5px; color: var(--muted, #857a6b); }',
    '.ctts[data-state="unavailable"] .ctts-state, .ctts[data-state="error"] .ctts-state { color: var(--accent, #8c3b2b); }'
  ].join("\n");

  var TEMPLATE = ''
    + '<div class="ctts-row">'
    + '<button type="button" class="ctts-btn ctts-primary" data-act="toggle">朗读</button>'
    + '<button type="button" class="ctts-btn" data-act="stop" disabled>停止</button>'
    + '<label class="ctts-lab">语速 <select data-act="rate" aria-label="朗读语速"></select></label>'
    + '<label class="ctts-lab ctts-modelwrap" hidden>音色 <select data-act="model" aria-label="朗读音色"></select></label>'
    + '<div class="ctts-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>'
    + '<span class="ctts-state" aria-live="polite">就绪</span>'
    + '</div>'
    + '<div class="ctts-msg" hidden></div>'
    + '<div class="ctts-note">语音权重仅限非商业科研使用 · 本地离线合成，不联网</div>';

  function injectStyle() {
    if (typeof document === "undefined" || !document.head) return;
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function loadSavedRate() {
    try {
      var v = global.localStorage ? global.localStorage.getItem(RATE_KEY) : null;
      if (v != null && v !== "" && isFinite(Number(v))) return clampRate(Number(v));
    } catch (e) { /* 忽略：隐私模式等 */ }
    return DEFAULT_RATE;
  }
  function saveRate(v) {
    try { if (global.localStorage) global.localStorage.setItem(RATE_KEY, String(v)); } catch (e) {}
  }

  var mounted = [];
  var byContainer = (typeof WeakMap !== "undefined") ? new WeakMap() : null;

  function noopController(reason) {
    var st = { state: "unavailable", charIndex: 0, total: 0, fraction: 0, chunksDone: 0, chunksTotal: 0, elapsed: 0, full: false };
    return {
      el: null,
      start: noop, stop: noop, pause: noop, resume: noop, toggle: noop, destroy: noop,
      state: function () { return "unavailable"; },
      progress: function () { return st; },
      info: function () { return { state: "unavailable", reason: reason || "", model: "", rate: 0, chunks: 0, total: 0, skipped: null }; }
    };
  }

  function createController(el, options) {
    injectStyle();

    var o = options || {};
    var idleLabel = (typeof o.label === "string" && o.label) ? o.label : "朗读";
    var modelPref = (typeof o.model === "string" && modelInfo(o.model)) ? o.model : DEFAULT_MODEL;
    var sup = syncSupport();

    var S = {
      state: "idle",
      run: 0,
      modelPref: modelPref,
      model: modelPref,
      readyModel: "",
      rate: clampRate(o.rate != null ? o.rate : loadSavedRate()),
      text: "",
      total: 0,
      chunks: [],
      next: 0,
      inflight: 0,
      received: 0,
      done: 0,
      sources: [],
      playEnd: 0,
      audioStart: 0,
      ctx: null,
      pausedByUser: false,
      skipped: null,
      msg: "",
      err: "",
      raf: 0,
      rafIsRaf: false,
      destroyed: false
    };

    var root = document.createElement("div");
    root.className = "ctts";
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", "语音朗读");
    root.setAttribute("data-state", "idle");
    root.innerHTML = TEMPLATE;
    el.appendChild(root);

    var $ = function (sel) { return root.querySelector(sel); };
    var btnToggle = $('[data-act="toggle"]');
    var btnStop = $('[data-act="stop"]');
    var selRate = $('[data-act="rate"]');
    var selModel = $('[data-act="model"]');
    var modelWrap = $(".ctts-modelwrap");
    var prog = $(".ctts-prog");
    var bar = $(".ctts-prog > i");
    var stTxt = $(".ctts-state");
    var msgEl = $(".ctts-msg");

    // 语速选项
    var rates = (o.rates && o.rates.length ? o.rates.slice() : DEFAULT_RATES.slice()).map(clampRate);
    if (rates.indexOf(S.rate) < 0) rates.push(S.rate);
    rates.sort(function (a, b) { return a - b; });
    for (var ri = 0; ri < rates.length; ri++) {
      var opt = document.createElement("option");
      opt.value = String(rates[ri]);
      opt.textContent = rates[ri].toFixed(2).replace(/0$/, "").replace(/\.$/, ".0") + "×";
      selRate.appendChild(opt);
    }
    selRate.value = String(S.rate);

    // 音色选项（仅在站点放了多个权重时显示）
    for (var mi = 0; mi < MODELS.length; mi++) {
      var mo = document.createElement("option");
      mo.value = MODELS[mi].id;
      mo.textContent = MODELS[mi].label;
      selModel.appendChild(mo);
    }
    if (MODELS.length > 1) { modelWrap.hidden = false; selModel.value = S.model; }

    // ---------- 状态 / 渲染 ----------
    function setState(next, detail) {
      if (detail !== undefined) S.msg = detail;
      S.state = next;
      root.setAttribute("data-state", next);
      render();
      if (typeof o.onState === "function") safeCall(o.onState, [next, S.msg || ""]);
    }

    function renderMsg() {
      if (S.state === "unavailable") {
        msgEl.textContent = "朗读不可用：" + (S.msg || "原因未知");
        msgEl.title = "";
        msgEl.className = "ctts-msg warn";
        msgEl.hidden = false;
        return;
      }
      var an = S.skipped;
      var parts = [];
      if (an && an.total > 0) {
        var names = [];
        for (var i = 0; i < an.items.length && i < 12; i++) names.push(an.items[i].ch);
        var s = "有 " + an.distinct + " 个生僻字无法朗读（共 " + an.total + " 处）：" + names.join("、");
        if (an.items.length > 12) s += " 等";
        parts.push(s);
        msgEl.title = an.items.map(function (x) { return x.ch + "×" + x.count; }).join(" ");
      } else {
        msgEl.title = "";
      }
      if (an && an.other > 0) parts.push("另有 " + an.other + " 个字母或符号不朗读");
      if (parts.length) {
        msgEl.textContent = parts.join("；");
        msgEl.className = "ctts-msg warn";
        msgEl.hidden = false;
      } else {
        msgEl.textContent = "";
        msgEl.className = "ctts-msg";
        msgEl.hidden = true;
      }
    }

    function render() {
      var s = S.state;
      var busy = (s === "speaking" || s === "paused" || s === "loading");
      if (s === "unavailable") {
        btnToggle.disabled = true;
        btnToggle.textContent = idleLabel;
        btnToggle.title = "朗读不可用";
      } else if (s === "speaking" || s === "loading") {
        btnToggle.disabled = false;
        btnToggle.textContent = "暂停";
        btnToggle.title = "暂停朗读";
      } else if (s === "paused") {
        btnToggle.disabled = false;
        btnToggle.textContent = "继续";
        btnToggle.title = "继续朗读";
      } else {
        btnToggle.disabled = false;
        btnToggle.textContent = idleLabel;
        btnToggle.title = "本地离线朗读（语音权重仅限非商业科研使用）";
      }
      btnStop.disabled = !busy;
      selRate.disabled = busy || s === "unavailable";
      selRate.title = busy ? "停止后可调整语速" : "朗读语速";
      selModel.disabled = busy || s === "unavailable";
      var t;
      if (s === "unavailable") t = "朗读不可用";
      else if (s === "loading") t = "正在合成…";
      else if (s === "speaking") t = S.chunks.length ? ("朗读中 · 第 " + Math.min(S.chunks.length, S.done + 1) + "/" + S.chunks.length + " 段") : "朗读中";
      else if (s === "paused") t = "已暂停";
      else if (s === "error") t = "出错：" + (S.err || "未知错误");
      else t = S.msg || "就绪";
      stTxt.textContent = t;
      renderMsg();
    }

    // ---------- 进度 ----------
    function progressInfo() {
      var total = S.total || 0;
      var now = S.ctx ? S.ctx.currentTime : 0;
      var ci = 0;
      var elapsed = 0;
      var allDone = S.chunks.length > 0 && S.next >= S.chunks.length && S.received >= S.chunks.length && S.sources.length === 0 && S.done >= S.chunks.length;
      if (allDone) {
        ci = total;
        elapsed = S.audioStart ? Math.max(0, now - S.audioStart) : 0;
      } else if (S.sources.length) {
        for (var i = 0; i < S.sources.length; i++) {
          var seg = S.sources[i];
          if (now >= seg.end) { ci = seg.chunk.end; continue; }
          if (now >= seg.start) {
            var f = (now - seg.start) / Math.max(1e-6, seg.end - seg.start);
            ci = Math.round(seg.chunk.start + (seg.chunk.end - seg.chunk.start) * f);
          } else ci = seg.chunk.start;
          break;
        }
        if (S.audioStart) elapsed = Math.max(0, now - S.audioStart);
      } else if (S.done > 0 && S.done <= S.chunks.length) {
        ci = S.chunks[S.done - 1].end;
      }
      if (ci > total) ci = total;
      if (ci < 0) ci = 0;
      return {
        state: S.state,
        charIndex: ci,
        total: total,
        fraction: total ? Math.min(1, ci / total) : 0,
        chunksDone: S.done,
        chunksTotal: S.chunks.length,
        elapsed: Math.round(elapsed * 10) / 10
      };
    }
    function emitProgress() {
      var info = progressInfo();
      if (bar) bar.style.width = Math.round(info.fraction * 100) + "%";
      if (prog) prog.setAttribute("aria-valuenow", String(Math.round(info.fraction * 100)));
      if (typeof o.onProgress === "function") safeCall(o.onProgress, [info]);
    }

    // ---------- 帧循环（只在 speaking / loading 时运行） ----------
    function scheduleFrame(fn) {
      var raf = global.requestAnimationFrame;
      if (raf) { S.rafIsRaf = true; S.raf = raf(fn); }
      else { S.rafIsRaf = false; S.raf = setTimeout(fn, 150); }
    }
    function loopStep() {
      S.raf = 0; S.rafIsRaf = false;
      if (S.destroyed) return;
      if (S.state !== "speaking" && S.state !== "loading") return;
      if (typeof document !== "undefined" && document.body && root && !document.body.contains(root)) { ctl.destroy(); return; }
      emitProgress();
      if (S.state === "speaking" || S.state === "loading") scheduleFrame(loopStep);
    }
    function startLoop() {
      if (S.raf || S.destroyed) return;
      if (S.state !== "speaking" && S.state !== "loading") return;
      scheduleFrame(loopStep);
    }
    function stopLoop() {
      if (!S.raf) return;
      if (S.rafIsRaf && global.cancelAnimationFrame) { try { global.cancelAnimationFrame(S.raf); } catch (e) {} }
      else { try { clearTimeout(S.raf); } catch (e) {} }
      S.raf = 0; S.rafIsRaf = false;
    }

    // ---------- 音频 ----------
    function ensureCtx() {
      if (!S.ctx) {
        var AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return null;
        try { S.ctx = new AC({ sampleRate: SAMPLE_RATE }); }
        catch (e) { try { S.ctx = new AC(); } catch (e2) { S.ctx = null; } }
      }
      if (S.ctx && S.ctx.state === "suspended" && !S.pausedByUser) {
        try { var p = S.ctx.resume(); if (p && p.catch) p.catch(noop); } catch (e) {}
      }
      return S.ctx;
    }
    function teardownSources() {
      for (var i = 0; i < S.sources.length; i++) {
        var s = S.sources[i];
        try { s.src.onended = null; } catch (e) {}
        try { s.src.stop(); } catch (e) {}
        try { s.src.disconnect(); } catch (e) {}
      }
      S.sources = [];
      S.playEnd = 0;
      S.audioStart = 0;
    }

    // ---------- 分块合成 / 播放（拉取式：排定音频不足 AHEAD_SEC 才请求下一块） ----------
    function pump(run) {
      if (run !== S.run || S.destroyed) return;
      if (S.state !== "loading" && S.state !== "speaking") return;
      if (S.pausedByUser || S.inflight > 0) return;
      if (S.next >= S.chunks.length) return;
      if (S.received > 0 && S.ctx && (S.playEnd - S.ctx.currentTime) > AHEAD_SEC) return;
      var idx = S.next++;
      S.inflight = 1;
      var ch = S.chunks[idx];
      say(S.model, ch.text).then(function (res) {
        if (run !== S.run || S.destroyed) return;
        onResult(run, idx, res);
      }, function (e) {
        if (run !== S.run || S.destroyed) return;
        failNow(errText(e));
      });
    }

    function checkFinish(run) {
      if (run !== S.run || S.destroyed) return true;
      if (S.done >= S.chunks.length && S.sources.length === 0) { finish(run); return true; }
      return false;
    }

    function onResult(run, idx, res) {
      S.inflight = 0;
      S.received++;
      var ch = S.chunks[idx];
      var pcm = res && res.pcm;
      if (!pcm || !pcm.length) {
        S.done++;
        if (checkFinish(run)) return;
        emitProgress();
        pump(run);
        return;
      }
      var ctx = S.ctx || ensureCtx();
      if (!ctx) { failNow("音频输出不可用（AudioContext 创建失败）"); return; }
      var buf;
      try { buf = ctx.createBuffer(1, pcm.length, SAMPLE_RATE); }
      catch (e) { failNow("音频缓冲创建失败：" + errText(e)); return; }
      var data = buf.getChannelData(0);
      for (var i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32768;
      var src = ctx.createBufferSource();
      src.buffer = buf;
      try { src.playbackRate.value = S.rate; } catch (e) {}
      src.connect(ctx.destination);
      var now = ctx.currentTime;
      var t0 = (S.playEnd > now + 0.02) ? S.playEnd : now + 0.04;
      var dur = buf.duration / S.rate;
      if (!S.audioStart) S.audioStart = t0;
      var seg = { src: src, start: t0, end: t0 + dur, chunk: ch, index: idx };
      S.playEnd = t0 + dur;
      S.sources.push(seg);
      src.onended = function () {
        var k = S.sources.indexOf(seg);
        if (k >= 0) S.sources.splice(k, 1);
        if (run !== S.run || S.destroyed) return;
        S.done++;
        if (checkFinish(run)) return;
        emitProgress();
        pump(run);
      };
      try { src.start(t0); } catch (e) {}
      if (S.state !== "speaking" && !S.pausedByUser) setState("speaking");
      else render();
      emitProgress();
      pump(run);
    }

    function finish(run) {
      stopLoop();
      S.pausedByUser = false;
      S.playEnd = 0;
      setState("idle", "已读完");
      emitProgress();
      if (typeof o.onDone === "function") safeCall(o.onDone, []);
    }

    function beginRun(run, raw) {
      var an = scanSkipped(raw);
      var chunks = chunkText(raw);
      S.text = raw;
      S.total = raw.length;
      S.skipped = an;
      S.chunks = chunks;
      S.next = 0; S.inflight = 0; S.received = 0; S.done = 0;
      if (typeof o.onSkip === "function") safeCall(o.onSkip, [an]);
      render();
      if (!chunks.length) {
        setState("idle", "没有可朗读的汉字");
        emitProgress();
        return;
      }
      pump(run);
      startLoop();
    }

    function failNow(msg) {
      S.run++;
      stopLoop();
      teardownSources();
      S.pausedByUser = false;
      S.inflight = 0;
      S.err = msg;
      setState("error");
      if (typeof o.onError === "function") safeCall(o.onError, [msg]);
    }

    function disable(reason) {
      S.run++;
      stopLoop();
      teardownSources();
      S.pausedByUser = false;
      S.inflight = 0;
      S.state = "unavailable";
      S.msg = reason || "原因未知";
      root.setAttribute("data-state", "unavailable");
      if (S.ctx && S.ctx.state === "suspended") {
        try { var p = S.ctx.resume(); if (p && p.catch) p.catch(noop); } catch (e) {}
      }
      render();
      if (typeof o.onState === "function") safeCall(o.onState, ["unavailable", S.msg]);
    }

    // ---------- 控制 ----------
    function start() {
      if (S.destroyed || S.state === "unavailable") return;
      var s = syncSupport();
      if (!s.ok) { disable(s.reason); return; }
      var run = ++S.run;
      stopLoop();
      teardownSources();
      S.pausedByUser = false;
      S.next = 0; S.inflight = 0; S.received = 0; S.done = 0;
      S.err = ""; S.msg = "";
      S.skipped = null; S.chunks = []; S.text = ""; S.total = 0;
      ensureCtx();                       // 必须在用户手势内创建 / 恢复 AudioContext
      setState("loading");
      if (bar) bar.style.width = "0%";
      var ready = S.readyModel ? Promise.resolve({ ok: true, model: S.readyModel }) : probe(S.modelPref);
      ready.then(function (pr) {
        if (run !== S.run || S.destroyed) return;
        if (!pr.ok) { disable(pr.reason); return; }
        S.readyModel = pr.model;
        S.model = pr.model;
        S.modelPref = pr.model;                       // 请求的音色缺失而回落到其它音色时，界面同步显示实际音色
        if (selModel && selModel.value !== S.model) selModel.value = S.model;
        var raw;
        try { raw = (typeof o.getText === "function") ? o.getText() : ""; }
        catch (e) { failNow(errText(e)); return; }
        return Promise.resolve(raw).then(function (txt) {
          if (run !== S.run || S.destroyed) return;
          beginRun(run, txt == null ? "" : String(txt));
        });
      }).catch(function (e) {
        if (run === S.run && !S.destroyed) failNow(errText(e));
      });
    }

    function pause() {
      if (S.state !== "speaking" && S.state !== "loading") return;
      S.pausedByUser = true;
      try {
        if (S.ctx && S.ctx.state === "running" && typeof S.ctx.suspend === "function") {
          var p = S.ctx.suspend();
          if (p && p.catch) p.catch(noop);
        }
      } catch (e) {}
      stopLoop();
      setState("paused");
      emitProgress();
    }

    function resume() {
      if (S.state !== "paused") return;
      S.pausedByUser = false;
      try {
        if (S.ctx) { var p = S.ctx.resume(); if (p && p.catch) p.catch(noop); }
      } catch (e) {}
      setState("speaking");
      startLoop();
      pump(S.run);
    }

    function stop() {
      if (S.destroyed || S.state === "unavailable") return;
      S.run++;
      stopLoop();
      teardownSources();
      S.pausedByUser = false;
      S.next = 0; S.inflight = 0; S.received = 0; S.done = 0;
      if (S.ctx && S.ctx.state === "suspended") {
        try { var p = S.ctx.resume(); if (p && p.catch) p.catch(noop); } catch (e) {}
      }
      setState("idle", "已停止");
      emitProgress();
    }

    function toggle() {
      if (S.state === "unavailable") return;
      if (S.state === "speaking" || S.state === "loading") pause();
      else if (S.state === "paused") resume();
      else start();
    }

    function destroy() {
      if (S.destroyed) return;
      try { stop(); } catch (e) {}
      S.destroyed = true;
      S.run++;
      stopLoop();
      teardownSources();
      if (S.ctx && typeof S.ctx.close === "function") {
        try { var p = S.ctx.close(); if (p && p.catch) p.catch(noop); } catch (e) {}
      }
      S.ctx = null;
      if (root && root.parentNode) root.parentNode.removeChild(root);
      var k = mounted.indexOf(ctl);
      if (k >= 0) mounted.splice(k, 1);
      if (byContainer && byContainer.get(el) === ctl) byContainer.delete(el);
    }

    btnToggle.onclick = function () { toggle(); };
    btnStop.onclick = function () { stop(); };
    selRate.onchange = function () {
      S.rate = clampRate(selRate.value);
      saveRate(S.rate);
    };
    selModel.onchange = function () {
      var id = selModel.value;
      if (!modelInfo(id)) return;
      var wasBusy = (S.state === "speaking" || S.state === "paused" || S.state === "loading");
      if (wasBusy) stop();
      S.modelPref = id;
      S.readyModel = "";            // 下次 start() 时按新音色重新探测 / 载入
      setState(S.state === "unavailable" ? "unavailable" : "idle", wasBusy ? "已切换音色，请重新开始朗读" : "就绪");
    };

    var ctl = {
      el: root,
      start: start,
      stop: stop,
      pause: pause,
      resume: resume,
      toggle: toggle,
      destroy: destroy,
      state: function () { return S.state; },
      progress: function () { return progressInfo(); },
      info: function () {
        return { state: S.state, model: S.model, rate: S.rate, chunks: S.chunks.length, total: S.total, skipped: S.skipped };
      }
    };

    // 初始状态
    if (!sup.ok) {
      S.state = "unavailable";
      S.msg = sup.reason;
      root.setAttribute("data-state", "unavailable");
      render();
    } else {
      render();
      // 预探测：预热权重（fetch + validate）并在失败时把控制条切到「朗读不可用」
      probe(S.modelPref).then(function (pr) {
        if (S.destroyed) return;
        if (pr.ok) {
          if (!S.readyModel) { S.readyModel = pr.model; S.model = pr.model; }
          if (selModel) selModel.value = S.model;
          if (S.state === "idle") render();
        } else if (S.state === "idle") {
          disable(pr.reason);
        }
      }, function () {});
    }

    return ctl;
  }

  function mount(container, options) {
    var el = container;
    if (typeof el === "string") {
      try { el = (typeof document !== "undefined" && typeof document.querySelector === "function") ? document.querySelector(el) : null; }
      catch (e) { el = null; }
    }
    if (!el || typeof document === "undefined" || typeof document.createElement !== "function" || typeof el.appendChild !== "function") {
      if (global.console && global.console.warn) global.console.warn("[ClassicsTTS] mount: 找不到可用的容器元素");
      return noopController("找不到容器元素");
    }
    if (byContainer) {
      var prev = byContainer.get(el);
      if (prev) { try { prev.destroy(); } catch (e) {} }
    }
    var ctl = createController(el, options || {});
    if (byContainer) byContainer.set(el, ctl);
    mounted.push(ctl);
    return ctl;
  }

  function stopAll() {
    mounted.slice().forEach(function (c) { try { c.stop(); } catch (e) {} });
  }
  function unmountAll() {
    mounted.slice().forEach(function (c) { try { c.destroy(); } catch (e) {} });
  }

  // ---------- 导出 ----------
  var api = {
    __ctts: true,
    version: VERSION,
    defaultModel: DEFAULT_MODEL,
    models: models,
    wasmUrl: wasmUrl,
    workerUrl: workerUrl,
    isSupported: function () { return syncSupport().ok; },
    available: available,
    probe: probe,
    chunkText: chunkText,
    scanSkipped: scanSkipped,
    synthesize: synthesize,
    execMode: execMode,
    mount: mount,
    stop: stopAll,
    unmountAll: unmountAll
  };
  global.ClassicsTTS = api;
  if (typeof module !== "undefined" && module && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
