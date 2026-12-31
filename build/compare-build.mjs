#!/usr/bin/env node
// 统一对读构建器：读 build/compare.d/*.json，生成 data/compare/<bookId>.json 与 data/compare/index.json。
// 契约见 build/compare.d/README.md。任何一条校验不满足即中止（退出码 1）。
//
// 用法：node build/compare-build.mjs [--src <classics-texts 根>] [--out <data 目录>] [--only <书目路径片段>] [--quiet]
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const SRC = path.resolve(argOf("src", path.join(HERE, "..", "..", "classics-texts")));
const OUT = path.resolve(argOf("out", path.join(HERE, "..", "data")));
const ONLY = argOf("only", "");
const QUIET = argv.includes("--quiet");

const ROLES = new Set(["底本", "对读", "注疏", "译文"]);
const BLOCK_KINDS = new Set(["jing", "text", "zhu", "shu", "yi", "rel"]);
const problems = [];
const warnings = [];
const fail = (msg) => { problems.push(msg); };

function readJSON(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }

// ---------- 载入目录 ----------
const booksPath = path.join(SRC, "catalog", "books.json");
const textsPath = path.join(SRC, "catalog", "texts.json");
if (!fs.existsSync(booksPath)) { console.error("找不到 " + booksPath + "，请先在 classics-texts 里运行 node tools/build_catalog.mjs"); process.exit(1); }
const books = readJSON(booksPath);
const texts = fs.existsSync(textsPath) ? readJSON(textsPath) : [];
const bookByPath = new Map(books.map((b) => [b.path, b]));
const textById = new Map(texts.map((t) => [t.id, t]));

const metaCache = new Map();
function loadMeta(textId) {
  if (metaCache.has(textId)) return metaCache.get(textId);
  const p = path.join(OUT, "texts", textId, "meta.json");
  let m = null;
  try { m = readJSON(p); } catch { m = null; }
  metaCache.set(textId, m);
  return m;
}

const blockCache = new Map();
/** 读出一个文本的全部块（按全局块号顺序）。 */
function loadBlocks(textId) {
  if (blockCache.has(textId)) return blockCache.get(textId);
  const meta = loadMeta(textId);
  let blocks = [];
  if (meta) {
    for (const p of meta.parts || []) {
      const f = path.join(OUT, "texts", textId, p.file);
      const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString("utf8"));
      blocks = blocks.concat(j.blocks || []);
    }
  }
  blockCache.set(textId, blocks);
  return blocks;
}

/** 多 textId 版本：按 textIds 顺序拼出虚拟 meta（sections 块号加上前序偏移）。 */
function concatMeta(ids) {
  let off = 0;
  const sections = [];
  for (const id of ids) {
    const m = loadMeta(id);
    if (!m) return null;
    for (const s of m.sections || []) sections.push({ block: (s.block | 0) + off, lv: s.lv, x: s.x });
    off += m.blocks || 0;
  }
  return { blocks: off, sections };
}
/** 多 textId 版本：按 textIds 顺序拼出虚拟块序列。 */
function concatBlocks(ids) {
  let out = [];
  for (const id of ids) out = out.concat(loadBlocks(id));
  return out;
}

/** 拼接文本并记录每块起点，用于锚点定位。 */
function buildFlat(blocks) {
  let s = "";
  const starts = [];
  for (let i = 0; i < blocks.length; i++) { starts.push(s.length); s += blocks[i].x || ""; }
  return { s, starts };
}
function posOfPair(flat, blocks, pair, tag, what) {
  const [b, o] = pair;
  if (!Number.isInteger(b) || !Number.isInteger(o) || b < 0 || b > blocks.length) { fail(tag + "：" + what + " 的 [块,偏移] 非法"); return null; }
  if (b === blocks.length) { if (o !== 0) { fail(tag + "：" + what + " 的偏移非法"); return null; } return flat.s.length; }
  if (o < 0 || o > (blocks[b].x || "").length) { fail(tag + "：" + what + " 的偏移 " + o + " 超出块 " + b + " 的长度"); return null; }
  return flat.starts[b] + o;
}
function locate(flat, pos) {
  let lo = 0, hi = flat.starts.length - 1, ans = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (flat.starts[mid] <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return [ans, pos - flat.starts[ans]];
}
function nthIndexOf(s, needle, n) {
  let idx = -1;
  for (let k = 0; k < n; k++) { idx = s.indexOf(needle, idx + 1); if (idx < 0) return -1; }
  return idx;
}

// ---------- 单元切分（sections / order 模式） ----------
function rangesFromSections(meta, picked) {
  const all = (meta.sections || []).slice().sort((a, b) => a.block - b.block);
  return picked.map((sec) => {
    const next = all.find((s) => s.block > sec.block);
    return [sec.block, next ? next.block : meta.blocks];
  });
}
function pickSections(meta, level, pattern) {
  const re = pattern ? new RegExp(pattern) : null;
  return (meta.sections || [])
    .filter((s) => (level == null || s.lv === level) && (!re || re.test(s.x || "")))
    .sort((a, b) => a.block - b.block);
}

/** 解析起点。返回 { pos } 或 null。 */
function resolveFrom(tag, key, unitN, ref, flat, blocks) {
  if (typeof ref.from === "string") {
    const occ = Number.isInteger(ref.occurrence) && ref.occurrence > 0 ? ref.occurrence : 1;
    const i = nthIndexOf(flat.s, ref.from, occ);
    if (i < 0) { fail(tag + "：单元 " + unitN + " 版本 " + key + " 找不到起点锚点「" + ref.from + "」（第 " + occ + " 次出现）"); return null; }
    return { pos: i };
  }
  if (Array.isArray(ref.from)) {
    const p = posOfPair(flat, blocks, ref.from, tag, "单元 " + unitN + " 版本 " + key + " 的 from");
    return p == null ? null : { pos: p };
  }
  fail(tag + "：单元 " + unitN + " 版本 " + key + " 缺 from");
  return null;
}

/** 解析终点（仅当 ref 显式写了 to / toBefore / [块,偏移] 时）。 */
function resolveTo(tag, key, unitN, ref, flat, blocks) {
  if (typeof ref.to === "string") {
    const occ = Number.isInteger(ref.toOccurrence) && ref.toOccurrence > 0 ? ref.toOccurrence : 1;
    const i = nthIndexOf(flat.s, ref.to, occ);
    if (i < 0) { fail(tag + "：单元 " + unitN + " 版本 " + key + " 找不到终点锚点「" + ref.to + "」（第 " + occ + " 次出现）"); return null; }
    return i + ref.to.length;
  }
  if (typeof ref.toBefore === "string") {
    const occ = Number.isInteger(ref.toOccurrence) && ref.toOccurrence > 0 ? ref.toOccurrence : 1;
    const i = nthIndexOf(flat.s, ref.toBefore, occ);
    if (i < 0) { fail(tag + "：单元 " + unitN + " 版本 " + key + " 找不到终点锚点「" + ref.toBefore + "」（第 " + occ + " 次出现）"); return null; }
    return i;
  }
  if (Array.isArray(ref.to)) {
    const p = posOfPair(flat, blocks, ref.to, tag, "单元 " + unitN + " 版本 " + key + " 的 to");
    return p == null ? null : p;
  }
  return undefined; // 未指定
}

/** 按 [from,to) 从块序列里切出块数组（保留 t/lv/k，丢掉空块）。 */
function sliceBlocks(blocks, from, to) {
  const out = [];
  const same = from[0] === to[0];
  for (let b = from[0]; b <= to[0] && b < blocks.length; b++) {
    const src = blocks[b];
    let x = src.x || "";
    // 起点与终点落在同一块时，两个偏移都是块内绝对偏移，必须一次截取；
    // 否则先把 from 截掉再按绝对 to 截，会多丢 from[1] 个字符。
    if (same) x = x.slice(from[1], to[1]);
    else {
      if (b === from[0]) x = x.slice(from[1]);
      if (b === to[0]) x = x.slice(0, to[1]);
    }
    if (x === "") continue;
    const o = { t: src.t || "p", x };
    if (src.lv) o.lv = src.lv;
    if (src.k) o.k = src.k;
    out.push(o);
  }
  return out;
}

/**
 * 物化 inline 前的块规范化：前端只认 {t:"h",lv?,x} 与 {t:"p",x}。
 * h 保留 lv；hr / img 无正文，丢弃；其余块型一律降为 p；k 只保留约定取值。
 */
function normalizeForInline(blocks) {
  const out = [];
  for (const b of blocks) {
    const x = (b && b.x) || "";
    if (!x) continue;
    const t = (b && b.t) || "p";
    if (t === "hr" || t === "img") continue;
    if (t === "h") {
      const o = { t: "h", x };
      if (b.lv) o.lv = b.lv;
      if (b.k && BLOCK_KINDS.has(b.k)) o.k = b.k;
      out.push(o);
    } else {
      const o = { t: "p", x };
      if (b.k && BLOCK_KINDS.has(b.k)) o.k = b.k;
      out.push(o);
    }
  }
  return out;
}

// ---------- 单书构建 ----------
function buildBook(cfgFile, cfg) {
  const tag = path.basename(cfgFile);
  const book = bookByPath.get(cfg.book);
  if (!book) { fail(tag + "：目录里没有书目 " + cfg.book); return null; }
  const bookId = book.id;
  if (!cfg.unitLabel) { fail(tag + "：unitLabel 不能为空"); return null; }

  const ownTextIds = new Set(book.texts || []);
  const baseId = cfg.base;
  if (!baseId) { fail(tag + "：缺少 base"); return null; }
  const baseOv = (cfg.versions && cfg.versions[baseId]) || {};
  if (!ownTextIds.has(baseId) && baseOv.kind !== "inline" && baseOv.kind !== "texts") { fail(tag + "：base " + baseId + " 不属于该书"); return null; }

  // ---- 版本表 ----
  const versionKeys = cfg.versions ? Object.keys(cfg.versions) : [...ownTextIds];
  if (!versionKeys.includes(baseId)) { fail(tag + "：base 必须在 versions 里"); return null; }
  const versions = [];
  const vByKey = new Map();
  const idsByKey = new Map(); // key -> 该版本包含的 textId（按顺序）
  for (const key of versionKeys) {
    const ov = (cfg.versions && cfg.versions[key]) || {};
    const kind = ov.kind || "text";
    const v = { key, kind };
    if (kind === "text") {
      if (!ownTextIds.has(key)) { fail(tag + "：版本 " + key + " 不属于该书"); continue; }
      const t = textById.get(key) || {};
      const meta = loadMeta(key);
      if (!meta) { fail(tag + "：找不到 data/texts/" + key + "/meta.json（先跑 classics-build.mjs）"); continue; }
      v.textId = key;
      v.name = ov.name || t.title || key;
      v.short = ov.short || v.name;
      v.role = ov.role || (key === baseId ? "底本" : "对读");
      v.lang = ov.lang || t.lang || "";
      v.edition = ov.edition || t.edition || "";
      v.source = ov.source || t.source || "";
      v.url = ov.url || t.url || "";
      v.license = ov.license || t.license || "";
      v.licenseClass = ov.licenseClass || t.licenseClass || "pd";
      v.blocks = meta.blocks;
      idsByKey.set(key, [key]);
    } else if (kind === "texts") {
      // 一个版本跨多个 textId（如同一译本的多分册）：按 textIds 顺序拼成一条虚拟块序列
      const ids = Array.isArray(ov.textIds) ? ov.textIds.map((x) => String(x)) : [];
      if (!ids.length) { fail(tag + "：版本 " + key + " 的 kind=texts 必须给出非空 textIds 数组"); continue; }
      let bad = false;
      let total = 0;
      for (const id of ids) {
        if (!ownTextIds.has(id)) { fail(tag + "：版本 " + key + " 的 textId " + id + " 不属于该书"); bad = true; continue; }
        const m = loadMeta(id);
        if (!m) { fail(tag + "：找不到 data/texts/" + id + "/meta.json（先跑 classics-build.mjs）"); bad = true; continue; }
        total += m.blocks || 0;
      }
      if (bad) continue;
      const t0 = textById.get(ids[0]) || {};
      v.textIds = ids;
      v.name = ov.name || t0.title || key;
      v.short = ov.short || v.name;
      v.role = ov.role || (key === baseId ? "底本" : "对读");
      v.lang = ov.lang || t0.lang || "";
      v.edition = ov.edition || t0.edition || "";
      v.source = ov.source || t0.source || "";
      v.url = ov.url || t0.url || "";
      v.license = ov.license || t0.license || "";
      v.licenseClass = ov.licenseClass || t0.licenseClass || "pd";
      v.blocks = total;
      idsByKey.set(key, ids);
    } else if (kind === "inline") {
      v.name = ov.name || key;
      v.short = ov.short || v.name;
      v.role = ov.role || (key === baseId ? "底本" : "对读");
      v.lang = ov.lang || "";
      v.file = "compare/" + bookId + "/" + key + ".json";
    } else {
      fail(tag + "：版本 " + key + " 的 kind 只能是 text / texts / inline"); continue;
    }
    if (!ROLES.has(v.role)) { fail(tag + "：版本 " + key + " 的 role 只能是 " + [...ROLES].join("/")); continue; }
    for (const f of ["group", "canBase", "ancient", "year", "dateText", "desc", "caveat", "align", "notes", "sim", "order"]) {
      if (ov[f] !== undefined) v[f] = ov[f];
    }
    versions.push(v);
    vByKey.set(key, v);
  }

  // key -> 虚拟 meta / 块序列（多 textId 版本按顺序拼接）
  const metaOfKey = (key) => {
    const ids = idsByKey.get(key);
    if (!ids) return null;
    return ids.length === 1 ? loadMeta(ids[0]) : concatMeta(ids);
  };
  const blocksOfKey = (key) => {
    const ids = idsByKey.get(key);
    if (!ids) return [];
    return ids.length === 1 ? loadBlocks(ids[0]) : concatBlocks(ids);
  };

  // ---- 单元 ----
  let units = [];
  const align = cfg.align || "manual";
  if (align === "manual") {
    if (!Array.isArray(cfg.units) || !cfg.units.length) { fail(tag + "：align=manual 时必须给出 units"); return null; }
    units = cfg.units.map((u, i) => ({ n: i + 1, title: u.title || "", part: u.part, note: u.note, refs: u.refs || {} }));
  } else if (align === "sections" || align === "order") {
    const baseMeta = metaOfKey(baseId);
    if (!baseMeta) { fail(tag + "：align=" + align + " 需要 base 的 meta.json"); return null; }
    const level = cfg.sectionLevel == null ? 2 : cfg.sectionLevel;
    const baseSecs = pickSections(baseMeta, level, cfg.unitPattern);
    if (!baseSecs.length) { fail(tag + "：base 没有可用 section（sectionLevel=" + level + "）"); return null; }
    const baseRanges = rangesFromSections(baseMeta, baseSecs);
    const refsPerUnit = baseRanges.map((r) => ({ [baseId]: r }));
    const titles = baseSecs.map((s) => s.x || "");
    for (const key of versionKeys) {
      if (key === baseId) continue;
      const v = vByKey.get(key);
      if (!v || (v.kind !== "text" && v.kind !== "texts")) continue;
      const ov = (cfg.versions && cfg.versions[key]) || {};
      const meta = metaOfKey(key);
      if (!meta) continue;
      const secs = pickSections(meta, ov.sectionLevel == null ? level : ov.sectionLevel, ov.sectionPattern);
      const ranges = rangesFromSections(meta, secs);
      if (align === "order" && ranges.length !== baseRanges.length) {
        fail(tag + "：align=order 要求 " + key + " 的 section 数（" + ranges.length + "）与 base（" + baseRanges.length + "）相等");
        continue;
      }
      if (align === "sections" && ranges.length > baseRanges.length) {
        fail(tag + "：" + key + " 的 section 数（" + ranges.length + "）多于 base（" + baseRanges.length + "），请改用 sectionPattern 或手写 units");
        continue;
      }
      ranges.forEach((r, i) => { refsPerUnit[i][key] = r; });
      if (align === "sections" && ranges.length < baseRanges.length) {
        warnings.push(tag + "：" + key + " 只有 " + ranges.length + "/" + baseRanges.length + " 个单元，其余缺");
      }
    }
    units = refsPerUnit.map((refs, i) => ({ n: i + 1, title: titles[i], refs }));
  } else {
    fail(tag + "：align 只能是 manual / sections / order"); return null;
  }

  // ---- 解析引用（两遍：先起点，后终点） ----
  const refsByKey = new Map();
  for (const u of units) {
    for (const [key, ref] of Object.entries(u.refs)) {
      const v = vByKey.get(key);
      if (!v) { fail(tag + "：单元 " + u.n + " 的 refs 引用了未声明的版本 " + key); continue; }
      if (v.kind === "inline") {
        if (typeof ref !== "string") fail(tag + "：单元 " + u.n + " 版本 " + key + " 是 inline，refs 必须是单元键字符串");
        continue;
      }
      if (!refsByKey.has(key)) refsByKey.set(key, []);
      refsByKey.get(key).push({ n: u.n, ref });
    }
  }

  const resolved = new Map(); // key -> [{n, fromPos, toPos, whole}]
  const needsInline = new Set();
  for (const [key, list] of refsByKey) {
    const blocks = blocksOfKey(key);
    if (!blocks.length) { fail(tag + "：读不到 " + key + " 的分片内容"); continue; }
    const flat = buildFlat(blocks);
    const froms = list.map(({ n, ref }) => {
      if (Array.isArray(ref)) {
        if (ref.length !== 2 || !Number.isInteger(ref[0]) || !Number.isInteger(ref[1])) {
          fail(tag + "：单元 " + n + " 版本 " + key + " 的区间必须是 [start, end) 两个整数"); return null;
        }
        const [s, e] = ref;
        if (!(s >= 0 && e > s && e <= blocks.length)) {
          fail(tag + "：单元 " + n + " 版本 " + key + " 的区间 [" + s + "," + e + ") 超出 0.." + blocks.length); return null;
        }
        const fromPos = flat.starts[s];
        const toPos = e === blocks.length ? flat.s.length : flat.starts[e];
        return { pos: fromPos, toPos, whole: true };
      }
      if (!ref || typeof ref !== "object") { fail(tag + "：单元 " + n + " 版本 " + key + " 的 refs 形式无效"); return null; }
      const f = resolveFrom(tag, key, n, ref, flat, blocks);
      if (!f) return null;
      const t = resolveTo(tag, key, n, ref, flat, blocks);
      return { pos: f.pos, toPos: t === undefined ? null : t, whole: false };
    });

    const out = [];
    list.forEach(({ n, ref }, i) => {
      const f = froms[i];
      if (!f) return;
      let toPos = f.toPos;
      if (toPos == null) {
        // 只写了 from：止于该版本下一个有起点的单元；没有下一个就止于文本末尾
        let next = null;
        for (let j = i + 1; j < list.length; j++) if (froms[j]) { next = froms[j]; break; }
        toPos = next ? next.pos : flat.s.length;
      }
      if (!(toPos > f.pos)) { fail(tag + "：单元 " + n + " 版本 " + key + " 的终点不晚于起点"); return; }
      if (!f.whole) needsInline.add(key);
      out.push({ n, fromPos: f.pos, toPos, whole: f.whole });
    });
    resolved.set(key, out);
  }

  // 区间不重叠（按文本位置）
  for (const [key, list] of resolved) {
    const sorted = list.slice().sort((a, b) => a.fromPos - b.fromPos);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].fromPos < sorted[i - 1].toPos) {
        fail(tag + "：版本 " + key + " 的单元 " + sorted[i - 1].n + " 与 " + sorted[i].n + " 区间重叠");
      }
    }
  }

  // 多 textId 版本一律物化：前端只认单 textId 的 kind:text，跨文本的版本必须落成 inline 文件
  for (const [key, v] of vByKey) if (v && v.kind === "texts") needsInline.add(key);

  // 物化需要字符级切分的版本
  const outBookDir = path.join(OUT, "compare", bookId);
  for (const key of needsInline) {
    const v = vByKey.get(key);
    const blocks = blocksOfKey(key);
    const flat = buildFlat(blocks);
    const outUnits = {};
    for (const r of resolved.get(key) || []) {
      outUnits[String(r.n)] = normalizeForInline(sliceBlocks(blocks, locate(flat, r.fromPos), locate(flat, r.toPos)));
    }
    fs.mkdirSync(outBookDir, { recursive: true });
    const file = "compare/" + bookId + "/" + key + ".json";
    fs.writeFileSync(path.join(OUT, file), JSON.stringify({ key, units: outUnits }));
    v.kind = "inline";
    v.file = file;
    // 多 textId 版本保留 textIds 供溯源；单 textId 版本照旧写 textId
    if (!v.textIds) v.textId = key;
    delete v.blocks;
    for (const u of units) if (u.refs[key] !== undefined) u.refs[key] = String(u.n);
  }

  // ---- 校验 ----
  units.forEach((u, i) => {
    if (u.n !== i + 1) fail(tag + "：units[].n 必须从 1 连续编号（第 " + (i + 1) + " 项为 " + u.n + "）");
    for (const [key, ref] of Object.entries(u.refs)) {
      const v = vByKey.get(key);
      if (!v || v.kind !== "inline") continue;
      if (typeof ref !== "string") { fail(tag + "：单元 " + u.n + " 版本 " + key + " 是 inline，refs 必须是单元键字符串"); continue; }
      const p = path.join(OUT, v.file);
      if (!fs.existsSync(p)) { fail(tag + "：缺少 inline 版本文件 " + v.file); continue; }
      const data = readJSON(p);
      if (!data.units || !(ref in data.units)) fail(tag + "：inline 版本 " + key + " 缺单元键 " + ref);
    }
  });
  for (const v of versions) {
    if (v.kind !== "inline") continue;
    const p = path.join(OUT, v.file);
    if (!fs.existsSync(p)) continue;
    const data = readJSON(p);
    for (const [uk, blocks] of Object.entries(data.units || {})) {
      (blocks || []).forEach((b, i) => {
        if (!b || typeof b.t !== "string" || !b.t || typeof b.x !== "string") {
          fail(tag + "：inline " + v.key + " 单元 " + uk + " 第 " + (i + 1) + " 块结构无效");
        } else if (b.k && !BLOCK_KINDS.has(b.k)) {
          fail(tag + "：inline " + v.key + " 单元 " + uk + " 第 " + (i + 1) + " 块的 k=" + b.k + " 不在允许取值内");
        }
      });
    }
  }

  const out = {
    bookId,
    book: cfg.book,
    title: cfg.title || book.title,
    generated: new Date().toISOString().slice(0, 10),
    unitLabel: cfg.unitLabel,
    note: cfg.note || "",
    versions,
    units,
  };
  for (const f of ["intro", "groups", "eras"]) if (cfg[f] !== undefined) out[f] = cfg[f];
  return out;
}

// ---------- 主流程 ----------
const cfgDir = path.join(HERE, "compare.d");
const cfgFiles = fs.existsSync(cfgDir)
  ? fs.readdirSync(cfgDir).filter((f) => f.endsWith(".json")).sort()
  : [];
const outDir = path.join(OUT, "compare");
fs.mkdirSync(outDir, { recursive: true });

const index = { generated: new Date().toISOString().slice(0, 10), books: {} };
let built = 0;
for (const f of cfgFiles) {
  const cfgPath = path.join(cfgDir, f);
  let cfg;
  try { cfg = readJSON(cfgPath); } catch (e) { fail(f + "：JSON 解析失败 " + e.message); continue; }
  if (ONLY && !String(cfg.book || "").includes(ONLY)) continue;
  const res = buildBook(cfgPath, cfg);
  if (!res) continue;
  fs.writeFileSync(path.join(outDir, res.bookId + ".json"), JSON.stringify(res));
  index.books[res.bookId] = { units: res.units.length, versions: res.versions.length, title: res.title, book: res.book };
  built++;
  if (!QUIET) {
    const inl = res.versions.filter((v) => v.kind === "inline").length;
    console.log("  " + res.book + " → " + res.bookId + "：单元 " + res.units.length + "，版本 " + res.versions.length + "（内联 " + inl + "）");
  }
}

if (!ONLY) fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify(index));

if (warnings.length && !QUIET) {
  console.log("告警 " + warnings.length + " 条：");
  for (const w of warnings.slice(0, 30)) console.log("  " + w);
}
if (problems.length) {
  console.error("对读配置有 " + problems.length + " 处问题，已中止：");
  for (const p of problems.slice(0, 40)) console.error("  " + p);
  if (problems.length > 40) console.error("  ……另有 " + (problems.length - 40) + " 处");
  process.exit(1);
}
console.log("对读数据：配置 " + cfgFiles.length + " 份，生成 " + built + " 本 → " + path.relative(process.cwd(), outDir));