#!/usr/bin/env node
// 本地静态服务器 + 全库全文检索 API（Node 20+ / Bun 均可运行）
// 用法：node serve.mjs              （默认 http://127.0.0.1:8787）
//       PORT=9000 node serve.mjs    （换端口）
//       HOST=0.0.0.0 node serve.mjs
// 根目录 = 本文件所在目录（site/）。开发期禁用缓存；*.json.gz 以 gzip 传输。
// 检索 API：GET /api/search?q=&stream=&lang=&book=&limit=&ctx=
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(SITE_DIR, "data");
const TEXTS_DIR = path.join(DATA_DIR, "texts");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const SEARCH_JOBS = Math.max(
  1,
  Number(process.env.SEARCH_JOBS) ||
    Math.min(16, (typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length))
);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
};

// ---------- 路径解析（路径穿越防护） ----------

function resolveFile(pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (p.includes("\0")) return null;
  if (p.endsWith("/")) p += "index.html";
  const full = path.join(SITE_DIR, p);
  const rel = path.relative(SITE_DIR, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return full;
}

// ---------- 检索：查询解析 ----------

function isCaseInsensitive(term) {
  // 含拉丁字母且不含其它文字 → 大小写不敏感；中日韩/梵巴阿/希伯来/希腊/西里尔等按原样精确
  if (!/\p{Script=Latin}/u.test(term)) return false;
  const rest = term.replace(/[\p{Script=Latin}\p{N}\s'"`.,!?;:\-_()\[\]{}]/gu, "");
  return rest.length === 0;
}

function parseQuery(q) {
  const terms = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(q))) {
    let raw = m[1] !== undefined ? m[1] : m[2];
    if (!raw) continue;
    if (m[1] === undefined) {
      // 容错：落单的引号
      raw = raw.replace(/^"+|"+$/g, "");
      if (!raw) continue;
    }
    const ci = isCaseInsensitive(raw);
    terms.push({ text: raw, needle: ci ? raw.toLowerCase() : raw, ci });
  }
  return terms;
}

// ---------- 检索：worker ----------

function isLowSurrogate(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

function buildHit(x, lower, terms, task, ctx) {
  let anchor = -1;
  let anchorLen = 0;
  for (const t of terms) {
    const hay = t.ci ? lower : x;
    const p = hay.indexOf(t.needle);
    if (p >= 0 && (anchor === -1 || p < anchor)) {
      anchor = p;
      anchorLen = t.text.length;
    }
  }
  if (anchor < 0) anchor = 0;
  const c = Math.max(0, ctx);
  let start = Math.max(0, anchor - c);
  let end = Math.min(x.length, anchor + anchorLen + c);
  if (start > 0 && start < x.length && isLowSurrogate(x.charCodeAt(start))) start--;
  if (end > 0 && end < x.length && isLowSurrogate(x.charCodeAt(end))) end++;

  const pre = start > 0 ? "……" : "";
  const post = end < x.length ? "……" : "";
  const snippet = pre + x.slice(start, end) + post;

  const intervals = [];
  for (const t of terms) {
    const hay = t.ci ? lower : x;
    let from = start;
    while (from < end) {
      const p = hay.indexOf(t.needle, from);
      if (p === -1 || p >= end) break;
      const len = t.text.length;
      if (p + len > start) {
        intervals.push([p - start + pre.length, Math.min(len, end - p)]);
      }
      from = p + Math.max(1, len);
    }
  }
  intervals.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const hl = [];
  for (const iv of intervals) {
    const prev = hl[hl.length - 1];
    if (prev && iv[0] <= prev[0] + prev[1]) {
      const endPrev = prev[0] + prev[1];
      const endCur = iv[0] + iv[1];
      if (endCur > endPrev) prev[1] = endCur - prev[0];
    } else {
      hl.push(iv);
    }
  }

  return {
    textId: task.textId,
    bookId: task.bookId,
    book: task.book,
    title: task.title,
    part: task.part,
    block: task.base,
    lang: task.lang,
    snippet,
    hl,
  };
}

// JSON 字符串中需要转义的字符（词项含这些字符时不做原始 JSON 预过滤）
const NEEDS_JSON_ESCAPE = /["\\\u0000-\u001F]/;

function runSearchWorker(data) {
  const { tasks, terms, limit, ctx } = data;
  const needLower = terms.some((t) => t.ci);
  const canPrefilter = terms.every((t) => !NEEDS_JSON_ESCAPE.test(t.needle) && !NEEDS_JSON_ESCAPE.test(t.text));
  const debug = process.env.SEARCH_DEBUG === "1";
  const dbg = { tasks: tasks.length, readMs: 0, gunzipMs: 0, preMs: 0, parseMs: 0, matchMs: 0, cand: 0 };
  let total = 0;
  const hits = [];

  for (const task of tasks) {
    let raw;
    const tr0 = debug ? performance.now() : 0;
    try {
      raw = fs.readFileSync(task.path);
    } catch {
      continue;
    }
    if (debug) dbg.readMs += performance.now() - tr0;
    let jsonText;
    const tg0 = debug ? performance.now() : 0;
    try {
      jsonText = zlib.gunzipSync(raw).toString("utf8");
    } catch (err) {
      continue;
    }
    if (debug) dbg.gunzipMs += performance.now() - tg0;
    const tp0 = debug ? performance.now() : 0;
    // 原始 JSON 预过滤：所有词项（含短语）都必须出现，否则该分片不可能命中块
    if (canPrefilter) {
      let rawLower = null;
      let hitAll = true;
      for (const t of terms) {
        if (t.ci) {
          if (rawLower === null) rawLower = jsonText.toLowerCase();
          if (rawLower.indexOf(t.needle) === -1) {
            hitAll = false;
            break;
          }
        } else if (jsonText.indexOf(t.needle) === -1) {
          hitAll = false;
          break;
        }
      }
      if (!hitAll) {
        if (debug) dbg.preMs += performance.now() - tp0;
        continue;
      }
    }
    if (debug) { dbg.preMs += performance.now() - tp0; dbg.cand++; }
    const tj0 = debug ? performance.now() : 0;
    let part;
    try {
      part = JSON.parse(jsonText);
    } catch (err) {
      continue;
    }
    if (debug) dbg.parseMs += performance.now() - tj0;
    const tm0 = debug ? performance.now() : 0;
    const blocks = part.blocks || [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || typeof b.x !== "string" || !b.x) continue;
      const x = b.x;
      let lower = null;
      if (needLower) {
        // 拉丁词查询：块内不含拉丁字母时必然不命中
        if (!/[A-Za-z\u00C0-\u024F]/.test(x)) continue;
        lower = x.toLowerCase();
      }
      let ok = true;
      for (const t of terms) {
        const hay = t.ci ? lower : x;
        if (hay.indexOf(t.needle) === -1) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      total++;
      if (hits.length < limit) {
        const hit = buildHit(x, lower, terms, task, ctx);
        hit.block = task.base + i;
        hits.push(hit);
      }
    }
    if (debug) dbg.matchMs += performance.now() - tm0;
  }
  if (debug) parentPort.postMessage({ total, hits, __debug: dbg });
  else parentPort.postMessage({ total, hits });
}

if (!isMainThread && workerData && workerData.__role === "search") {
  runSearchWorker(workerData);
} else if (isMainThread) {
  startServer();
}

// ---------- 检索：主进程 ----------

let catalogCache = null;
let catalogMtime = 0;
const metaCache = new Map();

function getCatalog() {
  const p = path.join(DATA_DIR, "classics-catalog.json");
  const st = fs.statSync(p);
  if (!catalogCache || st.mtimeMs !== catalogMtime) {
    catalogCache = JSON.parse(fs.readFileSync(p, "utf8"));
    catalogMtime = st.mtimeMs;
    metaCache.clear();
  }
  return catalogCache;
}

function getMeta(textId) {
  let meta = metaCache.get(textId);
  if (!meta) {
    meta = JSON.parse(fs.readFileSync(path.join(TEXTS_DIR, textId, "meta.json"), "utf8"));
    metaCache.set(textId, meta);
  }
  return meta;
}

function buildSearchTasks(catalog, filter) {
  const tasks = [];
  const texts = (catalog.texts || []).filter((t) => {
    if (filter.stream && t.stream !== filter.stream) return false;
    if (filter.lang && t.lang !== filter.lang) return false;
    if (filter.book && t.bookId !== filter.book && t.book !== filter.book) return false;
    return true;
  });
  for (const t of texts) {
    let meta;
    try {
      meta = getMeta(t.id);
    } catch {
      continue;
    }
    let base = 0;
    const parts = meta.parts || [];
    // 用原文大小估算每片解压后的工作量（各片块数近似均匀）
    const partWeight = Math.max(1, Math.ceil((t.bytes || 1) / Math.max(1, parts.length)));
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi];
      tasks.push({
        path: path.join(TEXTS_DIR, t.id, p.file),
        size: p.bytes || 0,
        weight: partWeight,
        textId: t.id,
        bookId: t.bookId,
        book: t.book,
        title: t.title,
        lang: t.lang,
        part: pi + 1,
        base,
      });
      base += p.blocks || 0;
    }
  }
  return tasks;
}

// 按目录顺序切分为连续段，平衡各段解压工作量（保持全局命中顺序）
function splitContiguous(tasks, jobs) {
  const n = Math.min(jobs, tasks.length);
  if (n <= 1) return tasks.length ? [tasks] : [];
  const weights = tasks.map((t) => t.weight || t.size || 1);
  const prefix = [0];
  for (let i = 0; i < weights.length; i++) prefix.push(prefix[i] + weights[i]);
  const total = prefix[weights.length];
  if (total <= 0) {
    const buckets = Array.from({ length: n }, () => []);
    for (let i = 0; i < tasks.length; i++) buckets[i % n].push(tasks[i]);
    return buckets.filter((b) => b.length);
  }
  const buckets = [];
  let start = 0;
  for (let b = 1; b < n; b++) {
    const target = (total * b) / n;
    const lo = start + 1;
    const hi = weights.length - (n - b);
    if (lo > hi) break;
    let l = lo;
    let r = hi;
    while (l < r) {
      const mid = (l + r) >> 1;
      if (prefix[mid] < target) l = mid + 1;
      else r = mid;
    }
    let cut = l;
    if (cut > lo && Math.abs(prefix[cut - 1] - target) <= Math.abs(prefix[cut] - target)) cut--;
    cut = Math.max(lo, Math.min(hi, cut));
    if (cut > start) {
      buckets.push(tasks.slice(start, cut));
      start = cut;
    }
  }
  if (start < tasks.length) buckets.push(tasks.slice(start));
  return buckets;
}

function searchInWorker(bucket, terms, limit, ctx) {
  return new Promise((resolve) => {
    let settled = false;
    let worker;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      worker = new Worker(new URL(import.meta.url), {
        workerData: { __role: "search", tasks: bucket, terms, limit, ctx },
      });
    } catch (err) {
      console.error("search worker spawn error:", err && err.message ? err.message : err);
      return done({ total: 0, hits: [] });
    }
    worker.once("message", (msg) => {
      if (process.env.SEARCH_DEBUG === "1" && msg && msg.__debug) {
        const d = msg.__debug;
        console.error(
          `worker debug tasks=${d.tasks} cand=${d.cand} read=${d.readMs.toFixed(0)}ms gunzip=${d.gunzipMs.toFixed(0)}ms pre=${d.preMs.toFixed(0)}ms parse=${d.parseMs.toFixed(0)}ms match=${d.matchMs.toFixed(0)}ms hits=${msg.hits.length} total=${msg.total}`
        );
      }
      done(msg || { total: 0, hits: [] });
    });
    worker.once("error", (err) => {
      console.error("search worker error:", err && err.message ? err.message : err);
      done({ total: 0, hits: [] });
    });
    worker.once("exit", (code) => {
      if (code !== 0 && code !== null) console.error("search worker exit:", code);
      done({ total: 0, hits: [] });
    });
  });
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": String(body.length),
  });
  res.end(body);
}

function intParam(v, def) {
  if (v === null || v === "") return def;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

async function handleSearch(req, res, url) {
  const started = performance.now();
  const params = url.searchParams;
  const qRaw = params.get("q") || "";
  const q = qRaw.trim();
  const filter = {
    stream: (params.get("stream") || "").trim(),
    lang: (params.get("lang") || "").trim(),
    book: (params.get("book") || "").trim(),
  };
  let limit = intParam(params.get("limit"), 50);
  if (limit <= 0) limit = 50;
  if (limit > 200) limit = 200;
  let ctx = intParam(params.get("ctx"), 90);
  if (ctx < 0) ctx = 0;
  if (ctx > 1000) ctx = 1000;

  if (!q) {
    return sendJson(res, 200, {
      q: "",
      total: 0,
      truncated: false,
      took_ms: Math.round(performance.now() - started),
      hits: [],
    });
  }

  const terms = parseQuery(q);
  if (!terms.length) {
    return sendJson(res, 200, {
      q,
      total: 0,
      truncated: false,
      took_ms: Math.round(performance.now() - started),
      hits: [],
    });
  }

  let catalog;
  try {
    catalog = getCatalog();
  } catch (err) {
    return sendJson(res, 503, { error: "catalog unavailable: " + (err && err.message ? err.message : String(err)) });
  }

  const tasks = buildSearchTasks(catalog, filter);
  let total = 0;
  const collected = [];
  if (tasks.length) {
    const buckets = splitContiguous(tasks, SEARCH_JOBS);
    const results = await Promise.all(buckets.map((bucket) => searchInWorker(bucket, terms, limit, ctx)));
    for (const r of results) {
      total += r.total || 0;
      if (collected.length < limit && Array.isArray(r.hits)) {
        for (const h of r.hits) {
          if (collected.length >= limit) break;
          collected.push(h);
        }
      }
    }
  }

  const took = Math.round(performance.now() - started);
  sendJson(res, 200, {
    q,
    total,
    truncated: total > limit,
    took_ms: took,
    hits: collected.slice(0, limit),
  });
}

// ---------- 静态服务 ----------

function sendText(res, status, text) {
  const body = Buffer.from(text, "utf8");
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": String(body.length),
  });
  res.end(body);
}

function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", "Allow": "GET, HEAD" });
    res.end("Method Not Allowed");
    return;
  }
  const file = resolveFile(url.pathname);
  if (!file) {
    sendText(res, 400, "Bad Request");
    return;
  }
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) {
    console.log(`404 ${url.pathname}`);
    sendText(res, 404, "Not Found");
    return;
  }
  const headers = {
    "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
    "Cache-Control": "no-store",
    "Content-Length": String(st.size),
  };
  if (file.toLowerCase().endsWith(".json.gz")) {
    headers["Content-Type"] = "application/json";
    headers["Content-Encoding"] = "gzip";
  }
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on("error", (err) => {
    console.error("static stream error:", err.message);
    res.destroy();
  });
  stream.pipe(res);
}

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url || "/", "http://localhost");
  } catch {
    sendText(res, 400, "Bad Request");
    return;
  }
  if (url.pathname === "/api/search") {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", "Allow": "GET, HEAD" });
      res.end("Method Not Allowed");
      return;
    }
    await handleSearch(req, res, url);
    return;
  }
  serveStatic(req, res, url);
}

function startServer() {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error(err && err.stack ? err.stack : err);
      if (!res.headersSent) {
        sendText(res, 500, "Internal Server Error");
      } else {
        res.destroy();
      }
    });
  });
  server.on("error", (err) => {
    console.error("服务器错误:", err && err.message ? err.message : err);
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    const addr = server.address();
    const port = addr && typeof addr === "object" ? addr.port : PORT;
    console.log(`静态服务器已启动： http://${HOST}:${port}/`);
    console.log(`根目录： ${SITE_DIR}`);
    console.log(`检索并行度： ${SEARCH_JOBS}`);
    console.log("按 Ctrl+C 停止。");
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
