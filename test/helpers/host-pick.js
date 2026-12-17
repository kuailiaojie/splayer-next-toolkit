"use strict";

/**
 * 宿主歌词 / 封面候选匹配器（与 SPlayer-Next 的 electron/main/apis/common/lyric/utils/pick.ts 同逻辑），
 * 用于在测试里复现宿主如何从插件 musicSearch 候选中挑出最匹配当前曲目的一条。
 *
 * 关键规则（与宿主源码一致）：
 *  - 歌名必须全等，或双向 includes 且短串占长串比例 ≥ 0.34
 *  - 双方都提供时长时差距不能超过 20 秒
 *  - 曲目有歌手时，候选歌手必须命中至少一位（全等或双向 includes）
 *  - 打分：歌名全等 +10 / 子串 +4；歌手全等 +5 / includes +2；专辑全等 +2；时长 ±5s +3
 */

const normalize = (text) => {
  if (!text) return "";
  return String(text).toLowerCase().replace(/[、&;，,/|()·・\s\-_'"‘’“”`~!?？！.。]+/g, "");
};

const bothContains = (left, right) =>
  left.length > 0 && right.length > 0 && (left.includes(right) || right.includes(left));

const splitArtists = (text) =>
  String(text ?? "")
    .split(/[、&;，,/|·・]+/g)
    .map(normalize)
    .filter(Boolean);

const normalizeTrackArtists = (track) =>
  (track.artists || []).map((artist) => normalize(artist && artist.name)).filter(Boolean);

const artistMatches = (candidateArtist, trackArtists) => {
  if (trackArtists.length === 0) return { exact: false, contains: false };
  const candFull = normalize(candidateArtist);
  const candParts = splitArtists(candidateArtist);
  if (!candFull) return { exact: false, contains: false };
  const exact = trackArtists.some(
    (artist) => candFull === artist || candParts.some((part) => part === artist),
  );
  if (exact) return { exact: true, contains: false };
  const contains = trackArtists.some(
    (artist) =>
      artist.length >= 2 &&
      (bothContains(candFull, artist) || candParts.some((part) => bothContains(part, artist))),
  );
  return { exact: false, contains };
};

const durationClose = (leftMs, rightMs, tolMs = 5000) => {
  if (!leftMs || !rightMs) return false;
  return Math.abs(leftMs - rightMs) <= tolMs;
};

const durationFar = (leftMs, rightMs, tolMs = 20000) => {
  if (!leftMs || !rightMs) return false;
  return Math.abs(leftMs - rightMs) > tolMs;
};

const NAME_CONTAIN_MIN_RATIO = 0.34;

const pickBestCandidate = (candidates, track) => {
  const trackName = normalize(track.title);
  const trackArtists = normalizeTrackArtists(track);
  const trackAlbum = normalize(track.album && track.album.name);
  const trackDuration = track.duration;

  let best = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const candName = normalize(candidate.name);
    const candAlbum = normalize(candidate.album);

    const nameExact = candName.length > 0 && candName === trackName;
    if (!nameExact) {
      if (!bothContains(candName, trackName)) continue;
      const longer = Math.max(candName.length, trackName.length);
      const shorter = Math.min(candName.length, trackName.length);
      if (shorter / longer < NAME_CONTAIN_MIN_RATIO) continue;
    }

    if (durationFar(candidate.duration, trackDuration)) continue;

    const artist = artistMatches(candidate.artist, trackArtists);
    if (trackArtists.length > 0 && !artist.exact && !artist.contains) continue;
    if (
      !nameExact &&
      !artist.exact &&
      !artist.contains &&
      !durationClose(candidate.duration, trackDuration)
    ) {
      continue;
    }

    let score = nameExact ? 10 : 4;
    if (artist.exact) score += 5;
    else if (artist.contains) score += 2;
    if (trackAlbum && candAlbum === trackAlbum) score += 2;
    if (durationClose(candidate.duration, trackDuration)) score += 3;

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
};

module.exports = { normalize, artistMatches, pickBestCandidate };
