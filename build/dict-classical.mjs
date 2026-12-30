/*!
 * 古汉语字书数据构建：site/build/dict-classical.mjs
 * 读取 hanzi-relations 的结构化数据，按字头归并，生成 site/data/dict-classical.js
 * （window.CLASSICS_DICT_CLASSICAL），供前端"划字查词"的古汉语部分使用。
 *
 * 数据源（node dict-classical.mjs --fetch 下载到 dict-src/hanzi/）：
 *   康熙字典            MIT             samsonhoi/kangxi-dictionary
 *   说文解字 原文、段注  Apache-2.0      shuowenjiezi/shuowen
 *   尔雅                公有领域        daizhige-org/daizhigev20
 *   以上经 hanzi-relations 编排（CC0 1.0）：https://github.com/zhouyongh/hanzi-relations
 *
 * 字段：kq 康熙反切、kx 康熙释义、sq 说文反切、sw 说文原文、sd 段玉裁注、ey 尔雅
 * 用法：node dict-classical.mjs [--fetch] [--quiet]
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '..');
const SRC = path.join(HERE, 'dict-src', 'hanzi');
const OUT = path.join(SITE, 'data', 'dict-classical.js');
const quiet = process.argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log(...a); };
const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const TAB = String.fromCharCode(9);
const IDEO = String.fromCharCode(0x3000);

const BASE = 'https://raw.githubusercontent.com/zhouyongh/hanzi-relations/main/data/';
const FILES = [
  ['characters.jsonl', 'characters/part-00001.jsonl'],
  ['kangxi/part-00001.jsonl', 'provenance/kangxi_dict/part-00001.jsonl'],
  ['kangxi/part-00002.jsonl', 'provenance/kangxi_dict/part-00002.jsonl'],
  ['kangxi/part-00003.jsonl', 'provenance/kangxi_dict/part-00003.jsonl'],
  ['shuowen/part-00001.jsonl', 'provenance/shuowenjiezi_shuowen/part-00001.jsonl'],
  ['xiaoxue/part-00001.jsonl', 'provenance/daizhige_xiaoxue_books/part-00001.jsonl']
];
const MAX = { kx: 110, sw: 80, sd: 60, ey: 60 };

async function fetchAll() {
  for (const [local, remote] of FILES) {
    const dest = path.join(SRC, local);
    if (existsSync(dest)) { log('已存在，跳过：' + local); continue; }
    mkdirSync(path.dirname(dest), { recursive: true });
    log('下载 ' + local + ' …');
    const r = await fetch(BASE + remote);
    if (!r.ok) throw new Error('下载失败 ' + r.status + ' ' + BASE + remote);
    writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  }
}

function squash(s, max) {
  let t = String(s == null ? '' : s).split(NL).join(' ').split(CR).join(' ').split(TAB).join(' ').split(IDEO).join(' ');
  while (t.indexOf('  ') >= 0) t = t.split('  ').join(' ');
  t = t.trim();
  if (max && t.length > max) t = t.slice(0, max) + '…';
  return t;
}

function eachLine(dir, fn) {
  for (const f of readdirSync(dir)) {
    for (const line of readFileSync(path.join(dir, f), 'utf8').split(NL)) {
      if (!line) continue;
      fn(JSON.parse(line));
    }
  }
}

// 康熙释义里的反切：【唐韻】知庾切 … 取第一个"切"之前的字
const MARKS = ['【唐韻】', '【廣韻】', '【集韻】', '【正韻】', '【韻會】'];
function fanqie(text) {
  for (const m of MARKS) {
    const i = text.indexOf(m);
    if (i < 0) continue;
    let seg = text.slice(i + m.length);
    let end = seg.length;
    for (const stop of ['【', '。', '，', '、', IDEO, ' ']) { const j = seg.indexOf(stop); if (j >= 0 && j < end) end = j; }
    seg = seg.slice(0, end);
    const k = seg.indexOf('切');
    if (k >= 0) return seg.slice(0, k + 1).trim();
  }
  return '';
}

if (process.argv.includes('--fetch')) await fetchAll();
for (const [local] of FILES) {
  if (!existsSync(path.join(SRC, local))) { console.error('缺少数据源 ' + local + '，请先运行：node dict-classical.mjs --fetch'); process.exit(1); }
}

// 字头：char_id → 字；modern_codepoints 里与字头不同的码位记为别名
const head = new Map();
const alias = {};
for (const line of readFileSync(path.join(SRC, 'characters.jsonl'), 'utf8').split(NL)) {
  if (!line) continue;
  const j = JSON.parse(line);
  head.set(j.char_id, j.head);
  for (const cp of j.modern_codepoints || []) {
    const ch = String.fromCodePoint(parseInt(cp, 16));
    if (ch && ch !== j.head && !alias[ch]) alias[ch] = j.head;
  }
}
log('字头 ' + head.size + ' 个');

const acc = new Map();
const get = (ch) => { let a = acc.get(ch); if (!a) { a = { kx: [], sw: [], sd: [], ey: [], kq: '', sq: '' }; acc.set(ch, a); } return a; };
const stat = {};

eachLine(path.join(SRC, 'kangxi'), (j) => {
  const key = 'kangxi|' + j.kind;
  stat[key] = (stat[key] || 0) + 1;
  if (j.kind !== 'gloss') return;
  const ch = head.get(j.char_id);
  if (!ch || !j.text) return;
  const a = get(ch);
  a.kx.push(j.text);
  if (!a.kq) a.kq = fanqie(j.text);
});
eachLine(path.join(SRC, 'shuowen'), (j) => {
  const key = j.edition_id + '|' + j.kind;
  stat[key] = (stat[key] || 0) + 1;
  const ch = head.get(j.char_id);
  if (!ch) return;
  if (j.edition_id === 'shuowen_xu_shen' && j.kind === 'gloss' && j.text) get(ch).sw.push(j.text);
  else if (j.edition_id === 'shuowen_xu_shen' && j.kind === 'phonology' && j.text) { const a = get(ch); if (!a.sq) a.sq = squash(j.text, 12); }
  else if (j.edition_id === 'shuowen_duan_yucai' && j.kind === 'commentary' && j.text) get(ch).sd.push(j.text);
});
eachLine(path.join(SRC, 'xiaoxue'), (j) => {
  const key = 'xiaoxue|' + j.kind;
  stat[key] = (stat[key] || 0) + 1;
  const ch = head.get(j.char_id);
  if (ch && j.kind === 'gloss' && j.text) get(ch).ey.push(j.text);
});

const chars = {};
const fieldCount = { kx: 0, kq: 0, sw: 0, sq: 0, sd: 0, ey: 0 };
for (const [ch, a] of acc) {
  const e = {};
  for (const f of ['kx', 'sw', 'sd', 'ey']) { const t = squash(a[f].join(IDEO), MAX[f]); if (t) { e[f] = t; fieldCount[f]++; } }
  if (a.kq) { e.kq = a.kq; fieldCount.kq++; }
  if (a.sq) { e.sq = a.sq; fieldCount.sq++; }
  if (Object.keys(e).length) chars[ch] = e;
}
// 简体 → 繁体候选：古汉语字书按繁体字头编排，简体字回退到对应的繁体字头。
// 数据源取自 dict.mjs 下载的 Unihan（kTraditionalVariant）与 CC-CEDICT 单字繁简。
const s2tCand = new Map();
const addCand = (s, t) => {
  if (!s || !t || s === t) return;
  let a = s2tCand.get(s);
  if (!a) { a = []; s2tCand.set(s, a); }
  if (a.indexOf(t) < 0) a.push(t);
};
const uniVariants = path.join(HERE, 'dict-src', 'Unihan', 'Unihan_Variants.txt');
if (existsSync(uniVariants)) {
  for (const line of readFileSync(uniVariants, 'utf8').split(NL)) {
    if (!line || line[0] === '#') continue;
    const parts = line.split(TAB);
    if (parts.length < 3 || parts[1] !== 'kTraditionalVariant') continue;
    const cp = parseInt(parts[0].slice(2), 16);
    if (!isFinite(cp)) continue;
    const s = String.fromCodePoint(cp);
    for (const tok of parts[2].split(' ')) {
      if (tok.indexOf('U+') !== 0) continue;
      const n = parseInt(tok.slice(2), 16);
      if (isFinite(n)) addCand(s, String.fromCodePoint(n));
    }
  }
} else log('未找到 Unihan_Variants.txt（先运行 node dict.mjs --fetch）：简体字不建立繁体别名');
const cedictGz = path.join(HERE, 'dict-src', 'cedict.txt.gz');
if (existsSync(cedictGz)) {
  for (const line of gunzipSync(readFileSync(cedictGz)).toString('utf8').split(NL)) {
    if (!line || line[0] === '#') continue;
    const i1 = line.indexOf(' '), i2 = line.indexOf(' ', i1 + 1);
    if (i1 < 0 || i2 < 0) continue;
    const t = line.slice(0, i1), s = line.slice(i1 + 1, i2);
    if (t.length === 1 && s.length === 1) addCand(s, t);
  }
} else log('未找到 cedict.txt.gz（先运行 node dict.mjs --fetch）：简体字不建立繁体别名');

// 别名只保留指向已有字头的
const aliasOut = {};
for (const k of Object.keys(alias)) if (chars[alias[k]] && !chars[k]) aliasOut[k] = alias[k];
for (const [s, cands] of s2tCand) {
  if (chars[s] || aliasOut[s]) continue;
  const have = cands.filter((c) => chars[c]);
  if (!have.length) continue;
  have.sort((a, b) => Object.keys(chars[b]).length - Object.keys(chars[a]).length);   // 稳定排序：并列时取靠前的
  aliasOut[s] = have[0];
}

const payload = {
  meta: {
    generated: new Date().toISOString().slice(0, 10),
    sources: [
      { name: '《康熙字典》', use: '反切与释义', license: 'MIT', url: 'https://github.com/samsonhoi/kangxi-dictionary' },
      { name: '《说文解字》许慎原文、段玉裁注', use: '说文原文、反切、段注', license: 'Apache-2.0', url: 'https://github.com/shuowenjiezi/shuowen' },
      { name: '《尔雅》', use: '释义', license: '公有领域', url: 'https://github.com/daizhige-org/daizhigev20' },
      { name: 'hanzi-relations 编排', use: '结构化与对齐', license: 'CC0 1.0', url: 'https://github.com/zhouyongh/hanzi-relations' }
    ],
    fields: { kq: '康熙反切', kx: '康熙释义', sq: '说文反切', sw: '说文原文', sd: '段玉裁注', ey: '尔雅' },
    counts: { chars: Object.keys(chars).length, alias: Object.keys(aliasOut).length }
  },
  chars,
  alias: aliasOut
};
const header = '/* 古汉语字书数据：由 site/build/dict-classical.mjs 生成，勿手改。来源与授权见 window.CLASSICS_DICT_CLASSICAL.meta.sources。 */' + NL;
writeFileSync(OUT, header + 'window.CLASSICS_DICT_CLASSICAL=' + JSON.stringify(payload) + ';' + NL);

log('原始条目：' + Object.keys(stat).sort().map((k) => k + ' ' + stat[k]).join('，'));
log('字头 ' + Object.keys(chars).length + ' 个：' + Object.keys(fieldCount).map((k) => k + ' ' + fieldCount[k]).join('，') + '；别名 ' + Object.keys(aliasOut).length);
log('输出 ' + OUT + '（' + (readFileSync(OUT).length / 1024).toFixed(0) + ' KB）');
