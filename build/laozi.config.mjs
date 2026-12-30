// 老子：版本元数据与解析规则（构建脚本读取）
// 文本来源：../老子/text/*.md（带 YAML front matter）

export const BOOK = {
  id: "laozi",
  title: "老子",
  subtitle: "道德經",
  unit: "章",
  units: 81,
  sourceDir: "老子/text",
  catalog: "老子/catalog.json",
  intro:
    "《老子》今本八十一章，分道經、德經兩篇。傳世各本大體可分兩系：出土的戰國秦漢寫本（郭店楚簡、馬王堆帛書、北大藏漢簡），與魏晉以後流行的傳世本（河上公本、王弼本）。本頁按年代排列本庫所收各本，點擊節點可查看版本說明、收錄情況，並進入對讀。"
};

export const GROUPS = ["出土文獻", "傳世本", "古注", "參考"];

export const ERAS = [
  { name: "戰國", from: -475, to: -221 },
  { name: "秦漢", from: -221, to: 220 },
  { name: "魏晉南北朝", from: 220, to: 581 },
  { name: "隋唐五代", from: 581, to: 960 },
  { name: "宋元", from: 960, to: 1368 },
  { name: "明清", from: 1368, to: 1912 },
  { name: "現代", from: 1912, to: 2026 }
];

// kind: base = 以經文為主；commentary = 經注合刊；ref = 不做章節對齊
// canBase: 是否可以作為閱讀頁的底本
// ancient: 釋文中帶「通行字（ ）」「□」，前端提供「釋文原字 / 通行字」切換
export const VERSIONS = [
  {
    id: "01", key: "guodian", file: "01_郭店楚簡老子_釋文_CC0.md",
    name: "郭店楚簡本", short: "郭店", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -300, dateText: "約前300年（戰國中期偏晚）",
    desc: "1993年湖北荊門郭店一號楚墓出土，分甲、乙、丙三組，共33章，約為今本的三分之二；是目前所見最早的《老子》寫本之一，章序、字句與今本多有不同。",
    caveat: "釋文據 CC0《四種原文表》整理；括號內為整理者所加通行字，□ 為缺字。",
    parser: { type: "heading", re: "^### 第(.+?)章([A-C]?)（(.+)）$", num: "cn", tag: 3, sub: 2, cls: "text" }
  },
  {
    id: "02", key: "zhang2001", file: "02_郭店楚簡老子_張光裕2001研究_文字層.md",
    name: "張光裕《郭店楚簡老子》", short: "張光裕2001", group: "參考", kind: "ref", canBase: false,
    year: 2001, dateText: "2001年",
    desc: "郭店楚簡研究專著（張光裕 2001）的 PDF 文字層，含篇目表與釋文修訂稿；僅作研究參考，未做章節對齊。",
    caveat: "PDF 文字層直接轉換，表格與版式可能有錯亂。",
    parser: { type: "ref" }
  },
  {
    id: "03", key: "bojia-tuban", file: "03_帛書老子_甲本_圖版釋文.md",
    name: "帛書甲本（圖版釋文）", short: "帛甲·圖版", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -168, dateText: "約前168年（墓葬年代）",
    desc: "馬王堆三號漢墓出土帛書甲本的圖版逐行轉錄（維基文庫），缺字作 □；德經在前。",
    caveat: "按圖版逐行轉錄，缺字多，宜與 CC0 釋文互校。",
    parser: { type: "heading", re: "^### (\\d+) - 章", num: "digit", cls: "text" }
  },
  {
    id: "04", key: "bojia", file: "04_帛書老子_甲本_CC0釋文.md",
    name: "帛書甲本（CC0釋文）", short: "帛甲", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -168, dateText: "約前168年（墓葬年代）",
    desc: "馬王堆帛書甲本釋文，據《長沙馬王堆漢墓簡帛集成》修訂本（CC0《四種原文表》）；德經在前，章序與今本不同。",
    caveat: "括號內為通行字，重文號作 ＝。",
    parser: { type: "heading", re: "^### 第(.+?)章（(.+)）$", num: "cn", tag: 2, cls: "text" }
  },
  {
    id: "05", key: "boyi-tuban", file: "05_帛書老子_乙本_圖版釋文.md",
    name: "帛書乙本（圖版釋文）", short: "帛乙·圖版", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -168, dateText: "約前168年（墓葬年代）",
    desc: "馬王堆三號漢墓出土帛書乙本的圖版逐行轉錄（維基文庫），缺字作 □；德經在前。",
    caveat: "按圖版逐行轉錄，缺字多，宜與 CC0 釋文互校。",
    parser: { type: "heading", re: "^### (\\d+) - 章", num: "digit", cls: "text" }
  },
  {
    id: "06", key: "boyi", file: "06_帛書老子_乙本_CC0釋文.md",
    name: "帛書乙本（CC0釋文）", short: "帛乙", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -168, dateText: "約前168年（墓葬年代）",
    desc: "馬王堆帛書乙本釋文，據《長沙馬王堆漢墓簡帛集成》修訂本（CC0《四種原文表》）；乙本避「邦」字諱，抄寫年代略晚於甲本。",
    caveat: "括號內為通行字，重文號作 ＝。",
    parser: { type: "heading", re: "^### 第(.+?)章（(.+)）$", num: "cn", tag: 2, cls: "text" }
  },
  {
    id: "07", key: "bo-jiaokan", file: "07_帛書老子_校勘版_維基文庫.md",
    name: "帛書校勘版", short: "帛書校勘", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -168, dateText: "約前168年（墓葬年代）",
    desc: "帛書甲乙本合校補缺（維基文庫）；標題為帛書自身的章次與章題，標題下括號內為通行本章號。",
    caveat: "合校補缺本，缺字已據甲乙本互補。",
    parser: { type: "heading", re: "^### 第.+?章 (.+)$", num: "nextLine", nextRe: "^（(\\d+)）$", title: 1, cls: "text" }
  },
  {
    id: "08", key: "bo-huijiao", file: "08_帛書老子_匯校版_維基文庫.md",
    name: "帛書匯校版", short: "帛書匯校", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -168, dateText: "約前168年（墓葬年代）",
    desc: "帛書匯校版正文（維基文庫），按通行本章號排列，便於與傳世本逐章對讀。",
    caveat: "匯校成果的正文部分，異文提示已剝離。",
    parser: { type: "heading", re: "^### (.+?)章$", num: "cn", cls: "text" },
    notice: { start: "本作品原文沒有句讀", title: "維基文庫聲明" }
  },
  {
    id: "09", key: "beida", file: "09_北大漢簡老子_釋文_CC0.md",
    name: "北大漢簡本", short: "北大", group: "出土文獻", kind: "base", canBase: true, ancient: true,
    year: -100, dateText: "約前100年（存疑）",
    desc: "北京大學藏西漢竹書《老子》，2009年入藏，八十一章，德經在前；章序同帛書，文字與今本較接近。",
    caveat: "整理者指出其真實性存在爭議，引用需注意。",
    parser: { type: "heading", re: "^### 第(.+?)章（(.+)）$", num: "cn", tag: 2, cls: "text" }
  },
  {
    id: "10", key: "wangbi-ws", file: "10_王弼本_老子道德經注_維基文庫.md",
    name: "王弼本（維基文庫校本）", short: "王弼本", group: "傳世本", kind: "commentary", canBase: true,
    year: 240, dateText: "魏·王弼（226—249）",
    desc: "華亭張氏原本，附王弼注。魏晉以後最通行的底本，今本八十一章的分章即以王弼本為準。",
    caveat: "",
    parser: { type: "heading", re: "^## ([一二三四五六七八九十百]+)章$", num: "cn", cls: "quote", stop: "^## (跋|經典釋文|注釋)", extra: "^## (跋|晁說之跋|熊克跋)$" }
  },
  {
    id: "11", key: "wangbi-dz", file: "11_道德真經注_王弼_道藏本.md",
    name: "王弼注（道藏本）", short: "王弼·道藏", group: "傳世本", kind: "commentary", canBase: true,
    year: 240, dateText: "魏·王弼（226—249）",
    desc: "《正統道藏》洞神部玉訣類所收《道德真經註》，經文與王弼注逐段相間。",
    caveat: "來源倉庫轉錄，正文偶有校注號；經、注的區分由程序比對王弼本經文自動標出。",
    parser: { type: "heading", re: "^([一二三四五六七八九十百]+)章$", num: "cn", cls: "auto", ref: "wangbi-ws" }
  },
  {
    id: "12", key: "heshang-ws", file: "12_老子河上公章句_維基文庫.md",
    name: "河上公章句（維基文庫）", short: "河上公", group: "傳世本", kind: "commentary", canBase: true,
    year: -100, dateText: "西漢—東漢（成書年代有爭議）",
    desc: "河上公《章句》，分道經、德經，每章有章題（如「體道第一」），注文隨經文分段；章題為後世各本所沿用。",
    caveat: "託名河上公，成書年代有西漢、東漢、魏晉諸說。",
    parser: { type: "heading", re: "^## (.+)$", num: "seq", cls: "quote" }
  },
  {
    id: "13", key: "heshang-dz", file: "13_道德真經注_河上公_道藏本.md",
    name: "河上公注（道藏本）", short: "河上公·道藏", group: "傳世本", kind: "commentary", canBase: true,
    year: -100, dateText: "西漢—東漢（成書年代有爭議）",
    desc: "《正統道藏》洞神部玉訣類所收《道德真經註》（河上公章句），四卷。",
    caveat: "來源倉庫轉錄，末章標題原作「顯質第八十」，應為八十一；經、注的區分由程序比對河上公本經文自動標出。",
    parser: { type: "heading", re: "^(\\S{2})第[一二三四五六七八九十]+$", num: "seq", title: 1, cls: "auto", ref: "heshang-ws" }
  },
  {
    id: "14", key: "zhigui-ws", file: "14_老子指歸_嚴遵_維基文庫.md",
    name: "老子指歸（維基文庫）", short: "指歸", group: "古注", kind: "commentary", canBase: false,
    year: -50, dateText: "西漢末·嚴遵（約前1世紀）",
    desc: "嚴遵（字君平）《老子指歸》，以「指歸」體闡發經義，現存四十章；每章首段引經文，其下為指歸。",
    caveat: "首段經文括號內含異文；章次歸屬由程序依經文自動比對。",
    parser: { type: "heading", re: "^## (.+)篇$", num: "auto", cls: "zhigui" }
  },
  {
    id: "15", key: "zhigui-dz", file: "15_道德真經指歸_嚴遵_道藏本.md",
    name: "老子指歸（道藏本）", short: "指歸·道藏", group: "古注", kind: "commentary", canBase: false,
    year: -50, dateText: "西漢末·嚴遵（約前1世紀）",
    desc: "道藏本《道德真經指歸》（卷七至十三），經文夾谷神子注；末附輯佚，並錄王弼本經文以補所缺各章。",
    caveat: "卷一至六缺；首段經文夾有谷神子注，引用時需注意區分。",
    parser: { type: "heading", re: "^(\\S.{0,7}?)章(?:#\\d+)?$", num: "auto", cls: "zhigui15" }
  },
  {
    id: "16", key: "xianger", file: "16_老子想爾注_敦煌殘卷.md",
    name: "老子想爾注（敦煌殘卷）", short: "想爾注", group: "古注", kind: "commentary", canBase: true,
    year: 200, dateText: "東漢末（約2—3世紀）",
    desc: "敦煌寫本殘卷（S.6825），傳為張陵、張魯所作；經文以粗體引出，其下為注。一般認為與河上公《章句》關係密切。",
    caveat: "殘卷起於第三章中段，止於第三十七章；章次歸屬由程序依經文自動比對。",
    parser: { type: "paras", num: "auto", cls: "boldquote", monotonic: true },
    notice: { start: "^(?:!\\[|此作品在全世界都|Public domain)", title: "維基文庫聲明" }
  },
  {
    id: "17", key: "fuyi-ws", file: "17_道德經古本篇_傅奕_維基文庫.md",
    name: "傅奕本（維基文庫）", short: "傅奕本", group: "傳世本", kind: "base", canBase: true,
    year: 630, dateText: "唐初·傅奕（555—639）校定",
    desc: "《道德經古本篇》，唐初傅奕校定，每章題下注字數；傅奕自述曾據項羽妾墓所得古本等參校，字句多與河上公、王弼本異。",
    caveat: "",
    parser: { type: "heading", re: "^\\s*(?:右)?第([一二三四五六七八九十百]+)章", num: "cn", cls: "text", swapRight: true },
    notice: { start: "本作品原文沒有句讀", title: "維基文庫聲明" }
  },
  {
    id: "18", key: "fuyi-dz", file: "18_道德經古本篇_傅奕_道藏本.md",
    name: "傅奕本（道藏本）", short: "傅奕·道藏", group: "傳世本", kind: "base", canBase: true,
    year: 630, dateText: "唐初·傅奕（555—639）校定",
    desc: "《正統道藏》洞神部本文類所收《道德經古本篇》。",
    caveat: "來源倉庫轉錄，偶有訛字。",
    parser: { type: "heading", re: "^\\s*(?:右)?第([一二三四五六七八九十百]+)章", num: "cn", cls: "text", swapRight: true }
  },
  {
    id: "19", key: "jinglong", file: "19_景龍碑本_易州龍興觀道德經碑_VLM_OCR.md",
    name: "景龍碑本", short: "景龍碑", group: "傳世本", kind: "base", canBase: true,
    year: 708, dateText: "唐景龍二年（708）立碑",
    desc: "易州龍興觀道德經碑，清刻本《非見齋碑錄》所錄；唐刻石經，文字近河上公本，可校唐本異文。",
    caveat: "本地 VLM OCR 文本，未逐字人工校對，殘泐、異體字有誤識；碑文無標點，章節切分由程序自動比對。引用前請核對原碑拓片。",
    parser: {
      type: "stream",
      skip: "^(易州龍興觀道德碑|圖 1 冊.*|易州龍興觀道德經碑|拓本二紙.*|十二行行二字.*|字後三行行七十字.*|一百一字不等.*|大唐景龍二年正月易州龍興觀.*|千文以上額字|景龍二年正月|道德經碑一己|以上正面|碑陰首行.*|原空六格|接下街名|以下二行皆就石勢底一格書|前重光觀都監齋兼知威儀事至神龍元年名入龍|興觀撿挍觀主張脊行)$",
      strip: "老子[道德]經(卷[上下])?(\\s*一卷)?\\s*"
    }
  },
  {
    id: "20", key: "daozang-baiwen", file: "20_道德真經_道藏無註本_標點本.md",
    name: "道藏無注本", short: "道藏白文", group: "傳世本", kind: "base", canBase: true,
    year: 1445, dateText: "明《正統道藏》（1445）洞神部本文類",
    desc: "《道德真經》白文標點整理本，章題同河上公本。",
    caveat: "來源倉庫轉錄，偶有訛字；第五十八章標題原作「第五十入」，應為五十八。",
    parser: { type: "heading", re: "^(\\S{2,4})章第.+$", num: "seq", title: 1, cls: "text" }
  },
  {
    id: "21", key: "hanshan", file: "21_老子道德經註_憨山德清.md",
    name: "憨山《老子道德經解》", short: "憨山", group: "古注", kind: "commentary", canBase: true,
    year: 1590, dateText: "明·憨山德清（1546—1623）",
    desc: "明末禪門宗師憨山德清注，以禪解老；經文用粗體，注以「【注】」標起。",
    caveat: "",
    parser: { type: "boldstart", num: "seq", cls: "bold" }
  },
  {
    id: "22", key: "huangyuanji", file: "22_道德經注釋_黃元吉.md",
    name: "黃元吉《道德經注釋》", short: "黃元吉", group: "古注", kind: "commentary", canBase: true,
    year: 1850, dateText: "清（約19世紀中葉）",
    desc: "清代黃元吉注，以道教內丹修煉說解老；文本為簡體。",
    caveat: "維基文庫整理本（簡體）。",
    parser: { type: "heading", re: "^## 第(.+?)章 (.+)$", num: "cn", title: 2, cls: "first" }
  },
  {
    id: "23", key: "wangfuzhi", file: "23_老子衍_王夫之.md",
    name: "王夫之《老子衍》", short: "王夫之", group: "古注", kind: "commentary", canBase: true,
    year: 1660, dateText: "明末清初·王夫之（1619—1692）",
    desc: "《船山遺書》本；首段為經文，其中夾有王夫之的衍注，其下為衍說。",
    caveat: "經文段中夾注，引用時需注意區分。",
    parser: { type: "heading", re: "^([一二三四五六七八九十百]+)章$", num: "cn", cls: "first" }
  },
  {
    id: "24", key: "hanfeizi", file: "24_韓非子_解老_喻老.md",
    name: "韓非子·解老 喻老", short: "韓非子", group: "古注", kind: "commentary", canBase: false,
    year: -240, dateText: "戰國末·韓非（約前280—前233）",
    desc: "現存最早的《老子》引證與解說材料；《解老》《喻老》兩篇引經文而申說之。",
    caveat: "非逐章注釋，段落歸屬由程序依引文自動比對。",
    parser: { type: "paras", num: "auto", cls: "hanfei" }
  },
  {
    id: "25", key: "guangshengyi", file: "25_道德真經廣聖義_杜光庭_道藏本.md",
    name: "杜光庭《道德真經廣聖義》", short: "廣聖義", group: "古注", kind: "commentary", canBase: true,
    year: 900, dateText: "五代前蜀·杜光庭（850—933）",
    desc: "據唐玄宗御注、御疏，採摭諸家而廣其義；經、注、疏、義四層分明。",
    caveat: "道藏文本整理轉錄，偶有訛字；第五十六章標題缺，章次由程序據經文補出。",
    parser: { type: "heading", re: "^(.{2,8}?)章第([一二三四五六七八九十百]+)$", num: "cn", numIdx: 2, cls: "shuyi" }
  },
  {
    id: "26", key: "zangshi", file: "26_道德真經藏室纂微篇_陳景元_道藏本.md",
    name: "陳景元《道德真經藏室纂微篇》", short: "藏室纂微", group: "古注", kind: "commentary", canBase: true,
    year: 1070, dateText: "北宋·陳景元（1024—1094）",
    desc: "北宋陳景元纂集嚴遵、河上公、王弼等諸家之說；經文短語與注疏依次相間。",
    caveat: "原書無章題，經文片段與章次歸屬由程序自動比對。",
    parser: {
      type: "prefix",
      skip: "^(道德真經藏室[慕纂]微篇卷之.+竟|碧虛子陳景元纂|道經|德經)$"
    }
  },
  {
    id: "27", key: "weizhi", file: "27_老子微旨例略_王弼_道藏本.md",
    name: "王弼《老子微旨例略》", short: "微旨例略", group: "參考", kind: "ref", canBase: false,
    year: 240, dateText: "魏·王弼（226—249）",
    desc: "王弼通論《老子》要旨，可與《老子注》相發明；非逐章注釋，未做章節對齊。",
    caveat: "道藏文本整理轉錄。",
    parser: { type: "ref" }
  }
];
