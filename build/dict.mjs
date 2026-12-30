/*!
 * 词典数据构建：site/build/dict.mjs
 * 生成 site/data/dict.js（window.CLASSICS_DICT），供前端"划字查词"使用。
 *
 * 单字表全收（不限于本库语料），便于其他文献直接使用；词语按语料裁剪。
 * 数据源（node dict.mjs --fetch 下载到 dict-src/）：
 *   word.json  中华新华字典数据库（汉字）      MIT             https://github.com/pwxcoo/chinese-xinhua
 *   ci.json    中华新华字典数据库（词语）      MIT             同上（仓库自述数据为抓取整理）
 *   cedict     CC-CEDICT                      CC BY-SA 3.0    https://www.mdbg.net/chinese/dictionary?page=cc-cedict
 *   Unihan     Unicode Han Database           Unicode License v3  https://www.unicode.org/charts/unihan.html
 * 古汉语字书（康熙字典、说文解字等）见 dict-classical.mjs。
 *
 * 用法：node dict.mjs [--fetch] [--quiet]
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createContext, runInContext } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '..');
const SRC = path.join(HERE, 'dict-src');
const OUT = path.join(SITE, 'data', 'dict.js');
const quiet = process.argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log(...a); };
const NL = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
const CR = String.fromCharCode(13);

const SOURCES = [
  ['https://raw.githubusercontent.com/pwxcoo/chinese-xinhua/master/data/word.json', 'word.json'],
  ['https://raw.githubusercontent.com/pwxcoo/chinese-xinhua/master/data/ci.json', 'ci.json'],
  ['https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz', 'cedict.txt.gz'],
  ['https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip', 'Unihan.zip']
];

async function fetchAll() {
  mkdirSync(SRC, { recursive: true });
  for (const [url, name] of SOURCES) {
    const dest = path.join(SRC, name);
    if (existsSync(dest)) { log('已存在，跳过：' + name); continue; }
    log('下载 ' + name + ' …');
    const r = await fetch(url);
    if (!r.ok) throw new Error('下载失败 ' + r.status + ' ' + url);
    writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  }
  const dir = path.join(SRC, 'Unihan');
  if (!existsSync(dir)) {
    try { execFileSync('unzip', ['-o', '-q', path.join(SRC, 'Unihan.zip'), '-d', dir], { stdio: 'ignore' }); }
    catch (e) {
      execFileSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive -Path "' + path.join(SRC, 'Unihan.zip') + '" -DestinationPath "' + dir + '" -Force'], { stdio: 'ignore' });
    }
  }
}

function isCJK(cp) {
  return (cp >= 0x3400 && cp <= 0x4DBF) || (cp >= 0x4E00 && cp <= 0x9FFF) || (cp >= 0xF900 && cp <= 0xFAFF) || cp === 0x3007;
}
function squash(s, max) {
  let t = String(s == null ? '' : s).split(NL).join(' ').split(CR).join(' ').split(TAB).join(' ');
  while (t.indexOf('  ') >= 0) t = t.split('  ').join(' ');
  t = t.trim();
  if (max && t.length > max) t = t.slice(0, max) + '…';
  return t;
}
// 拼音规范化：个别数据源把 g 写成 U+0261、a 写成 U+0251
const PIN_FIX = [[0x261, 'g'], [0x251, 'a'], [0x14B, 'ng'], [0x1D4, 'u'], [0x1D0, 'i']];
function normPinyin(s) {
  let t = String(s == null ? '' : s).trim();
  for (const [cp, rep] of PIN_FIX) t = t.split(String.fromCodePoint(cp)).join(rep);
  return t;
}
function splitReadings(s) {
  const out = [];
  for (const part of normPinyin(s).split(/[，,、\s]+/)) { const v = part.trim(); if (v && out.indexOf(v) < 0) out.push(v); }
  return out;
}

// ---------- 语料：站点数据里所有会显示出来的文字（只用于裁剪词语） ----------
function loadCorpus() {
  const win = {};
  const ctx = createContext({ window: win, console });
  runInContext(readFileSync(path.join(SITE, 'data', 'index.js'), 'utf8'), ctx);
  const texts = new Set();
  const add = (s) => { if (typeof s === 'string' && s) texts.add(s); };
  const scan = (bs) => { for (const b of bs || []) add(b.s); };
  for (const book of win.CLASSICS_INDEX.books) {
    const dir = path.join(SITE, 'data', book.id);
    for (const f of readdirSync(dir)) runInContext(readFileSync(path.join(dir, f), 'utf8'), ctx);
    const T = win.CLASSICS_TEXT[book.id] || {};
    for (const k of Object.keys(T)) {
      const r = T[k];
      for (const n of r.order || []) scan(r.chapters[n]);
      for (const ex of r.extra || []) scan(ex.paras);
      add(r.desc); add(r.caveat);
      for (const t of r.notes || []) add(t);
      if (r.fm) { add(r.fm.title); add(r.fm.author); add(r.fm.edition); add(r.fm.note); }
    }
    add(book.intro);
    for (const t of book.unitTitles || []) add(t);
    const cat = (win.CLASSICS_CATALOG || {})[book.id];
    if (cat) for (const b of cat.bibliography || []) { add(b.title); add(b.note); add(b.cat); add(b.status); }
  }
  return Array.from(texts);
}

// ---------- 拼音：CC-CEDICT 的数字调号 → 带调字母 ----------
const TONE = { a: 'āáǎà', o: 'ōóǒò', e: 'ēéěè', i: 'īíǐì', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
function markSyl(syl, tone) {
  let s = syl.split('u:').join('ü');
  if (s.length > 1 && 'jqxy'.indexOf(s[0]) >= 0 && s[1] === 'u') s = s[0] + 'ü' + s.slice(2);
  if (tone === 5) return s;
  let idx = -1;
  if (s.indexOf('a') >= 0) idx = s.indexOf('a');
  else if (s.indexOf('e') >= 0) idx = s.indexOf('e');
  else if (s.indexOf('ou') >= 0) idx = s.indexOf('o');
  else { for (let i = s.length - 1; i >= 0; i--) if ('aiouü'.indexOf(s[i]) >= 0) { idx = i; break; } }
  if (idx < 0) return s;
  const m = TONE[s[idx]];
  if (!m) return s;
  return s.slice(0, idx) + m.charAt(tone - 1) + s.slice(idx + 1);
}
function pinyinMarks(p) {
  const out = [];
  for (const tok of String(p).split(' ')) {
    if (!tok) continue;
    const last = tok.charAt(tok.length - 1);
    if (tok.length > 1 && last >= '1' && last <= '5') out.push(markSyl(tok.slice(0, -1).toLowerCase(), +last));
    else out.push(tok);
  }
  return out.join(' ');
}

// ---------- CC-CEDICT：去交叉引用、按字头合并多音条目 ----------
function parseCedict() {
  const txt = gunzipSync(readFileSync(path.join(SRC, 'cedict.txt.gz'))).toString('utf8');
  const byT = new Map(), byS = new Map();
  const t2sCand = new Map();   // 繁体/异体单字 → 规范字候选（简体字段与 "variant of …" 里的字）
  let lines = 0, skipped = 0;
  for (const line of txt.split(NL)) {
    if (!line || line[0] === '#') continue;
    const i1 = line.indexOf(' ');
    const i2 = line.indexOf(' ', i1 + 1);
    const i3 = line.indexOf('] ');
    if (i1 < 0 || i2 < 0 || i3 < 0) continue;
    lines++;
    const t = line.slice(0, i1), s = line.slice(i1 + 1, i2);
    const p = line.slice(i2 + 2, i3).split(CR).join('').trim();
    if (t.length === 1 && s.length === 1) {
      let a = t2sCand.get(t);
      if (!a) { a = []; t2sCand.set(t, a); }
      if (s !== t && a.indexOf(s) < 0) a.push(s);
      for (const d of line.slice(i3 + 2).split('/')) {
        const m = /^(?:old variant of|variant of|see|also written)\s+([^\s\/]+)/.exec(d.trim());
        if (!m) continue;
        for (const x of m[1].split('|')) { const c = x.replace(/\[.*$/, ''); if (c.length === 1 && c !== t && a.indexOf(c) < 0) a.push(c); }
      }
    }
    const defs = line.slice(i3 + 2).split(CR).join('').split('/').filter((d) => d && d.indexOf('|') < 0 && d.slice(0, 4).toLowerCase() !== 'see ');
    if (!defs.length) { skipped++; continue; }
    const e = defs.join('；');
    for (const [map, key] of [[byT, t], [byS, s]]) {
      const prev = map.get(key);
      if (!prev) { map.set(key, { t, s, p, e }); continue; }
      if (prev.p !== p && prev.p.split('、').indexOf(p) < 0) prev.p += '、' + p;
      if (prev.e.indexOf(e) < 0) prev.e += '；' + e;
    }
  }
  return { byT, byS, t2sCand, lines, skipped };
}

// ---------- 单字：全收 ----------
function buildChars(cedict) {
  const xhList = JSON.parse(readFileSync(path.join(SRC, 'word.json'), 'utf8'));
  const xh = new Map();      // 规范字（简体）→ 词条
  const canon = new Map();   // 任意字形 → 规范字
  for (const e of xhList) {
    if (!e.word || xh.has(e.word)) continue;
    const d = squash(e.explanation || e.more, 200);
    const p = splitReadings(e.pinyin);
    if (!d && !p.length) continue;
    xh.set(e.word, { p, d, r: e.radicals || '', s: e.strokes || '' });
    canon.set(e.word, e.word);
  }
  for (const e of xhList) if (e.oldword && !canon.has(e.oldword) && xh.has(e.word)) canon.set(e.oldword, e.word);

  const uni = new Map();      // 字 → { m: [kMandarin], h: [kHanyuPinyin], d: kDefinition }
  const uniCand = new Map();  // 繁体/异体 → 简体候选（Unihan 的繁简对应）
  const readUnihan = (name, fn) => {
    for (const line of readFileSync(path.join(SRC, 'Unihan', name), 'utf8').split(NL)) {
      if (!line || line[0] === '#') continue;
      const parts = line.split(TAB);
      if (parts.length < 3) continue;
      const cp = parseInt(parts[0].slice(2), 16);
      if (!isFinite(cp)) continue;
      fn(String.fromCodePoint(cp), parts[1], parts[2]);
    }
  };
  readUnihan('Unihan_Readings.txt', (ch, field, val) => {
    if (field !== 'kMandarin' && field !== 'kHanyuPinyin') return;
    const u = uni.get(ch) || { m: [], h: [], d: '' };
    if (field === 'kMandarin') { for (const v of val.split(' ')) if (v && u.m.indexOf(v) < 0) u.m.push(v); }
    else { for (const tok of val.split(' ')) { const i = tok.indexOf(':'); const v = i < 0 ? '' : tok.slice(i + 1); if (v && u.h.indexOf(v) < 0) u.h.push(v); } }
    uni.set(ch, u);
  });
  readUnihan('Unihan_DictionaryLikeData.txt', (ch, field, val) => {
    if (field !== 'kDefinition') return;
    const u = uni.get(ch) || { m: [], h: [], d: '' };
    u.d = val;
    uni.set(ch, u);
  });
  // 繁简对应：繁体字 → 简体字（kSimplifiedVariant），简体字 → 繁体字（kTraditionalVariant）。
  // 不取 kSemanticVariant 一类的"语义相关字"，那不是同一个字。
  const addUni = (ch, target) => {
    if (!ch || !target || ch === target) return;
    let a = uniCand.get(ch);
    if (!a) { a = []; uniCand.set(ch, a); }
    if (a.indexOf(target) < 0) a.push(target);
  };
  readUnihan('Unihan_Variants.txt', (ch, field, val) => {
    if (field !== 'kTraditionalVariant' && field !== 'kSimplifiedVariant') return;
    const first = val.split(' ')[0];
    if (!first || first.indexOf('U+') !== 0) return;
    const v = String.fromCodePoint(parseInt(first.slice(2), 16));
    if (field === 'kSimplifiedVariant') addUni(ch, v); else addUni(v, ch);
  });

  const chars = {};
  const alias = {};
  const stat = { xinhua: 0, unihan: 0, variantAlias: 0, withDef: 0 };
  const readingsOf = (ch, x) => {
    const out = [];
    const u = uni.get(ch);
    // 各来源的读音可能用逗号、顿号或空格分隔（kHanyuPinyin 常见），统一拆开再去重
    const push = (v) => { for (const part of splitReadings(v)) if (out.indexOf(part) < 0 && out.length < 4) out.push(part); };
    if (u) for (const v of u.m) push(v);
    if (x) for (const v of x.p) push(v);
    if (u) for (const v of u.h) push(v);
    return out;
  };
  for (const [key, x] of xh) {
    const e = {};
    const rs = readingsOf(key, x);
    if (rs.length) e.p = rs.join('、');
    if (x.d) e.d = x.d;
    if (x.r) e.r = x.r;
    if (x.s) e.s = x.s;
    chars[key] = e;
    stat.xinhua++;
    if (x.d) stat.withDef++;
  }
  // （繁体、异体别名在全部单字建好后统一处理，见下）
  for (const [ch, u] of uni) {
    if (canon.has(ch)) continue;
    if (!u.m.length && !u.h.length && !u.d) continue;
    const e = {};
    const rs = readingsOf(ch, null);
    if (rs.length) e.p = rs.join('、');
    if (u.d) { e.d = squash(u.d, 120); stat.withDef++; }
    e.u = 1;
    chars[ch] = e;
    stat.unihan++;
  }
  // 繁体、异体 → 规范字（简体）。规范字有释义而本字没有（或本字只有零星条目、英文释义）时建立别名：
  // 前端先取本字自己的注音，释义缺失时回退到规范字，并标出"同某字"。
  const setAlias = (ch, target) => {
    if (!ch || !target || alias[ch]) return !!alias[ch];
    // 目标本身是字头就用它；否则再看新华字典的 oldword 归并（oldword 字段偶有错讹，不作首选）
    const c2 = canon.get(target);
    const vk = chars[target] ? target : (c2 && chars[c2] ? c2 : '');
    if (!vk || vk === ch) return false;
    const own = chars[ch], ownD = (own && own.d) || '', vkD = chars[vk].d || '';
    if (!vkD) return false;                                                          // 规范字也没有释义
    if (ownD && !own.u && (ownD.length >= vkD.length || ownD.length >= 40)) return true; // 本字自身的释义更完整
    if (ownD) delete own.d;
    alias[ch] = vk;
    stat.variantAlias++;
    return true;
  };
  // 候选按可靠程度排序：CC-CEDICT（含"variant of"）、Unihan 繁简对应、新华字典 oldword（该字段偶有错讹，排在最后）；取第一个有释义的
  const cand = new Map();
  const addCand = (ch, list) => {
    if (!ch) return;
    let a = cand.get(ch);
    if (!a) { a = []; cand.set(ch, a); }
    for (const t of list) if (t && t !== ch && a.indexOf(t) < 0) a.push(t);
  };
  for (const [ch, list] of cedict.t2sCand) addCand(ch, list);
  for (const [ch, list] of uniCand) addCand(ch, list);
  for (const [ch, w] of canon) if (ch !== w) addCand(ch, [w]);
  for (const [ch, list] of cand) { for (const t of list) if (setAlias(ch, t)) break; }
  // CC-CEDICT 里有、上面都没收的单字
  let extra = 0;
  for (const [ch, e] of cedict.byT) {
    if (ch.length !== 1 || chars[ch] || alias[ch]) continue;
    const p = splitReadings(pinyinMarks(e.p));
    if (!p.length && !e.e) continue;
    chars[ch] = { p: p.join('、'), d: squash(e.e, 120), u: 1 };
    extra++;
  }
  stat.cedictOnly = extra;
  return { chars, alias, stat, xh, canon };
}

// ---------- 词语：按语料裁剪 ----------
function buildWords(texts, cedict, ciMap, chars, alias) {
  const cand = new Map();
  const simp2trad = new Map();
  for (const [key, e] of cedict.byT) {
    if (e.t.length === 1 && e.s.length === 1 && e.t !== e.s && !simp2trad.has(e.s)) simp2trad.set(e.s, e.t);
    if (e.t.length < 2) continue;
    const val = { t: e.t, s: e.s, p: e.p, e: e.e, d: ciMap.get(e.s) || '' };
    if (!cand.has(e.t)) cand.set(e.t, val);
    if (e.s !== e.t && !cand.has(e.s)) cand.set(e.s, val);
  }
  for (const [ci, expl] of ciMap) {
    if (ci.length < 2 || cand.has(ci)) continue;
    let trad = '';
    for (const ch of ci) trad += simp2trad.get(ch) || ch;
    const val = { t: trad, s: ci, p: '', e: '', d: expl };
    cand.set(ci, val);
    if (trad !== ci && !cand.has(trad)) cand.set(trad, val);
  }
  let maxLen = 2;
  for (const k of cand.keys()) if (k.length > maxLen) maxLen = k.length;
  if (maxLen > 12) maxLen = 12;

  const found = new Map();
  for (const t of texts) {
    for (let i = 0; i < t.length; i++) {
      if (!isCJK(t.codePointAt(i))) continue;
      for (let L = 2; L <= maxLen && i + L <= t.length; L++) {
        const w = t.slice(i, i + L);
        const v = cand.get(w);
        if (v) found.set(w, v);
      }
    }
  }

  const firstPinyin = (ch) => {
    const e = chars[alias[ch] || ch];
    if (!e || !e.p) return '';
    return e.p.split('、')[0].split(',')[0].split('，')[0].split(' ')[0].trim();
  };
  const words = {}, walias = {};
  const stat = { found: found.size, withChinese: 0, derived: 0 };
  for (const [w, v] of found) {
    const key = v.t || w;
    if (!words[key]) {
      let p = v.p ? pinyinMarks(v.p) : '';
      let x = 0;
      if (!p) { p = Array.from(key).map(firstPinyin).filter(Boolean).join(' '); x = 1; stat.derived++; }
      const entry = { p };
      const dz = squash(v.d, 90), ez = squash(v.e, 90);
      if (dz) entry.d = dz;
      if (ez) entry.e = ez;
      if (x) entry.x = 1;
      if (!dz && !ez) continue;
      if (dz) stat.withChinese++;
      words[key] = entry;
    }
    if (w !== key) walias[w] = key;
  }
  stat.words = Object.keys(words).length;
  return { words, walias, stat };
}

// ---------- 主流程 ----------
if (process.argv.includes('--fetch')) await fetchAll();
for (const f of ['word.json', 'ci.json', 'cedict.txt.gz', 'Unihan']) {
  if (!existsSync(path.join(SRC, f))) { console.error('缺少数据源 ' + f + '，请先运行：node dict.mjs --fetch'); process.exit(1); }
}

const texts = loadCorpus();
log('语料片段 ' + texts.length + ' 条，共 ' + texts.reduce((n, t) => n + t.length, 0) + ' 字');
const cedict = parseCedict();
log('CC-CEDICT ' + cedict.lines + ' 行（去掉只有交叉引用的 ' + cedict.skipped + ' 行），字头 ' + cedict.byT.size + ' 个');
const ciMap = new Map();
for (const e of JSON.parse(readFileSync(path.join(SRC, 'ci.json'), 'utf8'))) if (e.ci && e.explanation && !ciMap.has(e.ci)) ciMap.set(e.ci, e.explanation);
log('词语库 ' + ciMap.size + ' 条');

const c = buildChars(cedict);
const w = buildWords(texts, cedict, ciMap, c.chars, c.alias);

// 语料覆盖检查
const need = new Set();
for (const t of texts) for (const ch of t) if (isCJK(ch.codePointAt(0))) need.add(ch);
let covered = 0, defined = 0;
const miss = [], nodef = [];
for (const ch of need) {
  const e = c.chars[ch], t = c.alias[ch] ? c.chars[c.alias[ch]] : null;
  if (e || t) covered++; else if (miss.length < 30) miss.push(ch);
  if ((e && e.d) || (t && t.d)) defined++; else if (nodef.length < 30) nodef.push(ch);
}

const payload = {
  meta: {
    generated: new Date().toISOString().slice(0, 10),
    sources: [
      { name: '中华新华字典数据库（chinese-xinhua）', use: '单字与词语的中文释义、部首、笔画', license: 'MIT', url: 'https://github.com/pwxcoo/chinese-xinhua', note: '仓库自述数据为抓取整理' },
      { name: 'CC-CEDICT', use: '单字与词语的拼音、英文释义', license: 'CC BY-SA 3.0', url: 'https://www.mdbg.net/chinese/dictionary?page=cc-cedict' },
      { name: 'Unicode Unihan', use: '生僻字、异体字的读音与英文释义', license: 'Unicode License v3', url: 'https://www.unicode.org/charts/unihan.html' }
    ],
    counts: { chars: Object.keys(c.chars).length, charAlias: Object.keys(c.alias).length, words: w.stat.words, wordAlias: Object.keys(w.walias).length }
  },
  chars: c.chars,
  alias: c.alias,
  words: w.words,
  walias: w.walias
};
const header = '/* 词典数据：由 site/build/dict.mjs 生成，勿手改。单字全收，词语按语料裁剪。来源与授权见 window.CLASSICS_DICT.meta.sources。 */' + NL;
writeFileSync(OUT, header + 'window.CLASSICS_DICT=' + JSON.stringify(payload) + ';' + NL);

log('单字：新华字典 ' + c.stat.xinhua + '，Unihan ' + c.stat.unihan + '，仅 CC-CEDICT ' + c.stat.cedictOnly + '，异体别名 ' + c.stat.variantAlias + '，合计 ' + Object.keys(c.chars).length + '（有释义 ' + c.stat.withDef + '）');
log('语料用字 ' + need.size + ' 个，命中 ' + covered + '，未收 ' + (need.size - covered) + (miss.length ? '（例：' + miss.join('') + '）' : ''));
log('语料用字有释义 ' + defined + ' / ' + need.size + (nodef.length ? '（无释义例：' + nodef.join('') + '）' : ''));
log('词语：命中 ' + w.stat.found + '，收录 ' + w.stat.words + '，有中文释义 ' + w.stat.withChinese + '，拼音由单字拼合 ' + w.stat.derived);
log('输出 ' + OUT + '（' + (readFileSync(OUT).length / 1024).toFixed(0) + ' KB）');
