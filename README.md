# 经典文本站 classics-site

[classics-texts](https://github.com/kingfree/classics-texts) 的检索与阅读站点：
8 个脉络、394 部书、1025 种文本，纯静态页面 + 一个本地 Node 服务（全文检索）。

## 快速开始

```bash
node serve.mjs            # http://127.0.0.1:8787
PORT=9000 node serve.mjs  # 换端口
```

要求 Node ≥ 20，**无第三方 npm 依赖**（bun 亦可直接运行）。数据已随仓库提交，无需先构建。

## 页面

| 路由 | 内容 |
|---|---|
| `#/` | 首页：大搜索框（`/` 聚焦、`Esc` 清空，输入即在目录里筛选书名/作者/版本/来源，回车跳全文检索）、脉络/语种/许可类别快捷筛选、全库统计、最近阅读 |
| `#/catalog` | 目录：全库表格，4 维筛选 + 7 种排序 + 分页，状态写入 URL。**默认按经典年代升序**（原典成书年代，译本不改变位次；缺年代的排在末尾） |
| `#/book/<bookId>` | 书目页：该书全部文本（版本、作者、来源、许可、字数） |
| `#/read/<textId>[/<block>][?q=]` | 阅读器：分片懒加载、侧栏目录（可筛选）、吸顶工具栏（外观面板：字号/行距/版心/字体、繁简、夜读、进度条）、文内检索、划字查词、连续朗读、键盘翻块（`j` `k` `[` `]` `/` `d` `t` `?`）、阅读进度记忆 |
| `#/search?q=` | 全文检索结果：命中片段高亮、总数与耗时，点击跳到阅读器对应块 |
| `#/compare/<bookId>[/<unit>]` | 统一对读：两栏并排、版本切换、左右互换、异文高亮、注疏开关、单元目录、繁简/夜读/字号、划字查词、按栏连续朗读（本地离线合成；非中文版本禁用并说明原因） |

许可类别为 `restricted`（许可存疑或保留权利）的文本，阅读器顶部有醒目提示条。

## 目录结构

```
site/
├─ index.html                  首页、目录、书目、阅读器、对读（单页 hash 路由）
├─ serve.mjs                    本地静态服务 + /api/search（Node，无依赖）
├─ assets/                      classics.js / classics-data.js / classics-compare.js / classics.css，
│                               tts.js / tts-worker.js（朗读引擎，按需加载）
├─ build/                       classics-build.mjs（数据构建）、compare-build.mjs（对读构建）、
│                               dict.mjs / dict-classical.mjs（词典）、compare.d/（逐书对读配置）
├─ data/
│   ├─ classics-catalog.json|js 目录（streams / books / texts / stats；books 含 year/yearText/yearNote）
│   ├─ texts/<textId>/           meta.json + pNNN.json.gz（分片正文）
│   ├─ compare/<bookId>.json     对读书目的单元与版本表（契约见 build/compare.d/README.md）
│   ├─ compare/<bookId>/<key>.json  需要字符级切分的版本的单元正文
│   ├─ compare/index.json        已生成对读数据的书目索引
│   ├─ dict*.js tts-readings.js   词典（现代 / 古汉语字书）、朗读生僻字同音字表
│   └─ fixture/                  开发用最小示例数据（?data=fixture）
└─ vendor/                      Vue 3 全局构建、OpenCC、TTS 引擎
```

## 数据构建

```bash
node build/classics-build.mjs --src ../classics-texts   # 从文本库重建全部数据
node build/classics-build.mjs --only 01_华夏/论语       # 只重建一部分

node build/compare-build.mjs                             # 由 build/compare.d/*.json 生成对读数据
node build/compare-build.mjs --only 心经                 # 只重建一本
```

对读配置逐本推进：没有配置的书在书目页只列文本、不显示对读入口。配置与产物契约见
[`build/compare.d/README.md`](build/compare.d/README.md)，其中单元边界用**原文锚点**定位
（精确到字符），因为 CBETA 等来源是硬换行文本，边界常落在行中间。

- 文本 ID = `t` + sha1(相对路径) 前 10 位；书 ID 同理。
- 正文按块（标题/段落/引用/列表/预格式）解析，每片 ≤ 400 块且未压缩 ≤ 1.5 MB，gzip 后存 `pNNN.json.gz`。
- `meta.json` 记录分片清单与目录树（`sections`），块序号全文本连续。

## 检索服务

```
GET /api/search?q=<词>&stream=&lang=&book=&limit=50&ctx=90
```

- 多个词以空白分隔，AND 关系；拉丁文字大小写不敏感，中日韩与梵巴阿等按原样精确匹配。
- 服务端用 `worker_threads` 并行解压分片并匹配，返回命中块、片段与高亮区间；全库单次查询约 2–3 秒。

## 许可

- 站点代码以 [MIT-NC 1.0](LICENSE) 授权（MIT + 仅限非商业用途）。
- 站内文本来自 classics-texts，**各文本的许可依其原始来源而定**，逐条见文本库 front matter 的 `license` 字段与 [NOTICE.md](https://github.com/kingfree/classics-texts/blob/main/NOTICE.md)。
- **`vendor/` 与 `data/dict*.js` 属第三方组件与数据，不适用 MIT-NC**，各自按原始许可授权；其中朗读引擎权重仅限非商业科研使用、不可商用，词典数据含 CC BY-SA 3.0 部分。详见 [NOTICE.md](NOTICE.md)。

## 已知限制

- 全文检索按原文匹配（多为繁体）；简体模式下阅读器内的本地匹配会先转简再比对。
- 阅读器会依序加载全文分片以保证连续滚动与文内检索完整，未做按视口卸载。
- 未做移动端真机验证，仅有响应式布局与窄屏样式。
