#!/usr/bin/env node
// classics-build.mjs — 构建全库经典目录与分片数据
// 用法：
//   node site/build/classics-build.mjs [--src <语料根>] [--out <输出目录>] [--only <路径片段>] [--jobs N]
// 默认语料根：优先 <site>/../classics-texts，不存在则回退 <site>/..
// 输出目录默认：<site>/data
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { parseFrontMatter, FM_KEYS } from "./classics-lib/frontmatter.mjs";
import { markdownToBlocks, countTextStats } from "./classics-lib/markdown.mjs";
import { detectLang } from "./classics-lib/lang.mjs";
import { classifyLicense } from "./classics-lib/license.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.resolve(SCRIPT_DIR, "..");
const PROJECT_ROOT = path.resolve(SITE_DIR, "..");

const MAX_BLOCKS_PER_PART = 400;
const MAX_PART_JSON_BYTES = 1_500_000;
const MAX_BLOCK_CHARS = 200_000; // 超大段落先拆块，保证单片 <= 1.5MB
const GZIP_LEVEL = 6;

const STREAM_TITLES = {
  "01_华夏": "华夏脉络",
  "02_印度佛教": "印度 — 佛教脉络",
  "03_希腊罗马基督教": "希腊 — 罗马 — 基督教脉络",
  "04_伊斯兰": "伊斯兰脉络",
  "05_日本": "日本脉络",
  "06_现代汇流": "现代汇流",
  "07_艾德勒书单": "艾德勒书单",
  "08_汉译名著": "汉译世界学术名著",
};
const LAOZI_STREAM = "01_华夏";

function sha1hex(s) {
  return crypto.createHash("sha1").update(s, "utf8").digest("hex");
}
function textIdOf(relPath) {
  return "t" + sha1hex(relPath).slice(0, 10);
}
function bookIdOf(stream, bookKey) {
  return "b" + sha1hex(stream + "/" + bookKey).slice(0, 10);
}

function parseArgs(argv) {
  const opts = { src: null, out: null, only: "", jobs: 0, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--src") opts.src = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--only") opts.only = argv[++i] || "";
    else if (a === "--jobs") opts.jobs = Number(argv[++i] || 0);
    else if (a === "-h" || a === "--help") opts.help = true;
    else if (a.startsWith("--src=")) opts.src = a.slice(6);
    else if (a.startsWith("--out=")) opts.out = a.slice(6);
    else if (a.startsWith("--only=")) opts.only = a.slice(7);
    else if (a.startsWith("--jobs=")) opts.jobs = Number(a.slice(7) || 0);
    else { console.error("未知参数: " + a); opts.help = true; }
  }
  return opts;
}

function usage() {
  console.log("用法: node site/build/classics-build.mjs [选项]");
  console.log("  --src <dir>    语料根（默认优先 <site>/../classics-texts，否则 <site>/..）");
  console.log("  --out <dir>    输出目录（默认 <site>/data）");
  console.log("  --only <片段>  只构建相对路径包含该片段的文本（快速验证）");
  console.log("  --jobs <N>     并行 worker 数（默认 min(12, CPU-1)）");
}

// ---------- 扫描 ----------

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function compareFileNames(a, b) {
  const ma = /^(\d+)/.exec(a);
  const mb = /^(\d+)/.exec(b);
  if (ma && mb) {
    const d = Number(ma[1]) - Number(mb[1]);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function collectTexts(srcRoot, only) {
  const tasks = [];
  const booksFound = new Map();
  let index = 0;

  function collectBook(stream, bookKey, bookAbsDir, bookSrcRel, textDir) {
    let ents;
    try { ents = fs.readdirSync(textDir, { withFileTypes: true }); } catch { return; }
    const files = ents
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".md") && e.name !== "INDEX.md")
      .map((e) => e.name)
      .sort(compareFileNames);
    if (!files.length) return;
    for (const file of files) {
      const relPath = stream + "/" + bookKey + "/text/" + file;
      if (only && !relPath.includes(only)) continue;
      const absPath = path.join(textDir, file);
      let size = 0;
      try { size = fs.statSync(absPath).size; } catch {}
      const bookLogicalDir = stream + "/" + bookKey;
      if (!booksFound.has(bookLogicalDir)) {
        booksFound.set(bookLogicalDir, {
          stream, bookKey, bookAbsDir, bookSrcRel, bookLogicalDir,
          srcRelDir: bookSrcRel,
        });
      }
      tasks.push({
        index: index++,
        absPath, stream, bookKey, bookLogicalDir, file, relPath, size,
        bookAbsDir, bookSrcRel,
      });
    }
  }

  function walkBooks(stream, dir, relBookKey, streamSrcDir) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (ents.some((e) => e.isDirectory() && e.name === "text")) {
      const bookKey = relBookKey || path.basename(dir);
      const bookSrcRel = path.relative(srcRoot, dir).split(path.sep).join("/");
      collectBook(stream, bookKey, dir, bookSrcRel, path.join(dir, "text"));
      return;
    }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      if (e.name === "text" || e.name === "sources" || e.name === "raw" || e.name === "scripts") continue;
      const childRel = relBookKey ? relBookKey + "/" + e.name : e.name;
      walkBooks(stream, path.join(dir, e.name), childRel, streamSrcDir);
    }
  }

  const rootEnts = fs.readdirSync(srcRoot, { withFileTypes: true });
  const streamDirs = rootEnts
    .filter((e) => e.isDirectory() && (/^\d\d_/.test(e.name) || e.name === "老子"))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const ent of streamDirs) {
    const name = ent.name;
    const abs = path.join(srcRoot, name);
    if (name === "老子") {
      const textDir = path.join(abs, "text");
      if (isDir(textDir)) {
        collectBook(LAOZI_STREAM, "老子", abs, "老子", textDir);
      }
    } else {
      walkBooks(name, abs, "", abs);
    }
  }
  return { tasks, booksFound };
}

// ---------- 分块与写分片 ----------

function splitOversizedBlocks(blocks) {
  let need = false;
  for (const b of blocks) if (b.x && b.x.length > MAX_BLOCK_CHARS) { need = true; break; }
  if (!need) return blocks;
  const out = [];
  for (const b of blocks) {
    if (!b.x || b.x.length <= MAX_BLOCK_CHARS) { out.push(b); continue; }
    const text = b.x;
    let pos = 0;
    while (pos < text.length) {
      let end = Math.min(text.length, pos + MAX_BLOCK_CHARS);
      if (end < text.length) {
        const nl = text.lastIndexOf("\n", end);
        if (nl > pos + MAX_BLOCK_CHARS * 0.5) end = nl + 1;
        else {
          const c = text.charCodeAt(end);
          if (c >= 0xdc00 && c <= 0xdfff) end--; // 不拆代理对
        }
      }
      const piece = text.slice(pos, end);
      if (piece) {
        const nb = { t: b.t, x: piece };
        if (b.lv !== undefined) nb.lv = b.lv;
        out.push(nb);
      }
      pos = end;
    }
  }
  return out;
}

function writeTextParts(outTextDir, id, blocks) {
  fs.mkdirSync(outTextDir, { recursive: true });
  const sections = [];
  const groups = [];
  let cur = [];
  let curBytes = 0;
  const HEADER_OVERHEAD = 160;

  for (let idx = 0; idx < blocks.length; idx++) {
    const b = blocks[idx];
    if (b.t === "h") sections.push({ block: idx, lv: b.lv, x: b.x });
    const bj = JSON.stringify(b);
    const add = Buffer.byteLength(bj, "utf8") + 1;
    if (cur.length > 0 && (cur.length >= MAX_BLOCKS_PER_PART || curBytes + add + HEADER_OVERHEAD > MAX_PART_JSON_BYTES)) {
      groups.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(bj);
    curBytes += add;
  }
  if (cur.length > 0) groups.push(cur);

  const parts = [];
  let rawBytes = 0;
  let gzipBytes = 0;
  const of = groups.length;
  for (let gi = 0; gi < groups.length; gi++) {
    const json = '{"id":' + JSON.stringify(id) + ',"part":' + (gi + 1) + ',"of":' + of + ',"blocks":[' + groups[gi].join(",") + "]}";
    const rawBuf = Buffer.from(json, "utf8");
    if (rawBuf.length > MAX_PART_JSON_BYTES) {
      // 理论上不会发生（planning 有 overhead 保护）；记录警告便于排查
      console.warn(`警告: ${id} p${gi + 1} 未压缩大小 ${rawBuf.length} 超过 1.5MB`);
    }
    const gz = zlib.gzipSync(rawBuf, { level: GZIP_LEVEL });
    const fileName = "p" + String(gi + 1).padStart(3, "0") + ".json.gz";
    fs.writeFileSync(path.join(outTextDir, fileName), gz);
    parts.push({ file: fileName, blocks: groups[gi].length, bytes: gz.length });
    rawBytes += rawBuf.length;
    gzipBytes += gz.length;
  }

  // 清理旧的多余分片（同 textId 重构建且分片变少时）
  try {
    for (const f of fs.readdirSync(outTextDir)) {
      const m = /^p(\d+)\.json\.gz$/.exec(f);
      if (m && Number(m[1]) > of) {
        try { fs.unlinkSync(path.join(outTextDir, f)); } catch {}
      }
    }
  } catch {}

  const meta = { id, blocks: blocks.length, parts, sections };
  const metaBuf = Buffer.from(JSON.stringify(meta), "utf8");
  fs.writeFileSync(path.join(outTextDir, "meta.json"), metaBuf);

  return { parts, sections, rawBytes, gzipBytes, metaBytes: metaBuf.length };
}

function processOne(task, outDir) {
  const buf = fs.readFileSync(task.absPath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const text = buf.toString("utf8");
  const { fields, body, hasFrontMatter } = parseFrontMatter(text);
  let blocks = markdownToBlocks(body);
  if (!blocks.length) {
    blocks = [{ t: "p", x: fields.title || task.file.replace(/\.md$/i, "") }];
  }
  blocks = splitOversizedBlocks(blocks);
  const stats = countTextStats(blocks);
  const lang = detectLang(body);
  const textId = textIdOf(task.relPath);
  const bookId = bookIdOf(task.stream, task.bookKey);
  const outTextDir = path.join(outDir, "texts", textId);
  const written = writeTextParts(outTextDir, textId, blocks);
  const license = fields.license || "";

  return {
    taskIndex: task.index,
    task: {
      stream: task.stream, bookKey: task.bookKey, file: task.file,
      relPath: task.relPath, bookLogicalDir: task.bookLogicalDir, bookSrcRel: task.bookSrcRel,
    },
    textId, bookId, fields, hasFrontMatter,
    lang, chars: stats.chars, words: stats.words,
    bytes: buf.length, sha256,
    blocks: blocks.length, parts: written.parts.length,
    licenseClass: classifyLicense(license),
    // 仅供构建报告使用，不进入 catalog
    rawBytes: written.rawBytes, gzipBytes: written.gzipBytes, metaBytes: written.metaBytes,
  };
}

// ---------- worker ----------

if (!isMainThread) {
  if (workerData && workerData.__classicsBuildWorker) {
    const results = [];
    for (const task of workerData.tasks) {
      try {
        results.push(processOne(task, workerData.outDir));
      } catch (err) {
        results.push({ taskIndex: task.index, error: String((err && err.stack) || err), task });
      }
      if (parentPort) parentPort.postMessage({ type: "progress" });
    }
    if (parentPort) parentPort.postMessage({ type: "done", results });
  }
} else {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  });
}

// ---------- 主流程 ----------

function pickNonEmpty(...vals) {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function loadBookMetaLookup(srcRoot) {
  const map = new Map();
  const add = (dir, obj) => {
    if (!dir) return;
    const key = String(dir).replace(/\\/g, "/");
    const cur = map.get(key) || {};
    map.set(key, {
      title: cur.title || obj.title || "",
      author: cur.author || obj.author || "",
      era: cur.era || obj.era || "",
      year: cur.year != null ? cur.year : (obj.year != null ? obj.year : null),
      yearText: cur.yearText || obj.yearText || "",
      yearNote: cur.yearNote || obj.yearNote || "",
      yearConfidence: cur.yearConfidence || obj.yearConfidence || "",
    });
  };
  // 兼容现有未清洗语料根下的 书单.json
  try {
    const p = path.join(srcRoot, "书单.json");
    if (isFile(p)) {
      const arr = JSON.parse(fs.readFileSync(p, "utf8"));
      if (Array.isArray(arr)) {
        for (const x of arr) add(x.dir, { title: x.name || x.title || "", author: x.author || "", era: x.era || "" });
      }
    }
  } catch (e) {
    console.warn("读取 书单.json 失败:", e.message);
  }
  // 兼容 classics-texts/catalog/books.json
  try {
    const p = path.join(srcRoot, "catalog", "books.json");
    if (isFile(p)) {
      const j = JSON.parse(fs.readFileSync(p, "utf8"));
      const arr = Array.isArray(j) ? j : (j.books || []);
      for (const x of arr) add(x.dir || x.path, {
        title: x.name || x.title || "", author: x.author || "", era: x.era || "",
        year: x.year != null ? x.year : null,
        yearText: x.yearText || "", yearNote: x.yearNote || "", yearConfidence: x.yearConfidence || "",
      });
    }
  } catch {}
  return map;
}

function buildBookInfo(booksFound, lookup) {
  const info = new Map();
  for (const [logicalDir, b] of booksFound) {
    let entry = {};
    try {
      const ep = path.join(b.bookAbsDir, "条目.json");
      if (isFile(ep)) entry = JSON.parse(fs.readFileSync(ep, "utf8")) || {};
    } catch {}
    const fb = lookup.get(logicalDir) || lookup.get(b.bookSrcRel) || lookup.get(b.bookKey) || {};
    const leaf = b.bookKey.split("/").pop() || b.bookKey;
    const cleanTitle = (v) => String(v || "").replace(/^\d+_/, "").trim();
    const title = pickNonEmpty(
      cleanTitle(entry.name),
      cleanTitle(entry.title),
      cleanTitle(fb.title),
      leaf.replace(/^\d+_/, ""),
      leaf
    );
    const author = pickNonEmpty(entry.author, fb.author, "");
    const era = pickNonEmpty(entry.era, fb.era, "");
    info.set(logicalDir, {
      id: bookIdOf(b.stream, b.bookKey),
      stream: b.stream,
      bookKey: b.bookKey,
      title,
      author,
      era,
      year: fb.year != null ? fb.year : null,
      yearText: fb.yearText || "",
      yearNote: fb.yearNote || "",
      yearConfidence: fb.yearConfidence || "",
    });
  }
  return info;
}

function partitionByLoad(tasks, jobs) {
  const sorted = [...tasks].sort((a, b) => (b.size - a.size) || (a.index - b.index));
  const n = Math.max(1, Math.min(jobs, sorted.length));
  const buckets = Array.from({ length: n }, () => []);
  for (let i = 0; i < sorted.length; i++) buckets[i % n].push(sorted[i]);
  return buckets;
}

function runWorkers(tasks, outDir, jobs, onProgress) {
  return new Promise((resolve) => {
    const buckets = partitionByLoad(tasks, jobs).filter((b) => b.length > 0);
    if (!buckets.length) return resolve([]);
    const all = [];
    let remaining = buckets.length;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve(all);
    };
    for (const bucket of buckets) {
      const w = new Worker(new URL(import.meta.url), {
        workerData: { __classicsBuildWorker: true, tasks: bucket, outDir },
      });
      let gotDone = false;
      w.on("message", (msg) => {
        if (!msg) return;
        if (msg.type === "progress") onProgress();
        else if (msg.type === "done") {
          gotDone = true;
          for (const r of msg.results || []) all.push(r);
          remaining--;
          if (remaining === 0) finish();
        }
      });
      w.on("error", (err) => {
        console.error("worker error:", err && err.message ? err.message : err);
        if (!gotDone) { remaining--; if (remaining === 0) finish(); }
      });
      w.on("exit", (code) => {
        if (!gotDone) {
          if (code !== 0) console.error("worker exit code:", code);
          remaining--;
          if (remaining === 0) finish();
        }
      });
    }
  });
}

// 清洗流水线在 front matter 写入 clean_ops: "trailingWs,blankCollapse,reflow"
function parseCleanOps(fields) {
  const raw = fields && fields.clean_ops ? String(fields.clean_ops) : "";
  if (!raw) return [];
  return raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

function countBy(arr, fn) {
  const m = new Map();
  for (const x of arr) {
    const k = fn(x);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

function sortedCounts(map) {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

/** 读站点下线清单（相对语料根的路径）。文件不存在或 paths 为空即视为无下线。 */
function loadExcludedPaths() {
  const p = path.join(SITE_DIR, "build", "exclude-texts.json");
  const set = new Set();
  if (!isFile(p)) return set;
  try {
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const x of j.paths || []) if (typeof x === "string" && x.trim()) set.add(x.trim().replace(/\\/g, "/"));
  } catch (e) {
    console.warn("读取 exclude-texts.json 失败（忽略）:", e.message);
  }
  return set;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  let srcRoot;
  if (opts.src) srcRoot = path.resolve(opts.src);
  else {
    const cleaned = path.resolve(PROJECT_ROOT, "classics-texts");
    srcRoot = isDir(cleaned) ? cleaned : PROJECT_ROOT;
  }
  if (!isDir(srcRoot)) throw new Error("语料根不存在: " + srcRoot);
  const outDir = opts.out ? path.resolve(opts.out) : path.join(SITE_DIR, "data");
  const only = opts.only || "";
  const defaultJobs = Math.max(1, Math.min(12, (typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length) - 1));
  const jobs = Number.isFinite(opts.jobs) && opts.jobs > 0 ? Math.floor(opts.jobs) : defaultJobs;

  const t0 = Date.now();
  console.log("语料根:", srcRoot);
  console.log("输出目录:", outDir);
  if (only) console.log("限定范围(--only):", only);

  const { tasks, booksFound } = collectTexts(srcRoot, only);

  // 站点下线清单（build/exclude-texts.json）：这些文本不构建、不进 catalog，库内文件保留不动
  const excludedRel = loadExcludedPaths();
  if (excludedRel.size) {
    const before = tasks.length;
    const kept = tasks.filter((t) => !excludedRel.has(t.relPath));
    const keptBooks = new Set(kept.map((t) => t.bookLogicalDir));
    for (const k of [...booksFound.keys()]) if (!keptBooks.has(k)) booksFound.delete(k);
    tasks.length = 0;
    tasks.push(...kept);
    console.log(`下线清单命中 ${before - kept.length} 个文本（库内文件保留）`);
    // 清掉此前已生成的站点数据，避免残留
    for (const rel of excludedRel) {
      const dir = path.join(outDir, "texts", textIdOf(rel));
      if (isDir(dir)) { fs.rmSync(dir, { recursive: true, force: true }); console.log("  已移除站点数据 " + textIdOf(rel)); }
    }
  }

  if (!tasks.length) {
    console.error("没有找到匹配的文本（检查 --src / --only）");
    process.exitCode = 1;
    return;
  }
  const totalBytes = tasks.reduce((a, t) => a + t.size, 0);
  console.log(`待处理文本 ${tasks.length} 个（约 ${(totalBytes / 1048576).toFixed(1)} MB），书籍 ${booksFound.size} 本，worker ${jobs}`);

  const lookup = loadBookMetaLookup(srcRoot);
  const bookInfo = buildBookInfo(booksFound, lookup);

  // 进度
  let doneFiles = 0;
  const totalFiles = tasks.length;
  let lastLog = Date.now();
  const onProgress = () => {
    doneFiles++;
    const now = Date.now();
    if (doneFiles === totalFiles || doneFiles % 50 === 0 || now - lastLog > 5000) {
      lastLog = now;
      const pct = ((doneFiles / totalFiles) * 100).toFixed(1);
      process.stdout.write(`  [${doneFiles}/${totalFiles}] ${pct}%  ${((now - t0) / 1000).toFixed(1)}s\n`);
    }
  };

  let rawResults;
  if (jobs === 1 || tasks.length === 1) {
    rawResults = [];
    for (const task of tasks) {
      try { rawResults.push(processOne(task, outDir)); }
      catch (err) { rawResults.push({ taskIndex: task.index, error: String((err && err.stack) || err), task }); }
      onProgress();
    }
  } else {
    rawResults = await runWorkers(tasks, outDir, jobs, onProgress);
  }

  const errors = rawResults.filter((r) => r.error);
  const results = rawResults.filter((r) => !r.error).sort((a, b) => a.taskIndex - b.taskIndex);

  // ---------- 组装 catalog ----------
  const texts = [];
  const bookMap = new Map();
  let totalChars = 0, totalWords = 0;
  let totalRawParts = 0, totalGzipParts = 0, totalMetaBytes = 0;
  const missingCounts = Object.fromEntries(FM_KEYS.map((k) => [k, 0]));
  let noFrontMatter = 0;

  for (const r of results) {
    const b = bookInfo.get(r.task.bookLogicalDir);
    const bookTitle = b ? b.title : r.task.bookKey;
    for (const k of FM_KEYS) {
      if (!r.fields || !r.fields[k]) missingCounts[k]++;
    }
    if (!r.hasFrontMatter) noFrontMatter++;

    const textObj = {
      id: r.textId,
      bookId: r.bookId,
      stream: r.task.stream,
      book: bookTitle,
      file: r.task.file,
      path: r.task.relPath,
      title: r.fields.title || "",
      author: r.fields.author || "",
      edition: r.fields.edition || "",
      source: r.fields.source || "",
      url: r.fields.url || "",
      license: r.fields.license || "",
      licenseClass: r.licenseClass,
      lang: r.lang,
      chars: r.chars,
      words: r.words,
      bytes: r.bytes,
      sha256: r.sha256,
      blocks: r.blocks,
      parts: r.parts,
      cleaned: parseCleanOps(r.fields),
    };
    texts.push(textObj);
    totalChars += r.chars;
    totalWords += r.words;
    totalRawParts += r.rawBytes || 0;
    totalGzipParts += r.gzipBytes || 0;
    totalMetaBytes += r.metaBytes || 0;

    let bk = bookMap.get(r.task.bookLogicalDir);
    if (!bk) {
      bk = {
        id: r.bookId,
        stream: r.task.stream,
        title: bookTitle,
        author: b ? b.author : "",
        era: b ? b.era : "",
        year: b && b.year != null ? b.year : null,
        yearText: b ? b.yearText || "" : "",
        yearNote: b ? b.yearNote || "" : "",
        yearConfidence: b ? b.yearConfidence || "" : "",
        texts: [],
        chars: 0,
        langs: new Set(),
      };
      bookMap.set(r.task.bookLogicalDir, bk);
    }
    bk.texts.push(r.textId);
    bk.chars += r.chars;
    bk.langs.add(r.lang);
  }

  // 跨书目共享文本（classics-texts/tools/shared-texts.json）：同一份文本挂到多个书目下
  const sharedFile = path.join(srcRoot, "tools", "shared-texts.json");
  if (isFile(sharedFile)) {
    try {
      const shared = JSON.parse(fs.readFileSync(sharedFile, "utf8"));
      const textByRel = new Map(texts.map((t) => [t.path, t]));
      for (const e of shared.entries || []) {
        const kt = textByRel.get(e.keep);
        if (!kt) { console.warn("shared-texts.json：keep 不在本次构建范围内：" + e.keep); continue; }
        for (const bp of e.alsoIn || []) {
          const bk = bookMap.get(bp);
          if (!bk) { console.warn("shared-texts.json：alsoIn 书目不在本次构建范围内：" + bp); continue; }
          if (bk.texts.includes(kt.id)) continue;
          bk.texts.push(kt.id);
          bk.chars += kt.chars;
          bk.langs.add(kt.lang);
        }
      }
    } catch (err) { console.warn("读取 shared-texts.json 失败:", err.message); }
  }

  const books = [...bookMap.values()].map((b) => ({
    id: b.id,
    stream: b.stream,
    title: b.title,
    author: b.author,
    era: b.era,
    year: b.year != null ? b.year : null,
    yearText: b.yearText || b.era || "",
    yearNote: b.yearNote || "",
    yearConfidence: b.yearConfidence || "",
    texts: b.texts,
    chars: b.chars,
    langs: [...b.langs].sort(),
  }));

  const streamIds = [...new Set(books.map((b) => b.stream))].sort();
  const streams = streamIds.map((id) => ({
    id,
    title: STREAM_TITLES[id] || id,
    books: books.filter((b) => b.stream === id).length,
    texts: texts.filter((t) => t.stream === id).length,
  }));

  const stats = {
    streams: streams.length,
    books: books.length,
    texts: texts.length,
    chars: totalChars,
    words: totalWords,
  };

  const now = new Date();
  const generated = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const catalog = {
    generated,
    version: 1,
    stats,
    streams,
    books,
    texts,
  };

  fs.mkdirSync(outDir, { recursive: true });
  const catalogJson = JSON.stringify(catalog);
  const catalogPath = path.join(outDir, "classics-catalog.json");
  const catalogJsPath = path.join(outDir, "classics-catalog.js");
  fs.writeFileSync(catalogPath, catalogJson);
  const safeJson = catalogJson.replace(/</g, "\\u003c");
  fs.writeFileSync(catalogJsPath, "window.CLASSICS_CATALOG=" + safeJson + ";\n");

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  const totalOutputBytes = totalGzipParts + totalMetaBytes + Buffer.byteLength(catalogJson);

  // ---------- 报告 ----------
  console.log("\n== 经典文本库构建报告 ==");
  console.log(`耗时: ${elapsed}s`);
  console.log(`脉络 ${stats.streams} / 书 ${stats.books} / 文本 ${stats.texts}；汉字 ${stats.chars}，拉丁词 ${stats.words}`);
  console.log(`输入原文字节: ${totalBytes}（${(totalBytes / 1048576).toFixed(1)} MB）`);
  console.log(`分片未压缩 JSON 总计: ${(totalRawParts / 1048576).toFixed(1)} MB；gzip 后: ${(totalGzipParts / 1048576).toFixed(1)} MB（压缩比 ${totalRawParts ? (totalGzipParts / totalRawParts * 100).toFixed(1) : "0"}%）`);
  console.log(`meta.json 总计: ${(totalMetaBytes / 1048576).toFixed(1)} MB；catalog 大小: ${(Buffer.byteLength(catalogJson) / 1048576).toFixed(2)} MB`);
  console.log(`数据产物总计（分片gzip + meta + catalog）: ${(totalOutputBytes / 1048576).toFixed(1)} MB；文件数: ${texts.reduce((a, t) => a + t.parts, 0) + texts.length + 2}`);
  console.log("脉络分布:", streams.map((s) => `${s.id}(${s.books}书/${s.texts}文)`).join(" "));
  console.log("语种分布:", sortedCounts(countBy(texts, (t) => t.lang)).map(([k, v]) => `${k}:${v}`).join(" "));
  console.log("licenseClass 分布:", sortedCounts(countBy(texts, (t) => t.licenseClass)).map(([k, v]) => `${k}:${v}`).join(" "));
  console.log("license 缺失/空:", missingCounts.license, "；无 front matter:", noFrontMatter);
  console.log("front matter 各字段缺失/空统计:", JSON.stringify(missingCounts));
  console.log("块类型统计:");
  console.log(`  平均每文本块数: ${(texts.reduce((a, t) => a + t.blocks, 0) / Math.max(1, texts.length)).toFixed(1)}；最大分片数: ${Math.max(...texts.map((t) => t.parts))}`);
  if (errors.length) {
    console.log(`失败文件 ${errors.length} 个:`);
    for (const e of errors.slice(0, 20)) console.log("  ", e.task && e.task.relPath, String(e.error).split("\n")[0]);
  } else {
    console.log("失败文件: 0");
  }
  console.log("目录文件:", catalogPath);
}
