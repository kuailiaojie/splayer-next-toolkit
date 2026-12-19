"use strict";

/**
 * 关键词与文本归一化工具（纯函数，供歌词 / 封面补全共用）。
 * 宿主调用元数据扩展时传入的 keyword 通常是 “歌名 歌手1 歌手2”（单空格拼接），
 * 也兼容用户手动输入里带 “ - ” 或多空格的写法。
 */

/** NFKC 归一化（全角转半角）、小写、去括号内容、去标点、压缩空白 */
function normalize(text) {
  let value = String(text || "");
  try {
    value = value.normalize("NFKC");
  } catch (_) {
    /* 环境不支持 normalize 时按原串处理 */
  }
  return value
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, "")
    .replace(/\s*[-–—~]\s*/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 从 keyword（通常为 “歌名 歌手” 或 “歌名 - 歌手”）中粗略拆出歌名与歌手 */
function splitKeyword(keyword) {
  const raw = String(keyword || "").trim();
  if (!raw) return { title: "", artist: "" };
  const parts = raw.split(/\s*[-–—~]\s*|\s{2,}/).filter(Boolean);
  if (parts.length >= 2) return { title: parts[0].trim(), artist: parts.slice(1).join(" ").trim() };
  return { title: raw, artist: "" };
}

/** 候选项相关性打分：歌名与歌手都命中优先，带资源者加分 */
function relevance(name, singer, title, artist, hasResource) {
  const n = normalize(name);
  const s = normalize(singer);
  const t = normalize(title);
  const a = normalize(artist);
  let score = 0;
  if (t && n === t) score += 4;
  else if (t && (n.includes(t) || t.includes(n))) score += 2;
  if (a && s === a) score += 4;
  else if (a && s.includes(a)) score += 2;
  if (hasResource) score += 1;
  return score;
}

/** 候选歌名与 keyword 的匹配分：4 = 完整/前缀命中，2 = 宽松包含，0 = 不相关 */
function titleMatchScore(name, keyword) {
  const n = normalize(name);
  if (!n) return 0;
  const parts = splitKeyword(keyword);
  const t = normalize(parts.title);
  if (!t) return 0;
  if (n === t) return 4;
  // 单空格关键词 “歌名 歌手...” 中，歌名位于开头
  if (!parts.artist && t.startsWith(n + " ")) return 4;
  if (n.includes(t) || t.includes(n)) return 2;
  return 0;
}

const ARTIST_SEP_RE = /[、&;，,/|·・]+/g;

/** 候选歌手与 keyword 的匹配等级：4 = 歌手整串在关键词中，2 = 某个歌手分段命中，0 = 无字符重合 */
function artistMatchLevel(singer, keyword) {
  const s = normalize(singer);
  const k = normalize(keyword);
  if (!s || !k) return 0;
  const paddedK = " " + k + " ";
  if (paddedK.includes(" " + s + " ")) return 4;
  const parts = String(singer || "").split(ARTIST_SEP_RE).map(normalize).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length >= 2 && paddedK.includes(" " + parts[i] + " ")) return 2;
  }
  return 0;
}

/** 候选歌手是否与搜索关键词有重合（繁简/译名不同则返回 false） */
function artistMatchesKeyword(singer, keyword) {
  return artistMatchLevel(singer, keyword) > 0;
}

/** 以搜索关键词为准的相关性打分：歌名 + 歌手 + 是否有资源（时间轴歌词 / 封面） */
function keywordRelevance(name, singer, keyword, hasResource) {
  return titleMatchScore(name, keyword) + artistMatchLevel(singer, keyword) + (hasResource ? 1 : 0);
}

module.exports = {
  normalize,
  splitKeyword,
  relevance,
  titleMatchScore,
  artistMatchLevel,
  artistMatchesKeyword,
  keywordRelevance,
};
