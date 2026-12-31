# build/compare.d/ — 统一对读配置

全库所有书共用同一套对读框架（原来是老子页专属）。本目录每书一份配置，
`node build/compare-build.mjs` 读它并生成 `data/compare/<bookId>.json` 供前端使用。

## 一、产物契约：`data/compare/<bookId>.json`

前端**只认这个文件**，不再直接读本目录。

```json
{
  "bookId": "b1a2b3c4d5e",
  "book": "02_印度佛教/心经",
  "title": "心经",
  "generated": "2026-12-31",
  "unitLabel": "段",
  "note": "对齐方式说明",
  "versions": [
    {
      "key": "tebbd3ce19b",
      "textId": "tebbd3ce19b",
      "kind": "text",
      "name": "般若波羅蜜多心經（玄奘譯）",
      "short": "玄奘译",
      "role": "底本",
      "lang": "zh",
      "edition": "大正新脩大藏經（CBETA）",
      "source": "CBETA",
      "url": "",
      "license": "CC BY-NC-SA",
      "licenseClass": "nc",
      "blocks": 85
    },
    {
      "key": "wangbi-ws",
      "kind": "inline",
      "name": "王弼本（维基文库）",
      "short": "王弼本",
      "role": "对读",
      "lang": "zh",
      "file": "compare/b1a2b3c4d5e/wangbi-ws.json"
    }
  ],
  "units": [
    { "n": 1, "title": "经题", "refs": { "tebbd3ce19b": [3, 4], "wangbi-ws": "1" } }
  ]
}
```

### 字段约定

| 字段 | 含义 |
|---|---|
| `unitLabel` | 对读单元的量词：`章` / `篇` / `卷` / `段` / `节` / `品` |
| `versions[].kind` | `text`＝正文在 `data/texts/<textId>/` 分片里；`inline`＝正文在 `data/compare/<bookId>/<key>.json`；`texts`＝一个版本跨多个 textId（配置里写 `textIds`），构建时按顺序拼成一条块序列并**一律物化为 `inline`** |
| `versions[].role` | `底本` / `对读` / `注疏` / `译文`；前端据此给默认左右栏 |
| `units[].refs` | 每个版本在该单元的正文位置。`kind:text` 用 `[起始块, 结束块)`（左闭右开，块号从 0 起）；`kind:inline` 用该版本文件里的单元键（字符串）。**缺该单元就不写这个 key**，前端显示「缺此单元」 |
| `units[].n` | 单元序号，从 1 起，前端用于目录与上下翻 |
| `units[].part` | 可选。单元所属分卷/分组名（如 `道經`），前端在目录里按它分组 |
| `units[].note` | 可选。该单元的对齐说明或校勘提示 |

### 版本的可选字段

除契约示例里的字段外，版本还可带下列**可选**字段（老子各本已全部具备，前端有则显示、无则略过）：

| 字段 | 含义 |
|---|---|
| `group` | 版本分组（如 `出土文獻` / `傳世本` / `古注` / `參考`），用于底本下拉分组与版本脉络 |
| `canBase` | 是否可作底本（`false` 的版本只能作对读栏） |
| `ancient` | 出土文献（释文含整理者括注的通行字），前端据此提供「释文 / 通行字」切换 |
| `year` / `dateText` | 版本年代（整数，公元前为负）与展示文本，用于版本脉络时间轴 |
| `desc` | 版本说明 |
| `caveat` | 显著提示（OCR 未经校对、底本有错位等） |
| `align` | 该版本的对齐方式（如 `marker` / `auto` / `none`） |
| `notes` | 字符串数组，该版本的校勘说明 |
| `sim` | `{ "<单元号>": 重合度 }`，重合度低的单元提示可能错位 |
| `order` | 该版本自身的单元顺序（数组），仅用于版本脉络展示 |

### 书级可选字段

| 字段 | 含义 |
|---|---|
| `intro` | 全书导言 |
| `groups` | 版本分组顺序（字符串数组） |
| `eras` | 版本脉络时间轴分段 `[{ "name", "from", "to" }]` |

### 异文高亮的适用范围

前端只对**两侧都不是 `role: "注疏"`** 的组合做字级异文比对。注疏本把注文与经文混在
一起，与底本逐字比对会把整栏注文标成异文，没有意义；这类组合只并排显示并给出说明。
若某书确实需要比注疏本里的经文，要在配置里把该版本标成 `对读` 并自行保证经注可分。

### `kind:inline` 的版本文件

`data/compare/<bookId>/<key>.json`：

```json
{ "key": "wangbi-ws", "units": { "1": [ { "t": "p", "x": "道可道，非常道。" } ] } }
```

块结构与通用文本一致：`{ "t": "h", "lv": 1|2|3, "x": "标题" }` 或 `{ "t": "p", "x": "正文" }`。

构建器物化 inline 时会先规范化：`h` 保留 `lv`；`hr` / `img` 无正文，丢弃；其余块型（`li` / `q` 等）一律降为 `p`；`k` 只保留上面六个取值。校验只要求 `t` 与 `x` 是非空字符串（手写的 inline 文件里出现 `li` / `q` 也能通过，前端同样按 `p` 渲染）。

块可带**可选**的语义字段 `k`，前端据此区分经文与注疏，并支持「注疏开关」：

| `k` | 含义 |
|---|---|
| `jing` | 经文（正文主体） |
| `text` | 正文（不分经注的文本） |
| `zhu` | 注 |
| `shu` | 疏 |
| `yi` | 义（义疏、发挥） |
| `rel` | 相关引述（他书引文、类书摘录） |

缺 `k` 时按 `text` 处理。`k` 为 `zhu` / `shu` / `yi` / `rel` 的块在前端关闭「注疏」时隐藏。

## 二、配置 schema（本目录）

```json
{
  "book": "02_印度佛教/心经",
  "unitLabel": "段",
  "base": "tebbd3ce19b",
  "note": "…",
  "align": "manual",
  "units": [
    { "title": "经题", "refs": { "tebbd3ce19b": [3, 4], "t3f199f989e": [2, 3] } }
  ],
  "versions": {
    "tebbd3ce19b": { "short": "玄奘译", "role": "底本" },
    "wangbi-ws": { "kind": "inline", "name": "王弼本（维基文库）", "short": "王弼本", "role": "对读", "lang": "zh" }
  }
}
```

- `book`：书目路径（`classics-texts/catalog/books.json` 的 `path`），构建时换算成 `bookId`。
- `title`：可选。产物与索引里显示的书名，缺省用目录里的书名。当对读范围与书名不一致时用它说清（例如书名写「今文29篇」而对读按通行五十八篇）。
- `versions`：可选。不写时由文本目录自动补齐 `name/lang/edition/source/url/license/licenseClass`。

### 一个版本跨多个 textId（`kind: "texts"`）

同一译本分成多册入库时，用一个版本把它们串起来，避免下拉里出现「卷一／卷二／…」十几个并列版本：

```json
"versions": {
  "lettres-persanes-fr": {
    "kind": "texts",
    "textIds": ["t4d854ecd39", "t89af031a98"],
    "name": "孟德斯鸠：波斯人信札（法文原文，两册）",
    "short": "法文原文",
    "role": "底本",
    "lang": "fr"
  }
}
```

- `textIds` 必须是**属于本书**的 textId，按册次顺序排列；`base` 也可以是 `texts` 版本。
- 各 textId 的块按顺序首尾相接成一条**虚拟块序列**，单元 `refs` 的写法与 `kind:text` 完全相同（整块区间、字符区间、锚点），但块号与锚点位置都落在这条拼接后的序列上：第 2 册的块号 = 它的册内块号 + 第 1 册的总块数。
- 因为前端只认单 textId 的 `kind:text`，`texts` 版本**一律物化**成 `data/compare/<bookId>/<key>.json`，产物里 `kind` 变成 `inline`、`refs` 变成单元号字符串，并保留 `textIds` 供溯源（不写 `textId`）。
- `align: sections` / `order` 也支持 `texts`：各册的 `sections` 会按前序册的块数加上偏移后拼成虚拟 `meta`。

### 引用（`refs`）的写法

`kind:text` 的版本，每个单元的引用有三种写法：

| 写法 | 含义 |
|---|---|
| `[start, end]` | 整块区间，左闭右开，块号从 0 起 |
| `{ "from": [块, 偏移], "to": [块, 偏移] }` | 精确到字符的区间 |
| `{ "from": "锚点" }` | **推荐**。从锚点第一次出现处起，止于该版本下一个有引用的单元起点；没有下一个就止于文本末尾 |
| `{ "from": "锚点", "to": "锚点" }` | 从起点锚点起，止于终点锚点**之后**（含终点锚点） |
| `{ "from": "锚点", "toBefore": "锚点" }` | 从起点锚点起，止于终点锚点**之前** |

锚点就是正文里的一段原文（如 `「舍利子！色不異空`）。可选 `occurrence`（起点，第几次出现，默认 1）与 `toOccurrence`（终点，第几次出现，默认 1）用于消歧；锚点找不到时构建报错。

**为什么用锚点**：CBETA 等来源是硬换行文本，单元边界常落在行中间。锚点定位精确到字符，且每条边界都是一句可人工复核的原文。

**构建行为**：只要某个版本有一处引用不是整块区间，构建器就把该版本的各单元正文**切好写成 inline 文件**（`data/compare/<bookId>/<key>.json`），产物里该版本的 `kind` 变成 `inline`、`refs` 变成单元号字符串。全部是整块区间的版本保持 `kind:text`，不复制正文。`kind:texts` 的版本无论引用形态如何都物化。
- `align`：
  - `manual`（默认）：单元与块区间全部手写。
  - `sections`：以 `base` 的 `meta.json` 里 `sections`（按 `sectionLevel` 过滤）切单元；其余版本用 `versions.<key>.sectionPattern`（正则，匹配该版本 section 标题）逐条对应，对不上的单元该版本缺。
  - `order`：以 `base` 的 sections 切单元，其余版本按 section 出现顺序一一对应；数量不等时构建报错。

## 三、构建校验（任何一条不满足即中止）

1. `book` 在目录中存在；`base` 与 `versions` 里的 `textId`（`kind:texts` 则看 `textIds` 里的每一个）都属于该书。
2. `kind:text` / `kind:texts` 的块区间是整数、`0 ≤ start < end ≤ 总块数`（`texts` 按拼接后的序列计）；字符级区间与锚点必须能解析，且各单元区间互不重叠。
3. 每个 `refs` 的 key 都在 `versions` 里；`units[].n` 连续从 1 起。
4. `kind:inline` 的 `units` 键覆盖 `refs` 里引用到的全部单元键。
5. `unitLabel` 非空；`role` 只能是上面四个取值之一。

## 四、增量

配置是**逐本推进**的：没有配置的书在书目页只列文本，不显示对读入口。
已生成的书由构建脚本写入 `data/compare/index.json`（`{ "books": { "<bookId>": { "units": 8, "versions": 15 } } }`），
前端据此判断某书是否有对读数据。