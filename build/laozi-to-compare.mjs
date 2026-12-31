#!/usr/bin/env node
// 把老子页的专属数据（data/laozi/*.js，window.CLASSICS_TEXT.laozi）迁到统一对读格式：
//   data/compare/<bookId>/<key>.json   —— 每个版本一份，units 键为通行章次
//   build/compare.d/01_华夏_老子.json   —— 对读配置
// 只读 data/laozi 与 data/index.js，不改它们；旧 laozi.html 仍可继续使用。
//
// 用法：node build/laozi-to-compare.mjs [--src <classics-texts 根>] [--out <data 目录>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const SRC = path.resolve(argOf("src", path.join(HERE, "..", "..", "classics-texts")));
const OUT = path.resolve(argOf("out", path.join(HERE, "..", "data")));

const BOOK_PATH = "01_华夏/老子";
const BASE_KEY = "wangbi-ws";

function evalWindow(file) {
  const w = {};
  new Function("window", fs.readFileSync(file, "utf8") + "\n;return window;")(w);
  return w;
}

const books = JSON.parse(fs.readFileSync(path.join(SRC, "catalog", "books.json"), "utf8"));
const book = books.find((b) => b.path === BOOK_PATH);
if (!book) { console.error("目录里找不到 " + BOOK_PATH); process.exit(1); }
const bookId = book.id;

const idxWin = evalWindow(path.join(OUT, "index.js"));
const IDX = (idxWin.CLASSICS_INDEX.books || []).find((b) => b.id === "laozi");
if (!IDX) { console.error("data/index.js 里找不到 laozi 条目"); process.exit(1); }
const unitTitles = IDX.unitTitles || [];
const UNIT_COUNT = IDX.units || unitTitles.length || 81;

const laoziDir = path.join(OUT, "laozi");
const files = fs.readdirSync(laoziDir).filter((f) => f.endsWith(".js") && f !== "catalog.js").sort();
const versions = [];
for (const f of files) {
  const w = evalWindow(path.join(laoziDir, f));
  const store = (w.CLASSICS_TEXT || {}).laozi || {};
  for (const [key, v] of Object.entries(store)) versions.push({ key, v });
}
if (!versions.length) { console.error("data/laozi 里没有版本数据"); process.exit(1); }

const outBookDir = path.join(OUT, "compare", bookId);
fs.mkdirSync(outBookDir, { recursive: true });

const baseV = versions.find((x) => x.key === BASE_KEY);
if (!baseV) { console.error("找不到底本 " + BASE_KEY); process.exit(1); }

const cfgVersions = {};
const skipped = [];
let blockTotal = 0;
for (const { key, v } of versions) {
  const chapters = v.chapters || {};
  const chKeys = Object.keys(chapters);
  if (!chKeys.length) { skipped.push({ key, name: v.name, reason: "没有逐章数据（仅附录/参考）" }); continue; }
  const units = {};
  for (const ck of chKeys) {
    const blocks = (chapters[ck] || []).map((b) => {
      const o = { t: "p", x: String(b.s == null ? "" : b.s) };
      if (b.k) o.k = b.k;
      return o;
    });
    units[ck] = blocks;
    blockTotal += blocks.length;
  }
  fs.writeFileSync(path.join(outBookDir, key + ".json"), JSON.stringify({ key, units }));

  const kind = v.kind || "base";
  const role = key === BASE_KEY ? "底本" : (kind === "commentary" ? "注疏" : "对读");
  const ov = {
    kind: "inline",
    name: v.name || key,
    short: v.short || v.name || key,
    role,
    lang: "zh",
    group: v.group || "",
  };
  if (v.canBase !== undefined) ov.canBase = v.canBase;
  if (v.ancient !== undefined) ov.ancient = v.ancient;
  if (v.year !== undefined) ov.year = v.year;
  if (v.dateText) ov.dateText = v.dateText;
  if (v.desc) ov.desc = v.desc;
  if (v.caveat) ov.caveat = v.caveat;
  if (v.align) ov.align = v.align;
  if (Array.isArray(v.notes) && v.notes.length) ov.notes = v.notes;
  if (v.sim && Object.keys(v.sim).length) ov.sim = v.sim;
  if (Array.isArray(v.order) && v.order.length) ov.order = v.order;
  if (v.fm) {
    if (v.fm.edition) ov.edition = v.fm.edition;
    if (v.fm.source) ov.source = v.fm.source;
    if (v.fm.url) ov.url = v.fm.url;
    if (v.fm.license) ov.license = v.fm.license;
  }
  cfgVersions[key] = ov;
}

const baseParts = baseV.v.parts || {};
const units = [];
for (let n = 1; n <= UNIT_COUNT; n++) {
  const refs = {};
  for (const { key, v } of versions) {
    if (v.chapters && Object.prototype.hasOwnProperty.call(v.chapters, String(n))) refs[key] = String(n);
  }
  const u = { n, title: unitTitles[n - 1] || "", refs };
  const part = baseParts[String(n)];
  if (part) u.part = part;
  units.push(u);
}

const cfg = {
  book: BOOK_PATH,
  unitLabel: IDX.unit || "章",
  base: BASE_KEY,
  align: "manual",
  note: "各本一律归到通行的八十一章：底本自带章题的直接采用；章题有序而无通行章次的按顺序编号；无章题或章次不可用的由程序与通行本比对归章，偶有错位。重合度（sim）指该章经文三字片段落在王弼本同章经文中的比例，比例低说明异文多或自动归章可能有误。",
  versions: cfgVersions,
  units,
};
if (IDX.intro) cfg.intro = IDX.intro;
if (Array.isArray(IDX.groups)) cfg.groups = IDX.groups;
if (Array.isArray(IDX.eras)) cfg.eras = IDX.eras;

const cfgDir = path.join(HERE, "compare.d");
fs.mkdirSync(cfgDir, { recursive: true });
fs.writeFileSync(path.join(cfgDir, "01_华夏_老子.json"), JSON.stringify(cfg, null, 1));

console.log(JSON.stringify({
  bookId,
  versionsConverted: Object.keys(cfgVersions).length,
  skipped,
  units: units.length,
  blocks: blockTotal,
  base: BASE_KEY,
  outDir: path.relative(process.cwd(), outBookDir),
}, null, 1));