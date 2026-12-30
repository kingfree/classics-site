// 语种检测：按字符类别占比判断；ja 看假名、ko 看谚文；拉丁字母再按停用词/变音符号细分。
// 目标语种：zh/ja/ko/en/de/fr/it/es/el/ru/ar/sa/pi/th/he（另含 la/bo），无法判断记 und。

const SAMPLE_LIMIT = 120000;

const STRIP_RES = {
  han: /[^\p{Script=Han}]/gu,
  kana: /[^\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  hangul: /[^\p{Script=Hangul}]/gu,
  latin: /[^\p{Script=Latin}]/gu,
  arabic: /[^\p{Script=Arabic}]/gu,
  devanagari: /[^\p{Script=Devanagari}]/gu,
  thai: /[^\p{Script=Thai}]/gu,
  hebrew: /[^\p{Script=Hebrew}]/gu,
  greek: /[^\p{Script=Greek}]/gu,
  cyrillic: /[^\p{Script=Cyrillic}]/gu,
  tibetan: /[^\p{Script=Tibetan}]/gu,
};

function countScript(sample, key) {
  const t = sample.replace(STRIP_RES[key], "");
  if (!t) return 0;
  let n = 0;
  for (const _ of t) n++;
  return n;
}

const STOPWORD_LISTS = {
  en: "the and of to in is that for with was it as on be this are from by or an not at which but have had his her their they he she we you i has were been will would there what when who can all more one about into than them its may no so if up out do does did how then these two also any such only over after most some could other new between under during before should because through while where very much many each same both those own just like well even still being done make made must might shall upon among against without within though yet nor either neither whether toward towards whose whom him me my your our us themselves himself herself itself ourselves yourselves myself yourself am doing having went came said says unto thee thou thy thine ye hath doth saith behold",
  de: "der die das den dem des ein eine einen einem einer ist nicht mit von zu sich auf für als auch es er sie wir ich werden wird hat haben war bei nach aus oder aber nur noch wie so dass um durch gegen ohne unter über zwischen vor nach seit während wegen trotz kann muss soll will worden wurden seine seiner seinen ihrem ihren dieses dieser diese diesem diesen keine kein",
  fr: "le la les de des du un une et est que qui dans pour pas sur au aux ce cette il elle ne se avec son sa ses mais plus par comme nous vous ils elles sont était être avoir fait aussi tout tous leur leurs dont entre sans sous vers chez tres très peut doit encore alors donc deja déjà ici",
  it: "il lo la i gli le di del della dei delle che e è un una per non in con su da al alla ai alle si ma più come anche questo questa nel nella sono essere ha hanno era stato degli delle alla dal dalla nel nella sui sulle agli alle",
  es: "el la los las de del que y en un una por para con no se su al es son como más pero sus le ha lo este esta entre cuando todo sin sobre también fue ser está hay muy desde hasta donde quien cual cuales otro otra estos estas esos esas",
  la: "et in non est quod cum ad per sed ut ex nec enim autem esse sunt quam quae qui atque vel si ab hoc haec cuius eius aut tamen igitur nam neque quidem propter inter apud sive nisi etiam contra ante post sine sub super ob pro quodque quibus quorum quarum deque",
};

const WORD_LANGS = new Map();
for (const [lang, list] of Object.entries(STOPWORD_LISTS)) {
  for (const w of list.split(/\s+/)) {
    if (!w) continue;
    let arr = WORD_LANGS.get(w);
    if (!arr) { arr = []; WORD_LANGS.set(w, arr); }
    arr.push(lang);
  }
}

const IAST_RE = /[āīūṛṝḷḹṣśṅñṭḍṇṃḥĀĪŪṚṢŚṄÑṬḌṆṂḤ]/g;
// 巴利文特征词（整词比较，避免  对带变音符字母失效）
// 仅收录巴利文强特征词（evaṃ / bhagavato 等在混合梵文佛典中也会出现，不列入）
const PALI_WORDS = new Set(
  "bhikkhu bhikkhū bhikkhave dhamma dhammā dhammaṃ sutta suttaṃ sutte sutvā nibbāna saṅgha pabbajjā arahant arahato jhāna satipaṭṭhāna āyasmā āvuso bhante kusalā akusalā khandha sīla".split(" ")
);
// 梵文特征词（Pali 通常不用的形式）
const SANS_WORDS = new Set(
  "dharma karma ātman brahman upaniṣad śruti smṛti puruṣa prakṛti veda sūtra bhāṣya vijñāna kārikā saṃjñā saṃskāra śāstra prajñāpāramitā bhikṣu bhikṣavaḥ bhagavān bhagavataḥ bodhisattva bodhisattvaḥ tathāgataḥ".split(" ")
);

function classifyLatin(sample, latinCount) {
  const sampleLower = sample.toLowerCase();
  const tokens = sampleLower.match(/\p{Script=Latin}+/gu) || [];
  // 梵文/巴利文拉丁转写（IAST 变音符占比足够高；普通英文/法文中的零星变音符不算）
  const iastMarks = (sample.match(IAST_RE) || []).length;
  if (latinCount > 100 && iastMarks >= 15 && iastMarks / latinCount >= 0.03) {
    let paliHits = 0;
    let sansHits = 0;
    for (const tok of tokens) {
      if (PALI_WORDS.has(tok)) paliHits++;
      if (SANS_WORDS.has(tok)) sansHits++;
    }
    if (paliHits >= 5 && paliHits > sansHits) return "pi";
    if (sansHits >= 5) return "sa";
    // 特征词不足时，只有转写足够密集才判 sa；否则落回停用词打分
    if (iastMarks / latinCount >= 0.08) return "sa";
  }

  const wordCount = tokens.length;
  if (!wordCount) return "und";
  const scores = { en: 0, de: 0, fr: 0, it: 0, es: 0, la: 0 };
  for (const tok of tokens) {
    const langs = WORD_LANGS.get(tok);
    if (!langs) continue;
    for (const l of langs) scores[l]++;
  }
  // 变音符号加权（弱特征）
  scores.de += (sample.match(/[äöüßÄÖÜ]/g) || []).length * 0.5;
  scores.fr += (sample.match(/[œŒçÇ]/g) || []).length * 2;
  scores.es += (sample.match(/[ñÑ¿¡]/g) || []).length * 2;

  let best = "und";
  let bestScore = 0;
  for (const [lang, sc] of Object.entries(scores)) {
    if (sc > bestScore) { bestScore = sc; best = lang; }
  }
  const threshold = Math.max(3, wordCount * 0.02);
  if (bestScore < threshold) return "und";
  return best;
}

export function detectLang(text) {
  let sample = String(text || "");
  if (sample.length > SAMPLE_LIMIT) sample = sample.slice(0, SAMPLE_LIMIT);
  if (!sample) return "und";
  const counts = {};
  let total = 0;
  for (const key of Object.keys(STRIP_RES)) {
    const c = countScript(sample, key);
    counts[key] = c;
    if (key !== "tibetan") total += c;
  }
  if (total < 20) return "und";

  const { han, kana, hangul, latin } = counts;
  // 日文：假名占汉字+假名的一定比例（纯假名文本也算 ja）
  if (kana >= 5) {
    const denom = han + kana;
    if (han === 0 || (kana >= 10 && kana / denom >= 0.02)) return "ja";
  }
  // 韩文：谚文占比显著
  if (hangul >= 10 && hangul / Math.max(1, han + hangul) >= 0.2) return "ko";
  // 中文：汉字为最大字符类且占比足够（允许夹杂少量拉丁词）
  if (han >= 10 && han >= latin && han / total >= 0.25) return "zh";
  if (han >= 10 && han / total >= 0.5) return "zh";
  // 中文正文夹大量梵/英夹注时，拉丁字母可能略多于汉字：汉字仍占汉字+拉丁的 30% 以上即判 zh
  if (han >= 500 && han / Math.max(1, han + latin) >= 0.3) return "zh";

  const scriptLang = [
    ["arabic", "ar"],
    ["devanagari", "sa"],
    ["thai", "th"],
    ["hebrew", "he"],
    ["greek", "el"],
    ["cyrillic", "ru"],
    ["tibetan", "bo"],
    ["latin", "latin"],
  ];
  let bestKey = "latin";
  let bestCount = -1;
  for (const [key] of scriptLang) {
    if (counts[key] > bestCount) { bestCount = counts[key]; bestKey = key; }
  }
  if (bestCount < 10 || bestCount / total < 0.2) return "und";
  const found = scriptLang.find(([k]) => k === bestKey);
  if (found[1] !== "latin") return found[1];
  return classifyLatin(sample, latin);
}
