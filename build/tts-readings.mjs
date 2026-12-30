// 朗读同音字表辅助脚本
// 用法：
//   node build/tts-readings.mjs                     报告语料里的生僻字、释文括注给出的通行字、尚未收进字典的字
//   node build/tts-readings.mjs --write             把「释文括注给出唯一通行字」的条目写进 data/tts-readings.js
//                                                   （不覆盖已有条目，不动待校表）
//   node build/tts-readings.mjs --report <文件.md>   按当前字典生成《同音字待校清单》
//
// 字典本身是人工校雠的预设表：这里只负责「发现缺哪些字」「给出候选」「生成清单」，不参与运行时判断。
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const win = {};
const load = (rel) => {
  try { new Function("window", fs.readFileSync(path.join(ROOT, rel), "utf8"))(win); }
  catch (e) { throw new Error(rel + "：" + e.message); }
};

const dir = path.join(ROOT, "data/laozi");
fs.readdirSync(dir).filter((f) => f.endsWith(".js")).forEach((f) => load("data/laozi/" + f));
load("data/index.js");
load("data/dict.js");
load("data/dict-classical.js");
try { load("data/tts-readings.js"); } catch (e) { /* 还没有字典文件 */ }

const D = win.CLASSICS_DICT || { chars: {}, alias: {} };
const K = win.CLASSICS_DICT_CLASSICAL || { chars: {}, alias: {} };
const CUR = win.CLASSICS_TTS_READINGS || {};
const PEND = win.CLASSICS_TTS_READINGS_PENDING || {};
const SHORT = {};
((win.CLASSICS_INDEX && win.CLASSICS_INDEX.books) || []).forEach((b) => (b.versions || []).forEach((v) => { SHORT[v.key] = v.short || v.name || v.key; }));

const isHan = (cp) => cp >= 0x4E00 && cp <= 0x9FFF;
// 与 assets/tts.js 的 scanSkipped 口径一致：引擎不认、且属于「汉字类」的字符
const isRare = (cp) =>
  (cp >= 0x3400 && cp <= 0x4DBF) || (cp >= 0xF900 && cp <= 0xFAFF) ||
  (cp >= 0x20000 && cp <= 0x323AF) || cp === 0x3007 || (cp >= 0x2E80 && cp <= 0x2FDF) || cp === 0x3005;

// ---- 扫描语料：每个生僻字的出现次数、版本分布、紧随其后的释文括注、上下文 ----
const info = new Map();
let blocks = 0;
const T = win.CLASSICS_TEXT || {};
for (const book in T) for (const key in T[book]) {
  const rec = T[book][key];
  const texts = [];
  for (const n in rec.chapters || {}) (rec.chapters[n] || []).forEach((b) => { if (b && typeof b.s === "string") texts.push([n, b.s]); });
  (rec.extra || []).forEach((ex) => (ex.paras || []).forEach((b) => { if (b && typeof b.s === "string") texts.push([0, b.s]); }));
  for (const [n, s] of texts) {
    blocks++;
    const arr = [...s];
    for (let i = 0; i < arr.length; i++) {
      const ch = arr[i], cp = ch.codePointAt(0);
      if (isHan(cp) || !isRare(cp)) continue;
      let e = info.get(ch);
      if (!e) { e = { ch, count: 0, annotated: 0, vers: new Map(), ann: new Map(), ctx: [] }; info.set(ch, e); }
      e.count++;
      e.vers.set(key, (e.vers.get(key) || 0) + 1);
      if (e.ctx.length < 3) e.ctx.push(key + "#" + n + "「" + arr.slice(Math.max(0, i - 10), i + 11).join("") + "」");
      const nx = arr[i + 1];
      if (nx !== "（" && nx !== "〈") continue;
      const close = nx === "（" ? "）" : "〉";
      let j = i + 2, y = "";
      while (j < arr.length && arr[j] !== close && y.length < 6) { y += arr[j]; j++; }
      if (j >= arr.length || arr[j] !== close || !y) continue;
      e.annotated++;
      let a = e.ann.get(y);
      if (!a) { a = { count: 0, vers: new Set() }; e.ann.set(y, a); }
      a.count++; a.vers.add(key);
    }
  }
}

const splitPinyin = (p) => String(p || "").split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean);
function dictOf(ch) {
  const e = D.chars[ch] || (D.alias[ch] ? D.chars[D.alias[ch]] : null);
  const k = K.chars[ch] || (K.alias[ch] ? K.chars[K.alias[ch]] : null);
  return { pinyin: e ? splitPinyin(e.p) : [], kq: (k && k.kq) || "", sq: (k && k.sq) || "" };
}
const pinyinOf = (ch) => { const d = dictOf(ch); return d.pinyin[0] || ""; };
const versText = (e) => [...e.vers].sort((a, b) => b[1] - a[1]).map(([k, c]) => (SHORT[k] || k) + "×" + c).join("、");

const rows = [...info.values()].map((e) => {
  const annList = [...e.ann].sort((a, b) => b[1].count - a[1].count);
  const mapped = !!CUR[e.ch], pending = !!PEND[e.ch];
  const bracketOnly = !mapped && !pending && e.annotated === e.count;
  return {
    ch: e.ch, count: e.count, annotated: e.annotated, vers: e.vers, annList, ctx: e.ctx,
    mapped, pending, bracketOnly, missing: !mapped && !pending && !bracketOnly,
    entry: mapped ? CUR[e.ch] : (pending ? PEND[e.ch] : null),
    dict: dictOf(e.ch)
  };
}).sort((a, b) => b.count - a.count || (a.ch < b.ch ? -1 : 1));

const occ = (list) => list.reduce((a, r) => a + r.count, 0);
const missing = rows.filter((r) => r.missing);
const suggest = missing.map((r) => {
  const y = r.annList.length === 1 && [...r.annList[0][0]].every((c) => isHan(c.codePointAt(0))) ? r.annList[0][0] : "";
  return {
    ch: r.ch, count: r.count, to: y, basis: y ? "释文括注作（" + y + "）" : (r.dict.kq ? "康熙反切 " + r.dict.kq : (r.dict.sq ? "说文反切 " + r.dict.sq : "")),
    pinyin: r.dict.pinyin, vers: versText(r)
  };
});

// ---- --write：只补「释文括注给出唯一通行字」的条目 ----
const argv = process.argv.slice(2);
const reportAt = argv.includes("--report") ? argv[argv.indexOf("--report") + 1] : "";
let wrote = "";
if (argv.includes("--write")) {
  const add = suggest.filter((s) => s.to);
  if (add.length) {
    const all = Object.assign({}, CUR);
    add.forEach((s) => { all[s.ch] = [s.to, pinyinOf(s.to), s.basis]; });
    const keys = Object.keys(all).sort((a, b) => (info.get(b).count - info.get(a).count) || (a < b ? -1 : 1));
    const body = keys.map((k) => "  " + JSON.stringify(k) + ": " + JSON.stringify(all[k]) + ",").join("\n");
    const head = fs.readFileSync(path.join(ROOT, "data/tts-readings.js"), "utf8").replace(/window\.CLASSICS_TTS_READINGS[\s\S]*$/, "");
    const pendBody = Object.keys(PEND).sort((a, b) => (info.get(b).count - info.get(a).count) || (a < b ? -1 : 1))
      .map((k) => "  " + JSON.stringify(k) + ": " + JSON.stringify(PEND[k]) + ",").join("\n");
    const out = head + "window.CLASSICS_TTS_READINGS = {\n" + body + "\n};\n\n" +
      "window.CLASSICS_TTS_READINGS_PENDING = {\n" + pendBody + "\n};\n";
    fs.writeFileSync(path.join(ROOT, "data/tts-readings.js"), out, "utf8");
    wrote = "data/tts-readings.js（新增 " + add.length + " 条）";
  }
}

// ---- --report：生成《同音字待校清单》 ----
const esc = (s) => String(s == null ? "" : s).replace(/\|/g, "\\|");
if (reportAt) {
  const pend = rows.filter((r) => r.pending);
  const ok = rows.filter((r) => r.mapped);
  const brk = rows.filter((r) => r.bracketOnly);
  const split = rows.filter((r) => r.annList.length > 1);
  const L = [];
  L.push("# 同音字待校清单", "");
  L.push("> 由 `node build/tts-readings.mjs --report` 生成，勿手改；改 `site/data/tts-readings.js` 后重新生成。", "");
  L.push("## 现状", "");
  L.push("- 语料里的生僻字（引擎读不出的扩展区、兼容区等汉字）共 " + rows.length + " 个、" + occ(rows) + " 处，集中在 " + new Set(rows.flatMap((r) => [...r.vers.keys()])).size + " 个版本。");
  L.push("- 朗读顺序：先按出土释文的括注读通行字（`X（Y）`、`X〈Y〉` → `Y`），剩下的生僻字再查 `site/data/tts-readings.js`。");
  L.push("- 已校 " + ok.length + " 条（" + occ(ok) + " 处）参与朗读；待校 " + pend.length + " 条（" + occ(pend) + " 处）写在 `CLASSICS_TTS_READINGS_PENDING` 里，确认前不朗读。");
  if (pend.length) {
    const top = pend.slice(0, 3);
    L.push("- 处数最多的待校字：" + top.map((r) => r.ch + " " + r.count + " 处").join("、") + "，先确认这 " + top.length + " 条可覆盖 " + occ(top) + " 处。");
  }
  L.push("- 定稿方式：确认某条后，把它从 `CLASSICS_TTS_READINGS_PENDING` 移到 `CLASSICS_TTS_READINGS`，再重新生成本清单。", "");

  L.push("## 待校条目（" + pend.length + " 条，" + occ(pend) + " 处）", "");
  L.push("| 字 | 拟定同音字 | 读音 | 处数 | 出处 |", "|---|---|---|---|---|");
  pend.forEach((r) => L.push("| " + r.ch + " | " + esc(r.entry && r.entry[0] ? r.entry[0] : "待考") + " | " + esc(r.entry && r.entry[1] ? r.entry[1] : "—") + " | " + r.count + " | " + esc(versText(r)) + " |"));
  L.push("", "### 逐条依据与文例", "");
  pend.forEach((r) => {
    L.push("**" + r.ch + "**（" + r.count + " 处，" + versText(r) + "）→ " + (r.entry && r.entry[0] ? r.entry[0] + " " + (r.entry[1] || "") : "待考"));
    L.push("- 依据：" + ((r.entry && r.entry[2]) || "—"));
    r.ctx.forEach((c) => L.push("- 文例：" + c));
    L.push("");
  });

  if (split.length) {
    L.push("## 括注分歧（朗读时各随其本）", "");
    L.push("下列字的释文括注在不同版本给出不同通行字。朗读以括注为准，字典条目只在没有括注时兜底。", "");
    L.push("| 字 | 处数 | 各版本括注 | 字典兜底 |", "|---|---|---|---|");
    split.forEach((r) => L.push("| " + r.ch + " | " + r.count + " | " + esc(r.annList.map(([y, a]) => y + "×" + a.count).join("、")) + " | " + esc(r.entry ? r.entry[0] : "—") + " |"));
    L.push("");
  }

  if (brk.length) {
    L.push("## 只以括注形式出现（无需字典条目）", "");
    L.push(brk.map((r) => r.ch + "（" + r.count + " 处，括注作 " + r.annList.map(([y]) => y).join("／") + "）").join("、"), "");
  }

  L.push("## 已校条目（" + ok.length + " 条，" + occ(ok) + " 处）", "");
  L.push("| 字 | 同音字 | 读音 | 处数 | 依据 |", "|---|---|---|---|---|");
  ok.forEach((r) => L.push("| " + r.ch + " | " + esc(r.entry[0]) + " | " + esc(r.entry[1] || "—") + " | " + r.count + " | " + esc(r.entry[2] || "") + " |"));
  const file = path.resolve(process.cwd(), reportAt);
  fs.writeFileSync(file, L.join("\n") + "\n", "utf8");
  wrote = wrote || ("清单：" + file);
}

console.log(JSON.stringify({
  blocks,
  rareDistinct: rows.length,
  rareTotal: occ(rows),
  mapped: { n: rows.filter((r) => r.mapped).length, occ: occ(rows.filter((r) => r.mapped)) },
  pending: { n: rows.filter((r) => r.pending).length, occ: occ(rows.filter((r) => r.pending)) },
  bracketOnly: rows.filter((r) => r.bracketOnly).map((r) => r.ch),
  missing: suggest,
  wrote
}, null, 1));
