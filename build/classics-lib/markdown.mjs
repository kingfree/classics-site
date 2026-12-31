// Markdown -> blocks（纯文本块）。
// 块类型：h(标题,lv 1-6) / p(段落) / q(引用) / pre(预格式) / hr(分隔线) / li(列表项,lv 层级)
// 行内语法（** * ` 链接 图片 HTML 标签）在构建时消解为纯文本。

const HR_RE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING_RE = /^(#{1,6})[ \t]*(\S.*)$/;
const LIST_RE = /^(\s*)([-*+]|\d+[.)])[ \t]+(.*)$/;
const FENCE_RE = /^([`~]{3,})/;

function isHr(t) {
  return HR_RE.test(t);
}

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_NOT_CJK_RE = /[[\p{L}\p{N}]--[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]]/v;
const HAS_TEXT_RE = /[\p{L}\p{N}]/u;

// 中文强调 _…_：上面的通用规则要求下划线两侧不是字母/数字，而汉字属 \p{L}，
// 故紧邻汉字的 _…_ 不会被剥离。这里按下划线出现顺序配对，只补处理「至少一侧
// 紧邻 CJK」的情形；内容须含字母或数字，出土文献文字層的缺字占位（_□_）等保持原样。
function stripCjkEmphasis(s) {
  const n = s.length;
  const isWordNotCjk = (ch) => !!ch && WORD_NOT_CJK_RE.test(ch);
  let out = "";
  let last = 0;
  let open = -1;
  for (let i = 0; i < n; i++) {
    if (s[i] !== "_") continue;
    const pre = i > 0 ? s[i - 1] : "";
    const post = i + 1 < n ? s[i + 1] : "";
    if (open < 0) {
      if (!isWordNotCjk(pre)) open = i;
      continue;
    }
    if (isWordNotCjk(post)) {
      if (!isWordNotCjk(pre)) open = i;
      continue;
    }
    const mid = s.slice(open + 1, i);
    const openPre = open > 0 ? s[open - 1] : "";
    const cjkSide = (openPre && CJK_RE.test(openPre)) || (post && CJK_RE.test(post));
    if (cjkSide && !mid.includes("\n") && HAS_TEXT_RE.test(mid)) {
      out += s.slice(last, open) + mid;
      last = i + 1;
    }
    open = -1;
  }
  return out + s.slice(last);
}

export function cleanInline(s) {
  let out = String(s || "");
  // 图片丢弃
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  // 图片引用式 ![[a][ref]] 丢弃
  out = out.replace(/!\[[^\]]*\]\[[^\]]*\]/g, "");
  // 链接 [文字](地址) -> 文字
  out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // 引用式链接 [文字][ref] -> 文字
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  // 自动链接 <http://...> -> 地址
  out = out.replace(/<((?:https?|ftp):\/\/[^>\s]+)>/g, "$1");
  // HTML 标签（保留 < 后接空格/数字的比较式文本）
  out = out.replace(/<\/?[A-Za-z][^>]*>/g, "");
  // 行内代码
  out = out.replace(/`([^`]*)`/g, "$1");
  // 加粗 / 斜体 / 删除线
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "$1");
  out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
  out = out.replace(/\*([^*\n]+)\*/g, "$1");
  out = out.replace(/__([^_]+)__/g, "$1");
  out = out.replace(/(^|[^\p{L}\p{N}])_([^_\n]+)_(?![\p{L}\p{N}])/gu, "$1$2");
  out = stripCjkEmphasis(out);
  out = out.replace(/~~([^~]+)~~/g, "$1");
  // 反斜杠转义
  out = out.replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, "$1");
  // 零宽字符
  out = out.replace(/[\u200B-\u200D\uFEFF]/g, "");
  return out;
}

function cleanLines(lines) {
  const cleaned = [];
  for (const raw of lines) {
    let line = cleanInline(raw).replace(/\u00A0/g, " ");
    line = line.replace(/[ \t]+/g, " ").trim();
    if (line) cleaned.push(line);
  }
  return cleaned.join("\n").trim();
}

function fenceCloseRe(fenceChar, fenceLen) {
  const ch = fenceChar === "`" ? "`" : "~";
  return new RegExp("^[ \\t]*" + ch + "{" + fenceLen + ",}[ \\t]*$");
}

export function markdownToBlocks(body) {
  let src = String(body || "");
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  src = src.replace(/\r\n?/g, "\n");
  const lines = src.split("\n");
  const blocks = [];
  let i = 0;
  const n = lines.length;

  while (i < n) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) { i++; continue; }

    // 围栏代码块
    const fm = FENCE_RE.exec(t);
    if (fm) {
      const fence = fm[1];
      const closeRe = fenceCloseRe(fence[0], fence.length);
      i++;
      const buf = [];
      while (i < n && !closeRe.test(lines[i].trim())) {
        buf.push(lines[i].replace(/[ \t]+$/g, ""));
        i++;
      }
      if (i < n) i++; // 跳过结束围栏
      while (buf.length && !buf[buf.length - 1].trim()) buf.pop();
      while (buf.length && !buf[0].trim()) buf.shift();
      if (buf.length) blocks.push({ t: "pre", x: buf.join("\n") });
      continue;
    }

    // 标题
    const hm = HEADING_RE.exec(t);
    if (hm) {
      let x = cleanInline(hm[2]).replace(/\s+#+\s*$/, "").trim();
      x = x.replace(/[ \t]+/g, " ");
      if (x) blocks.push({ t: "h", lv: hm[1].length, x });
      i++;
      continue;
    }

    // 水平线
    if (isHr(t)) {
      blocks.push({ t: "hr" });
      i++;
      continue;
    }

    // 引用
    if (t[0] === ">") {
      const buf = [];
      while (i < n && lines[i].trim().startsWith(">")) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const x = cleanLines(buf);
      if (x) blocks.push({ t: "q", x });
      continue;
    }

    // 列表项
    const lm = LIST_RE.exec(raw);
    if (lm) {
      const indent = lm[1].replace(/\t/g, "  ").length;
      const lv = Math.floor(indent / 2) + 1;
      const buf = [lm[3]];
      i++;
      // 续行（非空、非新列表项、非其它块起始）
      while (i < n) {
        const l = lines[i];
        const lt = l.trim();
        if (!lt) break;
        if (LIST_RE.test(l)) break;
        if (HEADING_RE.test(lt) || lt[0] === ">" || FENCE_RE.test(lt) || isHr(lt)) break;
        buf.push(lt);
        i++;
      }
      const x = cleanLines(buf);
      if (x) blocks.push({ t: "li", lv, x });
      continue;
    }

    // 段落（表格行等普通行按段落合并）
    const buf = [t];
    i++;
    while (i < n) {
      const l = lines[i];
      const lt = l.trim();
      if (!lt) break;
      if (HEADING_RE.test(lt) || lt[0] === ">" || FENCE_RE.test(lt) || isHr(lt)) break;
      if (LIST_RE.test(l)) break;
      buf.push(lt);
      i++;
    }
    const x = cleanLines(buf);
    if (x) blocks.push({ t: "p", x });
  }

  return blocks;
}

const HAN_STRIP_RE = /[^\p{Script=Han}]/gu;
const WORD_RE = /[A-Za-z\u00C0-\u00FF']+/g;

export function countHan(s) {
  const t = String(s || "").replace(HAN_STRIP_RE, "");
  if (!t) return 0;
  let count = t.length;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      count--;
      i++;
    }
  }
  return count;
}

export function countLatinWords(s) {
  const str = String(s || "");
  WORD_RE.lastIndex = 0;
  let words = 0;
  while (WORD_RE.exec(str)) words++;
  return words;
}

export function countTextStats(blocks) {
  let chars = 0;
  let words = 0;
  for (const b of blocks) {
    if (b.t === "hr" || !b.x) continue;
    chars += countHan(b.x);
    words += countLatinWords(b.x);
  }
  return { chars, words };
}
