// =============================================================
// Cinema — Compression profiles + content-aware tham so encoding
// (PURE — dung chung cho worker va UI preview, unit test duoc)
//
// Nguyen tac:
// - Khong bao gio upscale: scale chi giam xuong theo maxHeight.
// - CRF dieu chinh theo do phuc tap noi dung uoc tinh tu probe
//   (bits-per-pixel): canh chuyen dong nhieu -> CRF thap hon (chat hon),
//   canh tinh -> CRF cao hon (nho hon). Bien gioi han theo profile.
// - AV1 (SVT-AV1) + Opus mac dinh; profile "compat" dung H.264+AAC
//   trong MP4 cho Safari/iOS cu khi can.
// =============================================================

export type CompressionProfileKey = "high" | "balanced" | "saver" | "ultra" | "compat";

export interface CompressionProfile {
  key: CompressionProfileKey;
  label: string;
  description: string;
  maxHeight: number;
  crf: number;
  preset: string;
  videoCodec: string; // ffmpeg encoder name
  audioCodec: string;
  audioBitrateKbps: number;
  container: "webm" | "mp4";
  mimeType: string;
  crfMin: number;
  crfMax: number;
}

export const COMPRESSION_PROFILES: Record<CompressionProfileKey, CompressionProfile> = {
  high: {
    key: "high",
    label: "High Quality",
    description: "Tối đa 1080p, AV1 10-bit, ưu tiên chất lượng hình ảnh",
    maxHeight: 1080,
    crf: 30,
    preset: "6",
    videoCodec: "libsvtav1",
    audioCodec: "libopus",
    audioBitrateKbps: 128,
    container: "webm",
    mimeType: "video/webm",
    crfMin: 24,
    crfMax: 36,
  },
  balanced: {
    key: "balanced",
    label: "Balanced",
    description: "Tối đa 720p, AV1 — cân bằng chất lượng và dung lượng",
    maxHeight: 720,
    crf: 34,
    preset: "7",
    videoCodec: "libsvtav1",
    audioCodec: "libopus",
    audioBitrateKbps: 96,
    container: "webm",
    mimeType: "video/webm",
    crfMin: 28,
    crfMax: 40,
  },
  saver: {
    key: "saver",
    label: "Storage Saver",
    description: "Tối đa 480p, AV1 — ưu tiên dung lượng",
    maxHeight: 480,
    crf: 40,
    preset: "8",
    videoCodec: "libsvtav1",
    audioCodec: "libopus",
    audioBitrateKbps: 64,
    container: "webm",
    mimeType: "video/webm",
    crfMin: 34,
    crfMax: 46,
  },
  ultra: {
    key: "ultra",
    label: "Ultra Saver",
    description: "Tối đa 360p, AV1 — nhỏ nhất có thể chấp nhận",
    maxHeight: 360,
    crf: 46,
    preset: "9",
    videoCodec: "libsvtav1",
    audioCodec: "libopus",
    audioBitrateKbps: 48,
    container: "webm",
    mimeType: "video/webm",
    crfMin: 40,
    crfMax: 51,
  },
  compat: {
    key: "compat",
    label: "Tương thích tối đa (H.264)",
    description: "MP4 H.264 + AAC cho Safari/iOS cũ — dung lượng lớn hơn AV1",
    maxHeight: 1080,
    crf: 23,
    preset: "medium",
    videoCodec: "libx264",
    audioCodec: "aac",
    audioBitrateKbps: 128,
    container: "mp4",
    mimeType: "video/mp4",
    crfMin: 18,
    crfMax: 28,
  },
};

export const PROFILE_KEYS = Object.keys(COMPRESSION_PROFILES) as CompressionProfileKey[];

export function resolveProfile(key: string | null | undefined): CompressionProfile {
  if (key && (PROFILE_KEYS as string[]).includes(key)) {
    return COMPRESSION_PROFILES[key as CompressionProfileKey];
  }
  return COMPRESSION_PROFILES.balanced;
}

export interface ProbeInfo {
  width: number;
  height: number;
  fps: number;
  bitrateBps: number;
  durationSec: number;
  fileSize: number;
}

export interface ResolvedEncodeParams {
  profile: CompressionProfile;
  crf: number;
  /** Kich thuoc xuat sau scale (chan so — yeu cau AV1/H264), khong vuot nguoc. */
  outWidth: number;
  outHeight: number;
  scaled: boolean;
  /** Uoc luong do phuc tap: bits per pixel cua nguon (sau khi xuong) */
  bitsPerPixel: number;
  complexity: "low" | "medium" | "high";
}

function evenDim(v: number): number {
  return Math.max(2, Math.round(v / 2) * 2);
}

/**
 * Content-aware: tinh bits-per-pixel cua nguon o resolution dich de phan loai
 * do phuc tap, tu do dich CRF trong dai [crfMin, crfMax] cua profile.
 * - Phuc tap cao (nhieu chuyen dong/nhieu chi tiet): CRF giam (giu chat hon).
 * - Phuc tap thap (canh tinh, anime it nhieu): CRF tang (nho hon).
 */
export function resolveEncodeParams(profileKey: string | null | undefined, probe: ProbeInfo): ResolvedEncodeParams {
  const profile = resolveProfile(profileKey);
  const srcW = Math.max(0, probe.width || 0);
  const srcH = Math.max(0, probe.height || 0);

  let outWidth = srcW;
  let outHeight = srcH;
  let scaled = false;
  if (srcH > profile.maxHeight && srcH > 0 && srcW > 0) {
    const scale = profile.maxHeight / srcH;
    outWidth = evenDim(srcW * scale);
    outHeight = evenDim(profile.maxHeight);
    scaled = true;
  } else if (srcW > 0 && srcH > 0) {
    outWidth = evenDim(srcW);
    outHeight = evenDim(srcH);
  }

  const fps = probe.fps > 0 ? probe.fps : 24;
  const pixels = Math.max(1, outWidth * outHeight);
  const bitsPerPixel = probe.bitrateBps > 0 ? probe.bitrateBps / (pixels * fps) : 0.1;

  let complexity: ResolvedEncodeParams["complexity"];
  let crfDelta: number;
  if (bitsPerPixel >= 0.18) { complexity = "high"; crfDelta = -3; }
  else if (bitsPerPixel <= 0.06) { complexity = "low"; crfDelta = +3; }
  else { complexity = "medium"; crfDelta = 0; }

  const crf = Math.min(profile.crfMax, Math.max(profile.crfMin, profile.crf + crfDelta));
  return { profile, crf, outWidth, outHeight, scaled, bitsPerPixel, complexity };
}

/** Uoc tinh dung luong dau ra (bytes) tu bitrate muc tieu — chi de preview, khong phai cam ket. */
export function estimateOutputBytes(params: ResolvedEncodeParams, durationSec: number): number {
  // He so thuc nghiem AV1/Opus: bytes ≈ (bpp_muc_tieu * pixels * fps + audioBps) * duration / 8
  // bpp muc tieu suy tu CRF: CRF thap -> bpp cao hon (ham don gian, chi mang tinh uoc luong preview)
  const bppTarget = params.profile.videoCodec === "libx264" ? Math.max(0.02, 0.35 - params.crf * 0.012) : Math.max(0.015, 0.28 - params.crf * 0.009);
  const videoBps = bppTarget * params.outWidth * params.outHeight * 24;
  const audioBps = params.profile.audioBitrateKbps * 1000;
  return Math.round(((videoBps + audioBps) * Math.max(0, durationSec)) / 8);
}
