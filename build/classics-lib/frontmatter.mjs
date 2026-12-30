// 极简 YAML front matter 解析：只支持 `key: "值"` / `key: 值` / `key: '值'` 标量。
// 规范字段：title / author / edition / source / url / license / retrieved / converter / note
export const FM_KEYS = [
  "title",
  "author",
  "edition",
  "source",
  "url",
  "license",
  "retrieved",
  "converter",
  "note",
];

function parseScalar(raw) {
  let v = raw.trim();
  if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') {
    const inner = v.slice(1, -1);
    return inner.replace(/\\(["\\/nrt])/g, (_, c) => {
      switch (c) {
        case "n": return "\n";
        case "r": return "\r";
        case "t": return "\t";
        default: return c;
      }
    });
  }
  if (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'") {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

export function parseFrontMatter(input) {
  let s = typeof input === "string" ? input : String(input || "");
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const fields = {};
  for (const k of FM_KEYS) fields[k] = "";
  let body = s;
  let hasFrontMatter = false;

  if (s.startsWith("---\n") || s.startsWith("---\r\n") || s.startsWith("---\t")) {
    const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(s);
    if (m) {
      hasFrontMatter = true;
      for (const line of m[1].split(/\r?\n/)) {
        const mm = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
        if (!mm) continue;
        const key = mm[1];
        fields[key] = parseScalar(mm[2]);
      }
      body = s.slice(m[0].length);
    }
  }
  return { fields, body, hasFrontMatter };
}
