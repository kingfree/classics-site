// licenseClass 归类规则表（按顺序匹配，先命中者生效）：
//   pd         公有领域 / 开放获取公共文本
//   nc         非商业授权（CBETA、CC BY-NC-*；若同时含 SA 也归 nc）
//   sa         需相同方式共享（CC BY-SA）
//   restricted 其余：许可存疑或保留权利（BORI、GRETIL 版权声明、保留权利等）
export const LICENSE_RULES = [
  {
    class: "pd",
    keywords: [
      "公有领域",
      "公有領域",
      "public domain",
      "Project Gutenberg",
      "archive.org",
      "青空文庫",
      "著作権消滅",
    ],
  },
  {
    class: "nc",
    keywords: [
      "CBETA",
      "CC BY-NC",
      "非营利",
      "非商業",
      "非商业",
    ],
  },
  {
    class: "sa",
    keywords: [
      "CC BY-SA",
      "相同方式共享",
    ],
  },
];

export function classifyLicense(license) {
  const s = String(license || "");
  const low = s.toLowerCase();
  for (const rule of LICENSE_RULES) {
    for (const kw of rule.keywords) {
      if (low.includes(kw.toLowerCase())) return rule.class;
    }
  }
  return "restricted";
}
