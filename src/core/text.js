"use strict";

/**
 * 关键词与文本归一化工具（纯函数，供歌词 / 封面补全共用）。
 */

/** 小写、去括号内容、去标点、压缩空白 */
function normalize(text) {
  return String(text || "")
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

module.exports = { normalize, splitKeyword, relevance };
