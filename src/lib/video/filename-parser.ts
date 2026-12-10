// =============================================================
// Cinema — Smart Filename Parser + Automatic File Matching (PURE)
//
// Tach ten file thanh (series, season, episode) bang quy tac xac dinh,
// gheo thumbnail <-> video theo khoa chuan hoa. Khong goi AI/ben ngoai.
//
// Quy tac nhan dien so tap, theo thu tu uu tien:
//  1. SxxEyy (ke ca nhieu tap lien tiep S01E01-E02 -> tap dau)
//  2. Episode/EP/E/Chapter/Ch + so (co separator truoc)
//  3. So o cuoi ten sau khi bo [bracket] + token chat luong (1080p, x264...)
//     — so nam tron 1900..2099 bi coi la NAM, khong phai so tap.
//  4. Special/OVA/SP/NCOP/NCED khong co so -> tap dac biet (can review)
// Khong co so nao chac chan -> episodeNumber=null (UNPARSED/can review).
// =============================================================

export const VIDEO_EXTENSIONS = [".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v"];
export const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".avif"];

export type FileKind = "video" | "image" | "other";

export interface ParsedFilename {
  originalName: string;
  kind: FileKind;
  extension: string;
  /** Tieu de bo phim (phần còn lại sau khi bỏ token số tập) */
  seriesTitle: string;
  season: number;
  /** "1" | "12.5" | "OVA" | "Special" | null khi khong nhan dien duoc */
  episodeNumber: string | null;
  episodeSort: number;
  /** Gợi ý từ tên file (cover/thumbnail/poster) */
  thumbnailHint: boolean;
  confidence: "high" | "medium" | "low" | "none";
}

const QUALITY_TOKEN =
  /(1080p|720p|480p|360p|2160p|4k|8k|x264|x265|h\.?264|h\.?265|hevc|av1|opus|aac|10bit|10-bit|hdr|web-dl|webrip|bluray|blu-ray|remux|bdrip|dvdrip|amzn|nf|cr)/i;

function normalizeTitle(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[_\u00A0]+/g, " ")
    .replace(/[\[\]{}()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanTitle(raw: string): string {
  let t = normalizeTitle(raw);
  // Bo token chat luong con sot o cuoi/ giua
  t = t.replace(new RegExp(`${QUALITY_TOKEN.source}`, "gi"), " ");
  // Bo dau phan cach thua o hai dau
  t = t.replace(/^[\s\-–—_·|.,;:+]+/, "").replace(/[\s\-–—_·|.,;:+]+$/, "");
  return t.replace(/\s+/g, " ").trim();
}

export function seriesKeyOf(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Chuan hoa so tap: "01"->"1", "001"->"1", "12.5"->"12.5", "12.0"->"12" */
export function normalizeEpisodeNumber(raw: string): string {
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return raw.trim().toUpperCase();
  return Number.isInteger(n) ? String(Math.trunc(n)) : String(n);
}

export function episodeSortOf(episodeNumber: string | null): number {
  if (!episodeNumber) return 99999;
  const upper = episodeNumber.toUpperCase();
  if (upper === "OVA") return 9990;
  if (upper === "SPECIAL" || upper === "SP") return 9991;
  if (upper === "NCOP") return 9992;
  if (upper === "NCED") return 9993;
  const n = parseFloat(episodeNumber);
  return Number.isFinite(n) ? n : 99999;
}

const SPECIAL_RE = /\b(ova|special|sp|ncop|nced|preview|trailer)\b/i;

export function parseFilename(fileName: string): ParsedFilename {
  const dotIdx = fileName.lastIndexOf(".");
  const extension = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : "";
  const kind: FileKind = VIDEO_EXTENSIONS.includes(extension)
    ? "video"
    : IMAGE_EXTENSIONS.includes(extension)
      ? "image"
      : "other";
  const base = dotIdx >= 0 ? fileName.slice(0, dotIdx) : fileName;
  const thumbnailHint = /(cover|thumbnail|thumb|poster)/i.test(base);

  let season = 1;
  let episodeNumber: string | null = null;
  let confidence: ParsedFilename["confidence"] = "none";
  let titlePart = base;

  // 1) SxxEyy (co the kem tap lien tiep E01-E02: lay tap dau)
  const sxe = base.match(/s(\d{1,2})[\s._-]*e(\d{1,4}(?:\.\d+)?)/i);
  // 2) Episode/EP/E/Chapter/Ch + so — can separator (space/-/ _, bracket) phia truoc de tranh bat chu trong ten
  const epWord = base.match(/(?:^|[\s\-_(\[])((?:episode|ep|chapter|chap|ch|e)\.?[\s._-]*?(\d{1,4}(?:\.\d+)?))(?=$|[\s\-_)\].\[])/i);

  if (sxe) {
    season = parseInt(sxe[1], 10);
    episodeNumber = normalizeEpisodeNumber(sxe[2]);
    confidence = "high";
    titlePart = base.replace(sxe[0], " ");
  } else if (epWord && epWord[2]) {
    episodeNumber = normalizeEpisodeNumber(epWord[2]);
    confidence = "high";
    titlePart = base.replace(epWord[0], " ");
  } else {
    // 3) So o cuoi sau khi bo bracket groups va token chat luong o cuoi
    let stripped = base;
    // Bo nhom [] va () o cuoi (nhieu lan)
    for (;;) {
      const next = stripped.replace(/[\s\-_]*(\[[^\]]*\]|\([^)]*\))\s*$/, "");
      if (next === stripped) break;
      stripped = next;
    }
    // Bo token chat luong o cuoi (ke ca khong nam trong ngoac)
    for (;;) {
      const next = stripped.replace(new RegExp(`[\\s\\-_]*${QUALITY_TOKEN.source}\\s*$`, "i"), "");
      if (next === stripped) break;
      stripped = next;
    }
    const tail = stripped.match(/(\d{1,4}(?:\.\d+)?)\s*$/);
    if (tail) {
      const num = parseFloat(tail[1]);
      const isYear = Number.isInteger(num) && num >= 1900 && num <= 2099;
      if (!isYear) {
        episodeNumber = normalizeEpisodeNumber(tail[1]);
        confidence = "medium";
        titlePart = stripped.slice(0, tail.index);
      } else {
        // So nam o cuoi: bo qua (khong phai tap) — giu nguyen lam mot phan title neu khong co pattern khac
        const sp = base.match(SPECIAL_RE);
        if (sp) {
          episodeNumber = sp[1].toUpperCase() === "SP" ? "SP" : sp[1].toUpperCase();
          confidence = "low";
          titlePart = base.replace(sp[0], " ");
        }
      }
    } else {
      const sp = base.match(SPECIAL_RE);
      if (sp) {
        episodeNumber = sp[1].toUpperCase() === "SP" ? "SP" : sp[1].toUpperCase();
        confidence = "low";
        titlePart = base.replace(sp[0], " ");
      }
    }
  }

  // Thumbnail hint bo sung: filename co _cover/_thumbnail ngay sau so tap => van la thumb cua tap do
  // (episodeNumber da tach o tren neu co pattern; rieng "01_cover" dang so o giua)
  if (!episodeNumber) {
    const mid = base.match(/(\d{1,4}(?:\.\d+)?)[\s._-]*(cover|thumbnail|thumb|poster)\b/i);
    if (mid) {
      const num = parseFloat(mid[1]);
      if (!(Number.isInteger(num) && num >= 1900 && num <= 2099)) {
        episodeNumber = normalizeEpisodeNumber(mid[1]);
        confidence = "medium";
        titlePart = base.replace(mid[0], " ");
      }
    }
  }

  const seriesTitle = cleanTitle(titlePart) || cleanTitle(base);
  return {
    originalName: fileName,
    kind,
    extension,
    seriesTitle,
    season,
    episodeNumber,
    episodeSort: episodeSortOf(episodeNumber),
    thumbnailHint,
    confidence,
  };
}

// ---------------- Automatic matching ----------------

export interface ImportFileInput {
  name: string;
  size: number;
}

export type PairStatus =
  | "MATCHED"
  | "MISSING_THUMBNAIL"
  | "MISSING_VIDEO"
  | "DUPLICATE_VIDEO"
  | "DUPLICATE_THUMBNAIL"
  | "UNPARSED"
  | "IGNORED";

export interface PairedEpisode {
  seriesTitle: string;
  season: number;
  episodeNumber: string | null;
  episodeSort: number;
  video: ImportFileInput | null;
  thumbnail: ImportFileInput | null;
  status: PairStatus;
  confidence: ParsedFilename["confidence"];
  /** Ambigous/duplicate can nguoi dung xem lai. */
  needsReview: boolean;
  notes: string[];
}

export interface PairResult {
  episodes: PairedEpisode[];
  /** Anh bia bo phim (khong so tap) de goi y lam cover */
  seriesCoverCandidates: ImportFileInput[];
  ignored: ImportFileInput[];
}

export function pairFiles(files: ImportFileInput[]): PairResult {
  interface Group {
    key: string;
    seriesTitle: string;
    season: number;
    episodeNumber: string | null;
    episodeSort: number;
    videos: ImportFileInput[];
    thumbs: ImportFileInput[];
    confidence: ParsedFilename["confidence"];
  }
  const groups = new Map<string, Group>();
  const seriesCoverCandidates: ImportFileInput[] = [];
  const ignored: ImportFileInput[] = [];

  for (const f of files) {
    const p = parseFilename(f.name);
    if (p.kind === "other") { ignored.push(f); continue; }
    if (p.episodeNumber === null) {
      if (p.kind === "image") seriesCoverCandidates.push(f);
      else ignored.push(f);
      continue;
    }
    const epKey = p.episodeNumber.toUpperCase();
    const key = `${seriesKeyOf(p.seriesTitle)}|s${p.season}|e${epKey}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        seriesTitle: p.seriesTitle,
        season: p.season,
        episodeNumber: p.episodeNumber,
        episodeSort: p.episodeSort,
        videos: [],
        thumbs: [],
        confidence: p.confidence,
      };
      groups.set(key, g);
    }
    // Confidence thap dan theo file yeu nhat trong nhom
    const rank = { high: 3, medium: 2, low: 1, none: 0 } as const;
    if (rank[p.confidence] < rank[g.confidence]) g.confidence = p.confidence;
    if (p.kind === "video") g.videos.push(f);
    else g.thumbs.push(f);
  }

  const episodes: PairedEpisode[] = [];
  for (const g of groups.values()) {
    const byName = (a: ImportFileInput, b: ImportFileInput) => a.name.localeCompare(b.name);
    g.videos.sort(byName);
    g.thumbs.sort(byName);
    const notes: string[] = [];
    let status: PairStatus;
    if (g.videos.length > 1) status = "DUPLICATE_VIDEO";
    else if (g.thumbs.length > 1) status = "DUPLICATE_THUMBNAIL";
    else if (g.videos.length === 0) status = "MISSING_VIDEO";
    else if (g.thumbs.length === 0) status = "MISSING_THUMBNAIL";
    else status = "MATCHED";
    if (g.videos.length > 1) notes.push(`${g.videos.length} video cung so tap — chi file dau duoc chon, can kiem tra`);
    if (g.thumbs.length > 1) notes.push(`${g.thumbs.length} thumbnail cung so tap — chi file dau duoc chon, can kiem tra`);
    if (g.confidence === "low") notes.push("Nhan dien tap dac biet/chua chac chan — can review");
    episodes.push({
      seriesTitle: g.seriesTitle,
      season: g.season,
      episodeNumber: g.episodeNumber,
      episodeSort: g.episodeSort,
      video: g.videos[0] ?? null,
      thumbnail: g.thumbs[0] ?? null,
      status,
      confidence: g.confidence,
      needsReview: status !== "MATCHED" || g.confidence !== "high",
      notes,
    });
  }

  episodes.sort((a, b) => a.season - b.season || a.episodeSort - b.episodeSort || a.seriesTitle.localeCompare(b.seriesTitle));
  return { episodes, seriesCoverCandidates, ignored };
}
