// 构建：老子 text/*.md → site/data/laozi/*.js + site/data/index.js
// 用法：node site/build/build.mjs [--quiet]
import fs from "node:fs";
import path from "node:path";
import { BOOK, GROUPS, ERAS, VERSIONS } from "./laozi.config.mjs";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "..", "..");
const SRC = path.join(ROOT, BOOK.sourceDir);
const OUT = path.resolve(HERE, "..", "data");
const QUIET = process.argv.includes("--quiet");

// ---------- 工具 ----------
const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007]/;
function cnNum(s) {
  const d = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let sec = 0, num = 0;
  for (const ch of s) {
    if (ch === "百") { sec += (num || 1) * 100; num = 0; }
    else if (ch === "十") { sec += (num || 1) * 10; num = 0; }
    else if (d[ch] !== undefined) num = d[ch];
  }
  return sec + num;
}
function norm(s) {
  let out = "";
  for (const ch of s) if (CJK.test(ch)) out += ch;
  return out;
}
function normIdx(s) {
  let q = "";
  const idx = [];
  for (let i = 0; i < s.length; i++) if (CJK.test(s[i])) { q += s[i]; idx.push(i); }
  return { q, idx };
}
// 釋文 → 通行字：X（Y）→ Y
function tongxing(s) {
  return s.replace(/[^\s（）〔〕]（([^（）]{1,4})）/g, "$1");
}
function parseFM(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    fm[k] = v;
  }
  return { fm, body: text.slice(m[0].length) };
}
function loadLines(file) {
  const raw = fs.readFileSync(path.join(SRC, file), "utf8").replace(/\r\n/g, "\n");
  const { fm, body } = parseFM(raw);
  let lines = body.split("\n").map((l) => l.replace(/[\u200B\uFEFF]/g, "").replace(/\s+$/, ""));
  // 去掉首个一级标题（与 front matter 的 title 重复）
  const i = lines.findIndex((l) => /^#\s+/.test(l));
  const h1 = i >= 0 ? lines[i].replace(/^#\s+/, "").trim() : "";
  if (i >= 0) lines.splice(i, 1);
  // 開頭與標題重複的孤行（如「老子想爾注」）去掉
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length && (lines[0].trim() === h1 || lines[0].trim() === fm.title)) lines.shift();
  return { fm, lines };
}
function cleanText(s) {
  return s.replace(/(?<!\w)#\d+/g, "").replace(/^[\s　]+|[\s　]+$/g, "");
}
function lcsLen(a, b) {
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  let prev = new Uint16Array(m + 1), cur = new Uint16Array(m + 1);
  for (let i = 1; i <= n; i++) {
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      cur[j] = ai === b.charCodeAt(j - 1) ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    const t = prev; prev = cur; cur = t; cur.fill(0);
  }
  return prev[m];
}
// 行 → 段落。引文（> 开头）单独成段。
function toParas(lines) {
  const out = [];
  let buf = [], quote = false;
  const flush = () => {
    if (!buf.length) return;
    const s = cleanText(buf.join(""));
    if (s && !isJunkPara(s)) out.push({ s, quote });
    buf = [];
  };
  for (const l of lines) {
    if (!l.trim()) { flush(); continue; }
    const isQ = /^>\s?/.test(l.trim());
    if (buf.length && isQ !== quote) flush();
    quote = isQ;
    buf.push(isQ ? l.trim().replace(/^>\s?/, "") : l.trim());
  }
  flush();
  return out;
}
// 維基文庫頁面的版權聲明、圖片等非正文內容
function isJunkPara(s) {
  return /^!\[/.test(s) || /^此作品在全世界都屬於/.test(s) || /^Public domain/i.test(s) || /^此作品在全世界都属于/.test(s);
}
function stripNote(s) {
  // 去掉注文外层的〈 〉
  let t = s.trim();
  if (t.startsWith("〈") && t.endsWith("〉")) t = t.slice(1, -1);
  return cleanText(t);
}

// ---------- 声明文本剥离 ----------
// 维基文库页尾的版权/授权声明、公有领域模板不属于经典正文。按版本配置的 notice.start
// 定位首块，把该块及其后的块整体移入 rec.extra：版本详情「附录」可见、检索可见，
// 但不进入正文，也不参与朗读、逐字比对与自动对齐。
const SEP_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
function extractNotice(rec, v) {
  const rule = v.notice;
  if (!rule) return 0;
  const startRe = new RegExp(rule.start);
  const moved = [];
  for (const n of rec.order.slice()) {
    const blocks = rec.chapters[n] || [];
    const i = blocks.findIndex((b) => startRe.test(b.s));
    if (i < 0) continue;
    let from = i;
    while (from > 0 && SEP_RE.test(blocks[from - 1].s)) from--; // 紧邻的分隔线一并丢弃
    for (const b of blocks.slice(from)) {
      if (SEP_RE.test(b.s)) continue; // 分隔线只是排版残留，不进附录
      moved.push({ k: "note", s: b.s });
    }
    const rest = blocks.slice(0, from);
    if (rest.length) rec.chapters[n] = rest;
    else {
      delete rec.chapters[n];
      rec.order = rec.order.filter((x) => x !== n);
      delete rec.parts[n];
    }
  }
  if (!moved.length) return 0;
  const title = rule.title || "声明";
  rec.extra.push({ title, paras: moved });
  rec.notes.push("章末声明文本 " + moved.length + " 段已移入附录「" + title + "」，不计入正文");
  return moved.length;
}
// 构建守卫：正文里不得残留声明文本。新增来源若带入声明，须在 laozi.config.mjs 补 notice 规则，
// 否则构建在写盘前中止（已生成的 data/ 保持不变）。加 --allow-notice 可降级为警告。
const NOTICE_SIG = [/^!\[/, /\]\(\s*(?:https?:)?\/\//, /本作品原文沒有句讀/, /此作品在全世界都/, /^Public domain/i, SEP_RE];
function findNoticeLeaks() {
  const leaks = [];
  for (const v of VERSIONS) {
    const rec = store[v.key];
    if (!rec) continue;
    for (const n of rec.order) {
      (rec.chapters[n] || []).forEach((b, i) => {
        if (NOTICE_SIG.some((re) => re.test(b.s))) {
          leaks.push(v.key + " 第" + n + "章 [" + i + "] " + JSON.stringify(b.s.slice(0, 40)));
        }
      });
    }
  }
  return leaks;
}

// ---------- 通用：按标题/标记行切章 ----------
function segmentByHeading(v, lines, P) {
  const re = new RegExp(P.re);
  const stopRe = P.stop ? new RegExp(P.stop) : null;
  const extraRe = P.extra ? new RegExp(P.extra) : null;
  const prefRe = P.preface ? new RegExp(P.preface) : null;
  const nextRe = P.nextRe ? new RegExp(P.nextRe) : null;
  const segs = [], preface = [], extras = [];
  let cur = null, part = "", region = "pre";
  let prefSec = null, ex = null, seq = 0, pendingNext = false;
  for (const l of lines) {
    if (!l.trim()) {
      if (region === "chapters" && cur) cur.lines.push("");
      else if (region === "pre" && prefSec) prefSec.lines.push("");
      else if (region === "extra" && ex) ex.lines.push("");
      continue;
    }
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    const m = (region === "pre" || region === "chapters") ? re.exec(l) : null;
    if (m) {
      {
        let n = null, title = "", tag = "";
        if (P.num === "cn") n = cnNum(m[P.numIdx || 1]);
        else if (P.num === "digit") n = +m[1];
        else if (P.num === "seq") n = ++seq;
        else if (P.num === "nextLine") pendingNext = true;
        if (P.title) title = m[P.title];
        if (P.tag) tag = m[P.tag] + (P.sub ? m[P.sub] : "");
        cur = { n, title, tag, part, lines: [], right: /^\s*右/.test(l) };
        segs.push(cur);
        region = "chapters";
        continue;
      }
    }
    if (hm) {
      const text = hm[2].trim();
      if (region === "chapters" && stopRe && stopRe.test(l)) {
        region = "extra";
        cur = null;
        if (extraRe && extraRe.test(l)) { ex = { title: text, lines: [] }; extras.push(ex); } else ex = null;
        continue;
      }
      if (region === "extra" || region === "skip") {
        if (extraRe && extraRe.test(l)) { ex = { title: text, lines: [] }; extras.push(ex); region = "extra"; }
        else { ex = null; region = "skip"; }
        continue;
      }
      if (region === "pre" && prefRe && prefRe.test(l)) {
        prefSec = { title: text, lines: [] };
        preface.push(prefSec);
        continue;
      }
      part = text;
      continue;
    }
    if (pendingNext && nextRe) {
      const m = nextRe.exec(l.trim());
      if (m) { cur.n = +m[1]; pendingNext = false; continue; }
    }
    if (region === "pre") {
      if (!prefSec) { prefSec = { title: "", lines: [] }; preface.push(prefSec); }
      prefSec.lines.push(l);
    } else if (region === "chapters") cur.lines.push(l);
    else if (region === "extra" && ex) ex.lines.push(l);
  }
  return { segs, preface, extras };
}

// ---------- 經/注自動區分（與參校本經文做單調對齊） ----------
// 經/注自動區分：與參校本經文做段落級單調對齊（DP），再把整段落在經文中的注段改判為經
function alignJingZhu(tParas, rParas) {
  const m = tParas.length, k = rParas.length;
  const tn = tParas.map((p) => norm(p.s));
  const rl = rParas.map((r) => r.length);
  const INF = 1e9;
  const f = Array.from({ length: m + 1 }, () => new Float64Array(k + 1).fill(INF));
  const bt = Array.from({ length: m + 1 }, () => new Int8Array(k + 1));
  const pair = Array.from({ length: m + 1 }, () => new Int32Array(k + 1).fill(-1));
  f[0][0] = 0;
  for (let i = 0; i <= m; i++) {
    for (let j = 0; j <= k; j++) {
      const c = f[i][j];
      if (c >= INF) continue;
      if (i < m && c < f[i + 1][j]) { f[i + 1][j] = c; bt[i + 1][j] = 1; }
      if (j < k && c + rl[j] * 1.2 < f[i][j + 1]) { f[i][j + 1] = c + rl[j] * 1.2; bt[i][j + 1] = 2; }
      if (i < m && j < k) {
        let S = "";
        for (let s = 1; s <= 4 && j + s <= k; s++) {
          S += rParas[j + s - 1];
          const cost = tn[i].length + S.length - 2 * lcsLen(tn[i], S) - 0.5;
          if (c + cost < f[i + 1][j + s]) { f[i + 1][j + s] = c + cost; bt[i + 1][j + s] = 3; pair[i + 1][j + s] = j; }
        }
      }
    }
  }
  const isJing = new Array(m).fill(false);
  let i = m, j = k;
  while (i > 0 || j > 0) {
    const b = bt[i][j];
    if (b === 1) i--;
    else if (b === 2) j--;
    else if (b === 3) { isJing[i - 1] = true; j = pair[i][j]; i--; }
    else break;
  }
  // 後處理：整段逐字落在本章經文中的段落（底本把一句經拆成數段，或注中全引經文）
  const R = rParas.join("");
  for (let x = 0; x < m; x++) {
    if (!isJing[x] && tn[x].length >= 3 && R.includes(tn[x])) isJing[x] = true;
  }
  return isJing;
}

// ---------- 段落分類 ----------
function classify(cls, paras, ctx) {
  const out = [];
  if (cls === "text") {
    for (const p of paras) out.push({ k: "text", s: p.s });
  } else if (cls === "quote") {
    for (const p of paras) out.push(p.quote ? { k: "zhu", s: stripNote(p.s) } : { k: "jing", s: p.s });
  } else if (cls === "first") {
    paras.forEach((p, i) => out.push({ k: i === 0 ? "jing" : "zhu", s: p.s }));
  } else if (cls === "auto") {
    const isJ = alignJingZhu(paras, ctx.refParas);
    paras.forEach((p, i) => out.push({ k: isJ[i] ? "jing" : "zhu", s: p.s }));
  } else if (cls === "bold") {
    for (const p of paras) {
      const m = /^\*\*(.+)\*\*$/.exec(p.s);
      if (m) out.push({ k: "jing", s: cleanText(m[1]) });
      else out.push({ k: "zhu", s: cleanText(p.s.replace(/^【注】/, "")) });
    }
  } else if (cls === "boldquote") {
    // “**經文**” 其餘為注
    const parts = p_splitBold(paras.map((p) => p.s).join(""));
    for (const [bold, s] of parts) {
      const t = cleanText(s.replace(/^[“”"]+|[“”"]+$/g, ""));
      if (t) out.push({ k: bold ? "jing" : "zhu", s: t });
    }
  } else if (cls === "shuyi") {
    for (const p of paras) {
      if (/^注：/.test(p.s)) out.push({ k: "zhu", s: cleanText(p.s.replace(/^注：/, "")) });
      else if (/^疏：/.test(p.s)) out.push({ k: "shu", s: cleanText(p.s.replace(/^疏：/, "")) });
      else if (/^義[曰云]：/.test(p.s)) out.push({ k: "yi", s: cleanText(p.s.replace(/^義[曰云]：/, "")) });
      else out.push({ k: "jing", s: p.s });
    }
  } else if (cls === "hanfei") {
    for (const p of paras) out.push({ k: "rel", s: p.s });
  }
  return out;
}
function p_splitBold(s) {
  const out = [];
  const re = /\*\*/g;
  let last = 0, m, bold = false;
  while ((m = re.exec(s))) {
    out.push([bold, s.slice(last, m.index)]);
    last = m.index + 2;
    bold = !bold;
  }
  out.push([bold, s.slice(last)]);
  return out;
}

// ---------- n-gram 索引（自動對齊用） ----------
function buildIndex(refs, wangbi) {
  const g3 = new Map();
  const text = {};
  for (let n = 1; n <= BOOK.units; n++) {
    const t = refs[n] || "";
    text[n] = t;
    const seen = new Set();
    for (let i = 0; i + 3 <= t.length; i++) {
      const g = t.slice(i, i + 3);
      if (seen.has(g)) continue;
      seen.add(g);
      if (!g3.has(g)) g3.set(g, []);
      g3.get(g).push(n);
    }
  }
  return { g3, text, wangbi };
}
function bestChapter(s, index) {
  const q = norm(s);
  const hits = new Map();
  for (let i = 0; i + 3 <= q.length; i++) {
    const cs = index.g3.get(q.slice(i, i + 3));
    if (cs) for (const c of cs) hits.set(c, (hits.get(c) || 0) + 1);
  }
  let best = 0, bh = 0;
  for (const [c, h] of hits) if (h > bh || (h === bh && c < best)) { best = c; bh = h; }
  return { n: best, hits: bh };
}

const DEBUG = process.argv.includes("--debug") ? process.argv[process.argv.indexOf("--debug") + 1] : null;
const store = {}; // key → 版本數據
const opens = {}; // 章次 → 各參校本該章開頭 6 字（碑文等流式文本的章界微調用）
const log = [];
function newRec(v, fm) {
  return {
    key: v.key, id: v.id, name: v.name, short: v.short, group: v.group, kind: v.kind,
    canBase: !!v.canBase, ancient: !!v.ancient, year: v.year, dateText: v.dateText,
    desc: v.desc || "", caveat: v.caveat || "", fm,
    align: "marker", chapters: {}, order: [], parts: {}, extra: [], titles: {}, notes: []
  };
}
function addChapter(rec, n, blocks, part) {
  if (!blocks.length) return;
  if (!rec.chapters[n]) { rec.chapters[n] = []; rec.order.push(n); }
  for (const b of blocks) rec.chapters[n].push(b);
  if (part) rec.parts[n] = part;
}
function extrasFrom(rec, sections) {
  for (const sec of sections) {
    const paras = toParas(sec.lines).map((p) => (p.quote ? { k: "zhu", s: stripNote(p.s) } : { k: "text", s: p.s }));
    if (paras.length) rec.extra.push({ title: sec.title || "序", paras });
  }
}
function jingParasOf(key, n) {
  const rec = store[key];
  if (!rec || !rec.chapters[n]) return [];
  return rec.chapters[n].filter((b) => b.k === "jing").map((b) => norm(b.s));
}

// ---------- 解析各版本 ----------
function parseMarker(v, fm, lines) {
  const P = v.parser;
  const rec = newRec(v, fm);
  const { segs, preface, extras } = segmentByHeading(v, lines, P);
  extrasFrom(rec, preface);
  extrasFrom(rec, extras);
  if (P.num === "seq") rec.align = "seq";
  // 底本中「右第N章」行與前一章標題錯位（傅奕本 44/45、78/79），據經文對調
  if (P.swapRight) {
    segs.forEach((seg, i) => {
      const prev = segs[i - 1];
      if (!seg.right || !prev || prev.n == null || seg.n == null || prev.n !== seg.n + 1) return;
      prev.n = seg.n;
      seg.n = prev.n + 1;
      rec.notes.push("底本「右第" + prev.n + "章」行與前一章標題錯位，第" + prev.n + "、" + seg.n + "章已據經文對調");
    });
  }
  for (const seg of segs) {
    if (seg.n == null) { rec.notes.push("章次未识别：" + seg.title); continue; }
    const paras = toParas(seg.lines);
    let blocks;
    if (P.cls === "auto") {
      const refParas = jingParasOf(P.ref, seg.n);
      blocks = classify("auto", paras, { refParas });
      const a = norm(blocks.filter((x) => x.k === "jing").map((x) => x.s).join("")).length;
      const b = norm(refParas.join("")).length;
      if (Math.abs(a - b) > Math.max(4, b * 0.12)) rec.notes.push("第" + seg.n + "章經文長度與參校不同：" + a + "/" + b);
    }
    else blocks = classify(P.cls, paras, {});
    if (P.tag && seg.tag) for (const b of blocks) if (!b.tag) b.tag = seg.tag;
    if (seg.title) rec.titles[seg.n] = seg.title;
    addChapter(rec, seg.n, blocks, seg.part);
  }
  return rec;
}

// 缺章標題：在上一章段落中找下一章經文的開頭，補出章次
function fillMissing(rec, index) {
  const have = new Set(rec.order);
  for (let n = 1; n <= BOOK.units; n++) {
    if (have.has(n)) continue;
    const prev = rec.order.filter((x) => x < n).pop();
    const next = rec.order.find((x) => x > n);
    if (prev == null || next == null) continue;
    const blocks = rec.chapters[prev];
    const W = index.wangbi[n] || index.text[n];
    const WP = index.wangbi[prev] || index.text[prev];
    const hit = (b, T, L) => { const q = norm(b.s); return q.length >= L && T.includes(q.slice(0, L)); };
    const jingIdx = blocks.map((b, i) => (b.k === "jing" ? i : -1)).filter((i) => i >= 0);
    let cut = -1;
    for (let a = 0; a < jingIdx.length && cut < 0; a++) {
      const i = jingIdx[a];
      if (!hit(blocks[i], W, 4) || hit(blocks[i], WP, 4)) continue;
      let ok = true;
      for (let b2 = a + 1; b2 < jingIdx.length; b2++) if (hit(blocks[jingIdx[b2]], WP, 4)) { ok = false; break; }
      if (ok) cut = i;
    }
    if (DEBUG === rec.key) console.log("  fill " + n + " prev=" + prev + " cut=" + cut + " tail=" + blocks.slice(-6).map((b) => norm(b.s).slice(0, 8)).join("|"));
    if (cut < 0) { rec.notes.push("缺第" + n + "章，未能補出"); continue; }
    const moved = blocks.splice(cut);
    addChapter(rec, n, moved, rec.parts[prev]);
    rec.notes.push("第" + n + "章標題缺，據經文補出（自第" + prev + "章末段切分）");
  }
  rec.order.sort((a, b) => a - b);
}

function parseRef(v, fm, lines) {
  const rec = newRec(v, fm);
  rec.align = "none";
  const secs = [];
  let cur = { title: "", lines: [] };
  for (const l of lines) {
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hm) { if (cur.lines.length) secs.push(cur); cur = { title: hm[2].trim(), lines: [] }; continue; }
    cur.lines.push(l);
  }
  if (cur.lines.length) secs.push(cur);
  extrasFrom(rec, secs);
  return rec;
}

function parseBoldStart(v, fm, lines) {
  const rec = newRec(v, fm);
  rec.align = "seq";
  const preface = [], extras = [];
  let part = "", region = "pre", prefSec = null, cur = null, seq = 0;
  for (const l of lines) {
    if (!l.trim()) { if (region === "pre" && prefSec) prefSec.lines.push(""); else if (cur) cur.lines.push(""); continue; }
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hm) {
      const text = hm[2].trim();
      if (region === "pre" && /^##\s/.test(l)) { prefSec = { title: text, lines: [] }; preface.push(prefSec); continue; }
      part = text;
      continue;
    }
    const isBold = /^\*\*(.+)\*\*$/.test(l.trim());
    if (isBold && /^老子道德經解/.test(l.trim().replace(/\*\*/g, ""))) { part = l.trim().replace(/\*\*/g, ""); continue; }
    if (isBold) {
      cur = { n: ++seq, lines: [] };
      rec._segs = rec._segs || [];
      rec._segs.push({ n: cur.n, part, lines: cur.lines });
      cur.lines.push(l);
      region = "chapters";
      continue;
    }
    if (region === "pre") { if (!prefSec) { prefSec = { title: "", lines: [] }; preface.push(prefSec); } prefSec.lines.push(l); }
    else cur.lines.push(l);
  }
  extrasFrom(rec, preface);
  extrasFrom(rec, extras);
  for (const seg of rec._segs || []) {
    const blocks = classify("bold", toParas(seg.lines), {});
    addChapter(rec, seg.n, blocks, seg.part);
  }
  delete rec._segs;
  return rec;
}

function parseParas(v, fm, lines, index) {
  const rec = newRec(v, fm);
  rec.align = "auto";
  const preface = [];
  let part = "", prefSec = null, curN = 0, low = 0, total = 0;
  const paras = [];
  let buf = [];
  const flush = () => { if (buf.length) { const s = cleanText(buf.join("")); if (s) paras.push(s); buf = []; } };
  for (const l of lines) {
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hm) { flush(); part = hm[2].trim(); continue; }
    if (!l.trim()) { flush(); continue; }
    buf.push(l.trim());
  }
  flush();
  const det = [];
  for (const s of paras) {
    let blocks, probe;
    if (v.parser.cls === "boldquote") {
      blocks = classify("boldquote", [{ s }], {});
      probe = blocks.filter((b) => b.k === "jing").map((b) => b.s).join("");
      if (!probe) probe = s;
    } else {
      blocks = classify("hanfei", [{ s }], {});
      const qs = [...s.matchAll(/「([^」]+)」/g)].map((m) => m[1]).join("");
      probe = qs || s.slice(0, 300);
    }
    const b = bestChapter(probe, index);
    total++;
    let n;
    const ok = b.hits >= (v.parser.monotonic ? 3 : 2) && (!v.parser.monotonic || b.n > curN || curN === 0);
    if (ok) n = b.n; else { n = curN || null; low++; }
    det.push(n + ":" + b.hits);
    if (DEBUG === v.key) console.log("  [" + n + " hits=" + b.hits + (ok ? "" : " (fallback)") + "] " + probe.slice(0, 50));
    if (n == null) { if (!prefSec) { prefSec = { title: "序", lines: [] }; preface.push(prefSec); } prefSec.lines.push(s, ""); continue; }
    curN = n;
    addChapter(rec, n, blocks, part);
  }
  extrasFrom(rec, preface);
  rec._det = det;
  return rec;
}

function parseZhigui(v, fm, lines, index) {
  const rec = newRec(v, fm);
  rec.align = "auto";
  const P = v.parser;
  const re = new RegExp(P.re);
  const is15 = P.cls === "zhigui15";
  let part = "", mode = "main", cur = null;
  const preface = [];
  let prefSec = null;
  const segs = [];
  for (const l of lines) {
    if (!l.trim()) { if (cur) cur.lines.push(""); continue; }
    const t = l.trim();
    if (/^#\d+/.test(t)) continue; // 校注
    const m = re.exec(t);
    if (m) { if (cur) segs.push(cur); cur = { title: m[1], part, mode, lines: [] }; continue; }
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hm) { if (cur) { segs.push(cur); cur = null; } part = hm[2].trim(); continue; }
    if (/^道德真經指歸輯佚/.test(t)) { if (cur) { segs.push(cur); cur = null; } mode = "jiyi"; part = "輯佚"; continue; }
    if (/卷之[一二三四五六七八九十]+竟$/.test(t)) continue;
    if (!cur) { if (!prefSec) { prefSec = { title: "序", lines: [] }; preface.push(prefSec); } prefSec.lines.push(l); continue; }
    cur.lines.push(l);
  }
  if (cur) segs.push(cur);
  extrasFrom(rec, preface);
  for (const seg of segs) {
    const paras = toParas(seg.lines);
    if (!paras.length) continue;
    if (seg.mode === "jiyi") {
      const jre = /（[主王]弼本《老子》\s*第([一二三四五六七八九十百＋+]+)章）/;
      const m = jre.exec(paras[0].s);
      if (!m) { rec.notes.push("輯佚段未识别章次：" + seg.title); continue; }
      const n = cnNum(m[1].replace(/[＋+]/g, "十"));
      const blocks = [{ k: "jing", s: cleanText(paras[0].s.replace(jre, "")), tag: "補遺" }];
      for (const p of paras.slice(1)) blocks.push({ k: "zhu", s: p.s, tag: "輯佚" });
      addChapter(rec, n, blocks, seg.part);
      continue;
    }
    let first = paras[0].s;
    let tail = "";
    const cut = first.indexOf("（經）");
    if (cut >= 0) { tail = first.slice(cut + 3); first = first.slice(0, cut); }
    const b = bestChapter(first.replace(/[「」]/g, "").slice(0, 400), index);
    if (DEBUG === v.key) console.log("  [" + seg.title + " → " + b.n + " hits=" + b.hits + "] " + first.slice(0, 40));
    if (b.hits < 2) { rec.notes.push("章次未识别：" + seg.title); continue; }
    const blocks = [{ k: "jing", s: cleanText(first.replace(/[「」]/g, "")) }];
    for (const p of paras.slice(1)) blocks.push({ k: "zhu", s: cleanText(p.s.replace(/^【?指歸】?[：:]?/, "")) });
    addChapter(rec, b.n, blocks, seg.part);
    if (tail) {
      const b2 = bestChapter(tail, index);
      if (b2.hits >= 2) addChapter(rec, b2.n, [{ k: "jing", s: cleanText(tail), tag: "指歸引經" }], seg.part);
    }
  }
  return rec;
}

function parseStream(v, fm, lines, index) {
  const rec = newRec(v, fm);
  rec.align = "auto";
  const P = v.parser;
  const skip = new RegExp(P.skip), strip = new RegExp(P.strip);
  const extras = [];
  let ex = null, inExtra = false;
  let text = "";
  const pages = [];
  let page = "";
  for (const l of lines) {
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hm) { inExtra = true; ex = { title: hm[2].trim(), lines: [] }; extras.push(ex); continue; }
    if (inExtra) { if (ex) ex.lines.push(l); continue; }
    if (/^>\s?/.test(l.trim())) continue;
    const pm = /^<!--\s*原PDF第\s*(\d+)\s*頁\s*-->/.exec(l.trim());
    if (pm) { page = pm[1]; continue; }
    let t = l.trim();
    if (!t || skip.test(t)) continue;
    t = t.replace(strip, "");
    for (const ch of t) { text += ch; pages.push(page); }
  }
  extrasFrom(rec, extras);
  // 逐字位置的章節打分 + 單調 DP
  const N = BOOK.units, L = text.length, W = 10;
  const cost = new Float32Array(L * (N + 1));
  const best = new Float32Array(L);
  for (let p = 0; p < L; p++) {
    const w = norm(text.slice(p, p + W));
    const hits = new Float32Array(N + 1);
    let tot = 0;
    for (let i = 0; i + 3 <= w.length; i++) {
      const cs = index.g3.get(w.slice(i, i + 3));
      tot++;
      if (cs) for (const c of cs) hits[c]++;
    }
    tot = Math.max(tot, 1);
    let bm = 0;
    for (let c = 1; c <= N; c++) {
      const s = hits[c] / tot;
      if (s > bm) bm = s;
      cost[p * (N + 1) + c] = -Math.log(Math.max(s, 0.002));
    }
    best[p] = bm;
  }
  const dp = new Float32Array((L + 1) * (N + 1)).fill(Infinity);
  const bp = new Int16Array((L + 1) * (N + 1));
  dp[1] = 0; // dp[t][c]：前 t 個位置已分配、當前屬第 c 章
  for (let t = 0; t < L; t++) {
    for (let c = 1; c <= N; c++) {
      let bv = dp[t * (N + 1) + c], arg = c;
      if (c > 1) { const v = dp[t * (N + 1) + c - 1] + 0.5; if (v < bv) { bv = v; arg = c - 1; } }
      if (c > 2) { const v = dp[t * (N + 1) + c - 2] + 2.0; if (v < bv) { bv = v; arg = c - 2; } }
      if (c > 3) { const v = dp[t * (N + 1) + c - 3] + 3.5; if (v < bv) { bv = v; arg = c - 3; } }
      if (bv === Infinity) continue;
      dp[(t + 1) * (N + 1) + c] = bv + cost[t * (N + 1) + c];
      bp[(t + 1) * (N + 1) + c] = arg;
    }
  }
  let c = 1, bv = Infinity;
  for (let k = 1; k <= N; k++) { const v = dp[L * (N + 1) + k]; if (v < bv) { bv = v; c = k; } }
  const assign = new Int16Array(L);
  for (let t = L; t >= 1; t--) { assign[t - 1] = c; c = bp[t * (N + 1) + c]; }
  // 章界微調：各參校本該章開頭 6 字在 [b-12, b+12] 內局部搜索（首字相同且最長公共子序列 ≥4 才移動）
  const bounds = [];
  for (let p = 1; p < L; p++) if (assign[p] !== assign[p - 1]) bounds.push({ n: assign[p], p });
  let fixed = 0;
  for (let i = 0; i < bounds.length; i++) {
    const bd = bounds[i];
    const cand = opens[bd.n];
    if (!cand || !cand.length) continue;
    const lo = Math.max(i ? bounds[i - 1].p + 2 : 0, bd.p - 12);
    const hi = Math.min(i + 1 < bounds.length ? bounds[i + 1].p - 2 : L - 1, bd.p + 12);
    // 位置 q 的得分：最長公共子序列（須 ≥4）+ 0.4 × 逐位相同；原位已吻合時須高出 0.5 才移動
    const score = (q) => {
      const w = norm(text.slice(q, q + 14));
      if (w.length < 4) return -1;
      let sc = -1;
      for (const o of cand) {
        if (w[0] !== o[0]) continue;
        const m = lcsLen(o, w.slice(0, 10));
        if (m < 4) continue;
        let p = 0;
        for (let k = 0; k < o.length && k < w.length; k++) if (w[k] === o[k]) p++;
        sc = Math.max(sc, m + 0.4 * p);
      }
      return sc;
    };
    const curSc = score(bd.p);
    let bp2 = -1, bs = curSc + 0.5;
    for (let q = lo; q <= hi; q++) {
      const sc = score(q) - Math.abs(q - bd.p) * 0.01;
      if (sc > bs) { bs = sc; bp2 = q; }
    }
    if (bp2 >= 0 && bp2 !== bd.p) {
      for (let q = bp2; q < bd.p; q++) assign[q] = bd.n;
      for (let q = bd.p; q < bp2; q++) assign[q] = bd.n - 1;
      if (DEBUG === v.key) console.log("  fix ch" + bd.n + " @" + bp2 + " (was @" + bd.p + ")");
      bd.p = bp2;
      fixed++;
    }
  }
  const buf = {};
  for (let p = 0; p < L; p++) {
    if (DEBUG === v.key && !buf[assign[p]]) console.log("  ch" + assign[p] + " @p" + p + ": " + text.slice(p, p + 14) + "  opens=" + (opens[assign[p]] || []).join("|"));
    const a = assign[p];
    buf[a] = buf[a] || { s: "", p0: pages[p], p1: pages[p] };
    buf[a].s += text[p];
    buf[a].p1 = pages[p];
  }
  rec._det = [];
  for (let n = 1; n <= N; n++) {
    const b = buf[n];
    if (!b || !b.s.trim()) continue;
    const s = b.s.replace(/\s+/g, " ").trim();
    const pg = b.p0 === b.p1 ? "原PDF第" + b.p0 + "頁" : "原PDF第" + b.p0 + "–" + b.p1 + "頁";
    addChapter(rec, n, [{ k: "text", s, tag: pg }], n <= 37 ? "碑陽·道經" : "碑陰·德經");
    rec._det.push(n + ":" + s.length);
  }
  rec.notes.push("自動對齊：章界微調 " + fixed + " 處");
  return rec;
}

function parsePrefix(v, fm, lines, index) {
  const rec = newRec(v, fm);
  rec.align = "auto";
  const preface = [];
  let prefSec = null, part = "";
  const paras = [];
  let buf = [];
  const flush = () => { if (buf.length) { const s = cleanText(buf.join("")); if (s) paras.push(s); buf = []; } };
  const skipRe = v.parser.skip ? new RegExp(v.parser.skip) : null;
  for (const l of lines) {
    const hm = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hm) { flush(); part = hm[2].trim(); continue; }
    if (/^>\s?/.test(l.trim())) { flush(); if (!prefSec) { prefSec = { title: "提要", lines: [] }; preface.push(prefSec); } prefSec.lines.push(l); continue; }
    if (!l.trim()) { flush(); continue; }
    if (skipRe && skipRe.test(l.trim())) { flush(); continue; }
    buf.push(l.trim());
  }
  flush();
  const U = BOOK.units, P = paras.length;
  const qs = paras.map((s) => norm(s));
  // 候選：整段落在某章經文中的章次（3-gram 命中率 ≥0.6；4 字以內須逐字吻合）
  const cands = qs.map((q) => {
    const out = [];
    if (q.length < 3 || q.length > 90) return out;
    const hits = new Map();
    for (let k = 0; k + 3 <= q.length; k++) {
      const cs = index.g3.get(q.slice(k, k + 3));
      if (cs) for (const c of cs) hits.set(c, (hits.get(c) || 0) + 1);
    }
    const tot = Math.max(1, q.length - 2);
    for (const [c, h] of hits) {
      if (h / tot < 0.6) continue;
      if (q.length <= 4 && !((index.wangbi[c] || "").includes(q) || (index.text[c] || "").includes(q))) continue;
      out.push(c);
    }
    return out.sort((a, b) => a - b);
  });
  // 全局 DP：章次單調不減，命中經文給獎勵，跳章給懲罰；誤跳會因後續經文無法命中而被否決
  const INF = 1e9, W = U + 1;
  const f = new Float64Array((P + 1) * W).fill(INF);
  const bt = new Int8Array((P + 1) * W), bp = new Int16Array((P + 1) * W);
  f[0] = 0;
  for (let p = 0; p < P; p++) {
    const len = qs[p].length, o = (p + 1) * W;
    for (let c = 0; c <= U; c++) {
      const cur = f[p * W + c];
      if (cur >= INF) continue;
      if (cur + len < f[o + c]) { f[o + c] = cur + len; bt[o + c] = 0; bp[o + c] = c; }
      for (const c2 of cands[p]) {
        if (c2 < c || c2 > c + 12) continue;
        const v = cur - Math.min(len, 20) + 1.5 * (c2 - c);
        if (v < f[o + c2]) { f[o + c2] = v; bt[o + c2] = 1; bp[o + c2] = c; }
      }
    }
  }
  let endC = 0, best = INF;
  for (let c = 0; c <= U; c++) { const v = f[P * W + c]; if (v < best) { best = v; endC = c; } }
  const lab = new Array(P);
  for (let p = P, c = endC; p > 0; p--) { lab[p - 1] = { jing: bt[p * W + c] === 1, c }; c = bp[p * W + c]; }
  let jing = 0, zhu = 0;
  const det = [];
  const DELIM = /[，。；：、！？]/;
  const push = (n, k, s) => {
    let t = cleanText(s);
    if (k === "jing") t = t.replace(/[，、：；]+$/, "");
    if (!t) return;
    addChapter(rec, n, [{ k, s: t }], part);
    if (k === "jing") jing++; else zhu++;
  };
  // 章次已由 DP 定死：同章續段取句首前綴，或取段中引經（≥5 字、以句讀收尾）
  const scanSame = (s, c, depth) => {
    s = s.replace(/^[\s　]+/, "");
    if (!s) return;
    const { q, idx } = normIdx(s);
    if (depth > 40) { push(c, "zhu", s); return; }
    const R1 = index.wangbi[c] || "", R2 = index.text[c] || "";
    for (let e = s.length; e > 0; e--) {
      if (e < s.length && !DELIM.test(s[e - 1])) continue;
      const sub = norm(s.slice(0, e));
      if (sub.length < 4) break;
      if (R1.includes(sub) || R2.includes(sub)) {
        push(c, "jing", s.slice(0, e));
        det.push(c + ":" + sub.length + "p");
        scanSame(s.slice(e), c, depth + 1);
        return;
      }
    }
    // 段中引經：先王弼本，後諸本合參（避免把「也弱者道之用」這類連帶虛詞的片段當成經）
    for (const R of [R1, R2]) {
      for (let p = 0; p + 5 <= q.length; p++) {
        for (let k = Math.min(q.length - p, 14); k >= 5; k--) {
          const sub = q.slice(p, p + k);
          const end = idx[p + k - 1] + 1;
          const fin = end >= s.length || /[。；！？]/.test(s[end]);
          if (!fin && (k < 6 || !DELIM.test(s[end]))) continue;
          if (!R.includes(sub)) continue;
          const st = idx[p];
          if (st > 0) push(c, "zhu", s.slice(0, st));
          push(c, "jing", s.slice(st, end));
          det.push(c + ":" + k + "e");
          scanSame(s.slice(end), c, depth + 1);
          return;
        }
      }
    }
    push(c, "zhu", s);
  };
  for (let p = 0; p < P; p++) {
    const s = paras[p], L = lab[p];
    if (L.jing) {
      push(L.c, "jing", s);
      det.push(L.c + ":" + qs[p].length);
      if (DEBUG === v.key) console.log("  [經 " + L.c + " cand=" + cands[p].join(",") + "] " + s.slice(0, 40));
    } else if (L.c === 0) {
      if (!prefSec) { prefSec = { title: "序", lines: [] }; preface.push(prefSec); }
      prefSec.lines.push(s, "");
    } else {
      const j0 = jing;
      scanSame(s, L.c, 0);
      if (DEBUG === v.key && jing === j0) console.log("  [注 " + L.c + " cand=" + cands[p].join(",") + "] " + s.slice(0, 60));
    }
  }
  extrasFrom(rec, preface);
  rec._det = det;
  rec.notes.push("自動對齊：識別經文片段 " + jing + " 處，注疏段 " + zhu + " 段");
  return rec;
}

// ---------- 主流程 ----------
function main() {
  const loaded = {};
  for (const v of VERSIONS) loaded[v.key] = loadLines(v.file);
  const byKey = Object.fromEntries(VERSIONS.map((v) => [v.key, v]));

  // 1) 帶明確章號的版本先行解析
  const first = ["wangbi-ws", "heshang-ws", "fuyi-ws", "fuyi-dz", "daozang-baiwen", "bo-huijiao", "beida", "bojia", "boyi"];
  for (const key of first) {
    const v = byKey[key];
    store[key] = parseMarker(v, loaded[key].fm, loaded[key].lines);
    extractNotice(store[key], v);
  }
  // 2) 參考經文索引
  const refKeys = ["wangbi-ws", "heshang-ws", "fuyi-ws", "fuyi-dz", "daozang-baiwen", "bo-huijiao", "beida", "bojia", "boyi"];
  const refs = {};
  for (let n = 1; n <= BOOK.units; n++) {
    let t = "";
    for (const key of refKeys) {
      const rec = store[key];
      const bs = (rec.chapters[n] || []).filter((b) => b.k === "jing" || b.k === "text");
      const s = bs.map((b) => (rec.ancient ? tongxing(b.s) : b.s)).join("");
      t += norm(s);
    }
    refs[n] = t;
  }
  const wangbi = {};
  for (let n = 1; n <= BOOK.units; n++) wangbi[n] = jingParasOf("wangbi-ws", n).join("");
  const index = buildIndex(refs, wangbi);
  // 只取傳世本的章首：碑文、刻本一系，帛書等出土本的分章與字句往往不同
  const openKeys = ["wangbi-ws", "heshang-ws", "fuyi-ws", "fuyi-dz", "daozang-baiwen"];
  for (let n = 1; n <= BOOK.units; n++) {
    const set = [];
    for (const key of openKeys) {
      const rec = store[key];
      const bs = (rec.chapters[n] || []).filter((b) => b.k === "jing" || b.k === "text");
      const o = norm(bs.map((b) => (rec.ancient ? tongxing(b.s) : b.s)).join("")).slice(0, 6);
      if (o.length >= 4 && !set.includes(o)) set.push(o);
    }
    opens[n] = set;
  }
  // 3) 其餘版本
  for (const v of VERSIONS) {
    if (store[v.key]) continue;
    const { fm, lines } = loaded[v.key];
    const t = v.parser.type;
    if (v.parser.cls === "zhigui" || v.parser.cls === "zhigui15") store[v.key] = parseZhigui(v, fm, lines, index);
    else if (t === "heading") store[v.key] = parseMarker(v, fm, lines);
    else if (t === "ref") store[v.key] = parseRef(v, fm, lines);
    else if (t === "boldstart") store[v.key] = parseBoldStart(v, fm, lines);
    else if (t === "paras") store[v.key] = parseParas(v, fm, lines, index);
    else if (t === "stream") store[v.key] = parseStream(v, fm, lines, index);
    else if (t === "prefix") store[v.key] = parsePrefix(v, fm, lines, index);
    else if (v.parser.cls === "zhigui" || v.parser.cls === "zhigui15") store[v.key] = parseZhigui(v, fm, lines, index);
    else throw new Error("未知解析器 " + v.key);
    extractNotice(store[v.key], v);
  }
  fillMissing(store["guangshengyi"], index);

  // 守卫：正文里不得残留声明文本（写盘前检查，不通过则保留现有 data/）
  const leaks = findNoticeLeaks();
  if (leaks.length) {
    const msg = "正文里仍有声明文本，请为对应版本补 notice 规则：\n  " + leaks.join("\n  ");
    if (process.argv.includes("--allow-notice")) console.warn("[警告] " + msg);
    else {
      console.error(msg);
      process.exit(1);
    }
  }

  // 4) 輸出
  const dir = path.join(OUT, BOOK.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const safe = (s) => JSON.stringify(s).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const indexVersions = [];
  for (const v of VERSIONS) {
    const rec = store[v.key];
    let chars = 0;
    const kinds = {};
    for (const n of rec.order) for (const b of rec.chapters[n]) { chars += b.s.length; kinds[b.k] = (kinds[b.k] || 0) + 1; }
    for (const e of rec.extra) for (const b of e.paras) chars += b.s.length;
    let cov = "";
    for (let n = 1; n <= BOOK.units; n++) cov += rec.chapters[n] ? "1" : "0";
    // 與王弼本章次的吻合度：該章經文 3-gram 落在王弼本同章經文中的比例
    const sim = {};
    for (const n of rec.order) {
      const bs = rec.chapters[n].filter((b) => b.k === "jing" || b.k === "text");
      const q = norm(bs.map((b) => (rec.ancient ? tongxing(b.s) : b.s)).join(""));
      const R = wangbi[n] || "";
      if (q.length < 3 || !R) continue;
      let tot = 0, hit = 0;
      for (let i = 0; i + 3 <= q.length; i++) { tot++; if (R.includes(q.slice(i, i + 3))) hit++; }
      sim[n] = Math.round((hit / tot) * 100) / 100;
    }
    rec.sim = sim;
    const det = rec._det;
    delete rec._det;
    const payload = { ...rec, counts: { chapters: rec.order.length, chars, kinds } };
    const js = "window.CLASSICS_TEXT=window.CLASSICS_TEXT||{};window.CLASSICS_TEXT." + BOOK.id + "=window.CLASSICS_TEXT." + BOOK.id + "||{};window.CLASSICS_TEXT." + BOOK.id + "[" + safe(v.key) + "]=" + safe(payload) + ";\n";
    fs.writeFileSync(path.join(dir, v.key + ".js"), js, "utf8");
    indexVersions.push({
      key: v.key, id: v.id, name: v.name, short: v.short, group: v.group, kind: v.kind,
      canBase: !!v.canBase, ancient: !!v.ancient, year: v.year, dateText: v.dateText,
      desc: v.desc || "", caveat: v.caveat || "", align: rec.align, cov,
      chapters: rec.order.length, chars, file: "data/" + BOOK.id + "/" + v.key + ".js"
    });
    const missing = [];
    for (let n = 1; n <= BOOK.units; n++) if (!rec.chapters[n]) missing.push(n);
    log.push(
      v.id + " " + v.key.padEnd(16) + " align=" + rec.align.padEnd(6) + " chapters=" + String(rec.order.length).padStart(2) +
      " chars=" + String(chars).padStart(6) + " kinds=" + JSON.stringify(kinds) +
      (missing.length && missing.length < 40 ? " missing=" + missing.join(",") : "") +
      (v.key === "guodian" ? " order=" + rec.order.join(",") : "") +
      (Object.keys(rec.sim).length ? " sim=" + (Object.values(rec.sim).reduce((x, y) => x + y, 0) / Object.keys(rec.sim).length).toFixed(2) + " low=" + Object.keys(rec.sim).filter((n) => rec.sim[n] < 0.5).join(",") : "") +
      (rec.notes.length ? " notes=" + JSON.stringify(rec.notes) : "")
    );
    if (!QUIET && det) log.push("     det: " + det.join(" "));
  }
  const titles = [];
  const tRec = store["daozang-baiwen"];
  for (let n = 1; n <= BOOK.units; n++) titles.push(tRec.titles[n] || "");
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, BOOK.catalog), "utf8"));
  fs.writeFileSync(
    path.join(dir, "catalog.js"),
    "window.CLASSICS_CATALOG=window.CLASSICS_CATALOG||{};window.CLASSICS_CATALOG." + BOOK.id + "=" + safe(cat) + ";\n",
    "utf8"
  );
  const idx = {
    generated: new Date().toISOString().slice(0, 10),
    books: [{ ...BOOK, groups: GROUPS, eras: ERAS, unitTitles: titles, versions: indexVersions }]
  };
  fs.writeFileSync(path.join(OUT, "index.js"), "window.CLASSICS_INDEX=" + safe(idx) + ";\n", "utf8");
  log.push("unitTitles: " + titles.filter(Boolean).length + "/81");
  console.log(log.join("\n"));
}

main();
