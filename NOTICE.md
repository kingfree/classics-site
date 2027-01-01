# 第三方组件与数据来源（NOTICE）

本仓库自身的代码（`index.html`、`serve.mjs`、`assets/**`、`build/**`）以
[MIT-NC 1.0](LICENSE) 授权。**下列第三方组件与数据不适用 MIT-NC**，各自按其原始许可授权，
本仓库仅作随附分发；再分发时请保留各自的署名与许可声明。

## 1. 代码与二进制（`vendor/`）

| 组件 | 版本 | 许可 | 位置 |
|---|---|---|---|
| Vue（全局构建，含运行时编译器） | 3.5.48 | MIT | `vendor/vue.global.prod.js`（文件头保留版权与许可声明） |
| opencc-js（`t2cn` 繁→简） | 1.4.2 | MIT | `vendor/opencc/t2cn.js`、`vendor/opencc/LICENSE` |
| anytts-zh 预编译 WASM（离线朗读） | — | 代码 Apache-2.0；**预训练权重仅限非商业科研使用** | `vendor/tts/`（含上游 `LICENSE`、`NOTICE`） |

### 关于朗读引擎权重（重要）

`vendor/tts/s_q3.wasm` 与 `vendor/tts/tiny_3bit.wasm` 是 anytts-zh 的浏览器 WASM 构建，
内含基于 BZNSYP 语料训练的普通话女声模型权重。按其上游许可声明，这些权重
**仅限非商业科研使用，不得商用**。它们不属于本仓库 MIT-NC 的授权范围。

如需商用，请移除 `vendor/tts/` 与 `assets/tts.js`、`assets/tts-worker.js`、
`data/tts-readings.js`（朗读功能随即停用，其余功能不受影响），或自行向上游取得授权。
朗读功能在阅读器内**按需加载**：点击「朗读」时才注入 `assets/tts.js` 与 `data/tts-readings.js`，
首页、目录与书目页不加载上述文件。

## 2. 数据（`data/`）

### `data/dict.js`（现代词典）

| 来源 | 用途 | 许可 |
|---|---|---|
| 中华新华字典数据库（[chinese-xinhua](https://github.com/pwxcoo/chinese-xinhua)） | 单字与词语的中文释义、部首、笔画 | MIT |
| [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) | 单字与词语的拼音、英文释义 | **CC BY-SA 3.0** |
| [Unicode Unihan](https://www.unicode.org/charts/unihan.html) | 生僻字、异体字的读音与英文释义 | Unicode License v3 |

其中 CC-CEDICT 部分为**署名 + 相同方式共享**：再分发 `data/dict.js` 时须保留上述署名，
并以 CC BY-SA 3.0（或其兼容许可）发布该文件，不得改用 MIT-NC 覆盖。

### `data/dict-classical.js`（古汉语字书）

| 来源 | 用途 | 许可 |
|---|---|---|
| 《康熙字典》（[samsonhoi/kangxi-dictionary](https://github.com/samsonhoi/kangxi-dictionary)） | 反切与释义 | MIT |
| 《说文解字》许慎原文、段玉裁注（[shuowenjiezi/shuowen](https://github.com/shuowenjiezi/shuowen)） | 说文原文、反切、段注 | Apache-2.0 |
| 《尔雅》（[daizhige-org/daizhigev20](https://github.com/daizhige-org/daizhigev20)） | 释义 | 公有领域 |
| [hanzi-relations](https://github.com/zhouyongh/hanzi-relations) | 结构化与对齐 | CC0 1.0 |

### `data/texts/`、`data/classics-catalog.json`、`data/classics-catalog.js`

由 `build/classics-build.mjs` 从文本库
[classics-texts](https://github.com/kingfree/classics-texts) 生成。**各文本的许可依其原始来源而定**，
逐条见文本库各文件 front matter 的 `license` 字段、`catalog/许可清单.csv` 与
[NOTICE.md](https://github.com/kingfree/classics-texts/blob/main/NOTICE.md)。
许可类别为 `restricted` 的文本照录但阅读器顶部有醒目提示。

### 老子各版本的来源与整理说明

老子（原老子专题页）已并入统一结构：各版本的来源、年代与整理说明见
`build/compare.d/01_华夏_老子.json` 的 `desc` / `caveat` 字段，文本本体见 `data/texts/` 与
`data/compare/be1af34d78f/`，原始语料见文本库 `01_华夏/老子/`。
