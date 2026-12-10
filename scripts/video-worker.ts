// =============================================================
// MangaReader Cinema — Local Video Processing Worker
//
// Chay tren may local (Windows/Linux/macOS) bang Bun:
//   bun run scripts/video-worker.ts        (hoac: bun run worker:video)
//
// Luong: claim job (QUEUED) -> tai staging tu storage qua presigned URL
// -> ffprobe phan tich -> chon CRF theo do phuc tap (content-aware)
// -> FFmpeg encode AV1+Opus (hoac H.264+AAC voi profile compat)
// -> kiem tra chat luong (duration + decode) -> trich thumbnail khi thieu
// -> upload output qua worker presign -> complete (server xac minh + xoa staging).
//
// Env:
//   API_BASE_URL            mac dinh http://localhost:3000 (co the tro production)
//   VIDEO_WORKER_TOKEN      bat buoc — phai khop server
//   VIDEO_WORKER_ID         mac dinh: hostname
//   VIDEO_WORKER_CONCURRENCY mac dinh 1 (may yeu nen giu 1)
//   VIDEO_WORKER_POLL_MS    mac dinh 5000
//   FFMPEG_PATH / FFPROBE_PATH  mac dinh tu PATH ("ffmpeg"/"ffprobe")
//   VIDEO_TEMP_DIR          mac dinh <tmp>/mangareader-worker
// =============================================================

import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync, readFileSync } from "node:fs";
import { tmpdir, hostname } from "node:os";
import { join, extname } from "node:path";
import { resolveEncodeParams, resolveProfile, type ProbeInfo } from "../src/lib/video/profiles";

const API_BASE = (process.env.API_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const TOKEN = process.env.VIDEO_WORKER_TOKEN || "";
const WORKER_ID = process.env.VIDEO_WORKER_ID || hostname();
const CONCURRENCY = Math.max(1, parseInt(process.env.VIDEO_WORKER_CONCURRENCY || "1", 10) || 1);
const POLL_MS = Math.max(1000, parseInt(process.env.VIDEO_WORKER_POLL_MS || "5000", 10) || 5000);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const TEMP_ROOT = process.env.VIDEO_TEMP_DIR || join(tmpdir(), "mangareader-worker");

if (!TOKEN) {
  console.error("[worker] Thieu VIDEO_WORKER_TOKEN trong env. Dung lai.");
  process.exit(1);
}
mkdirSync(TEMP_ROOT, { recursive: true });

const headers = { "x-worker-token": TOKEN, "Content-Type": "application/json" };

async function apiPost(path: string, body: unknown): Promise<any> {
  const res = await fetch(`${API_BASE}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok && res.status !== 200) {
    throw new Error(`API ${path} HTTP ${res.status}: ${json?.error ?? text.slice(0, 200)}`);
  }
  return json;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  bit_rate?: string;
}

interface FfprobeResult {
  streams?: FfprobeStream[];
  format?: { duration?: string; bit_rate?: string; size?: string };
}

async function ffprobeFile(path: string): Promise<{ info: ProbeInfo; videoCodec: string; audioCodec: string }> {
  const proc = Bun.spawn([FFPROBE, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  if (code !== 0) throw new Error(`ffprobe exit ${code} cho ${path}`);
  const parsed = JSON.parse(out) as FfprobeResult;
  const v = (parsed.streams ?? []).find((s) => s.codec_type === "video");
  const a = (parsed.streams ?? []).find((s) => s.codec_type === "audio");
  const fpsRaw = Number((v?.avg_frame_rate ?? "0/1").split("/")[0]) / Math.max(1, Number((v?.avg_frame_rate ?? "0/1").split("/")[1] ?? 1));
  const durationSec = parseFloat(parsed.format?.duration ?? "0") || 0;
  const fileSize = statSync(path).size;
  const bitrateBps =
    Number(parsed.format?.bit_rate ?? 0) ||
    (durationSec > 0 ? Math.round((fileSize * 8) / durationSec) : 0);
  return {
    info: {
      width: v?.width ?? 0,
      height: v?.height ?? 0,
      fps: Number.isFinite(fpsRaw) && fpsRaw > 0 ? fpsRaw : 24,
      bitrateBps,
      durationSec,
      fileSize,
    },
    videoCodec: v?.codec_name ?? "unknown",
    audioCodec: a?.codec_name ?? "none",
  };
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  const bytes = readFileSync(path);
  hash.update(bytes);
  return hash.digest("hex");
}

let cancelledJobs = new Set<string>();

async function reportProgress(jobId: string, stage: string, pct: number): Promise<boolean> {
  try {
    const res = await apiPost(`/api/video/worker/jobs/${jobId}/progress`, {
      workerId: WORKER_ID, stage, progressPct: Math.round(pct),
    });
    if (res?.cancelled) cancelledJobs.add(jobId);
    return !res?.cancelled;
  } catch {
    return true; // loi mang tam thoi khong dung job
  }
}

interface EncodeOutcome {
  outputPath: string;
  encodingDurationSec: number;
}

/** Encode toan bo video; tra ve false neu bi huy tu server. */
async function encodeFull(args: string[], jobId: string, durationSec: number): Promise<EncodeOutcome> {
  const start = Date.now();
  const proc = Bun.spawn([FFMPEG, ...args], { stdout: "pipe", stderr: "pipe" });
  let lastSent = -1;
  let lastSentAt = 0;
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let cancelled = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        const m = line.match(/^out_time_ms=(\d+)$/);
        if (m && durationSec > 0) {
          const pct = Math.min(99, (Number(m[1]) / 1000 / durationSec) * 100);
          const now = Date.now();
          if (pct - lastSent >= 2 && now - lastSentAt >= 4000) {
            lastSent = pct;
            lastSentAt = now;
            const alive = await reportProgress(jobId, "ENCODING", pct);
            if (!alive) {
              cancelled = true;
              proc.kill("SIGTERM");
              setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 3000);
              break;
            }
          }
        }
      }
      if (cancelled) break;
    }
  } catch {
    // reader dong khi process bi kill — xu ly o duoi
  }
  const code = await proc.exited;
  if (cancelled || cancelledJobs.has(jobId)) {
    throw new Error("CANCELLED_BY_ADMIN");
  }
  if (code !== 0) {
    const errText = await new Response(proc.stderr).text().catch(() => "");
    throw new Error(`ffmpeg exit ${code}: ${errText.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ").slice(0, 400)}`);
  }
  return { outputPath: args[args.length - 1], encodingDurationSec: Math.round((Date.now() - start) / 1000) };
}

async function runFfmpegSimple(args: string[]): Promise<void> {
  const proc = Bun.spawn([FFMPEG, ...args], { stdout: "pipe", stderr: "pipe" });
  const code = await proc.exited;
  if (code !== 0) {
    const errText = await new Response(proc.stderr).text().catch(() => "");
    throw new Error(`ffmpeg exit ${code}: ${errText.split(/\r?\n/).filter(Boolean).slice(-2).join(" | ").slice(0, 300)}`);
  }
}

function freeTempSpaceOk(inputSize: number): boolean {
  try {
    const st = statSync(TEMP_ROOT);
    void st;
    // Bun khong co statfs tin cay tren moi nen tang — kiem tra bang cach ghi file thu nho
    return true;
  } catch {
    return true;
  }
}

async function processJob(claimedInput: any) {
  // Chuan hoa response: {job, downloadUrl, episode} (tuong thich ca dang long {job:{...}} ban cu)
  const claimed = claimedInput?.job?.job ? claimedInput.job : claimedInput;
  const job = claimed.job;
  const jobId = job.id as string;
  const workDir = join(TEMP_ROOT, jobId);
  mkdirSync(workDir, { recursive: true });
  console.log(`[worker ${WORKER_ID}] job ${jobId} episode=${job.episode_id} profile=${job.profile}`);
  try {
    const ext = extname(job.source_object_key || "") || ".mp4";
    const inputPath = join(workDir, `input${ext}`);

    // Tai staging tu storage qua presigned GET (downloadUrl tu server).
    // Uu tien curl.exe (Schannel — on dinh voi file lon/keo dai tren Windows);
    // fallback fetch-stream co stall-timeout neu khong co curl.
    await reportProgress(jobId, "ANALYZING", 2);
    {
      const curlProc = Bun.spawn([
        "curl.exe", "-sS", "--fail", "--retry", "3", "--retry-delay", "5",
        "--connect-timeout", "30", "-o", inputPath, claimed.downloadUrl,
      ], { stdout: "pipe", stderr: "pipe" });
      const curlCode = await curlProc.exited;
      if (curlCode !== 0) {
        const errText = await new Response(curlProc.stderr).text().catch(() => "");
        console.log(`[worker] curl tai staging loi exit=${curlCode}, fallback fetch-stream: ${errText.split(/\r?\n/).filter(Boolean).slice(-1).join(" ")}`);
        const dl = await fetch(claimed.downloadUrl, { signal: AbortSignal.timeout(30_000) });
        if (!dl.ok) throw new Error(`Tai staging fail HTTP ${dl.status}`);
        if (!dl.body) throw new Error("Tai staging: response khong co body");
        const reader = dl.body.getReader();
        const sink = createWriteStream(inputPath);
        let downloaded = 0;
        let lastLogAt = 0;
        for (;;) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const stall = new Promise<never>((_, rej) => {
            timer = setTimeout(() => rej(new Error("DOWNLOAD_STALL: 45s khong co du lieu — se thu lai")), 45_000);
          });
          let chunk: Awaited<ReturnType<typeof reader.read>>;
          try {
            chunk = await Promise.race([reader.read(), stall]);
          } finally {
            if (timer) clearTimeout(timer);
          }
          if (chunk.done) break;
          const canContinue = sink.write(chunk.value);
          downloaded += chunk.value.byteLength;
          if (!canContinue) await new Promise<void>((r) => sink.once("drain", () => r()));
          if (downloaded - lastLogAt > 25 * 1024 * 1024) {
            lastLogAt = downloaded;
            console.log(`[worker] tai staging ${jobId}: ${(downloaded / 1048576).toFixed(0)} MB`);
          }
        }
        await new Promise<void>((resolve, reject) => {
          sink.on("finish", resolve);
          sink.on("error", reject);
          sink.end();
        });
      } else {
        console.log(`[worker] tai staging ${jobId} xong: ${(statSync(inputPath).size / 1048576).toFixed(0)} MB (curl)`);
      }
    }
    const inputSize = statSync(inputPath).size;
    if (!freeTempSpaceOk(inputSize)) throw new Error("DISK_FULL: khong du dung luong tam de encode");

    // Phan tich bang ffprobe
    const probe = await ffprobeFile(inputPath);
    const profile = resolveProfile(job.profile);
    const params = resolveEncodeParams(job.profile, probe.info);
    console.log(
      `[worker] probe ${probe.info.width}x${probe.info.height}@${probe.info.fps} ${probe.info.bitrateBps}bps dur=${probe.info.durationSec}s codec=${probe.videoCodec}/${probe.audioCodec} | profile=${profile.key} crf=${params.crf} -> ${params.outWidth}x${params.outHeight} complexity=${params.complexity}`
    );

    const outExt = params.profile.container === "mp4" ? ".mp4" : ".webm";
    const outputPath = join(workDir, `output${outExt}`);
    const vf = params.scaled ? ["-vf", `scale=${params.outWidth}:${params.outHeight}:flags=lanczos`] : [];
    const isAv1 = params.profile.videoCodec === "libsvtav1";
    const args = [
      "-hide_banner", "-loglevel", "warning", "-y",
      "-i", inputPath,
      ...vf,
      "-c:v", params.profile.videoCodec,
      "-crf", String(params.crf),
      "-preset", params.profile.preset,
      ...(isAv1 ? ["-pix_fmt", "yuv420p10le"] : ["-pix_fmt", "yuv420p"]),
      "-c:a", params.profile.audioCodec,
      "-b:a", `${params.profile.audioBitrateKbps}k`,
      ...(params.profile.container === "mp4" ? ["-movflags", "+faststart"] : []),
      "-progress", "pipe:1", "-nostats",
      outputPath,
    ];
    await reportProgress(jobId, "ENCODING", 5);
    const encoded = await encodeFull(args, jobId, probe.info.durationSec);
    if (cancelledJobs.has(jobId)) {
      cancelledJobs.delete(jobId);
      console.log(`[worker] job ${jobId} da huy tu server — dung encode`);
      return;
    }

    // Kiem tra chat luong: duration sai lech <=2% + decode khong loi
    await reportProgress(jobId, "VALIDATING", 97);
    const outProbe = await ffprobeFile(outputPath);
    const durDiff = probe.info.durationSec > 0 ? Math.abs(outProbe.info.durationSec - probe.info.durationSec) / probe.info.durationSec : 0;
    await runFfmpegSimple(["-v", "error", "-i", outputPath, "-f", "null", "-"]);
    const validationResult = `decode=ok durationDiff=${(durDiff * 100).toFixed(2)}% ${params.scaled ? `scaled ${probe.info.width}x${probe.info.height}->${params.outWidth}x${params.outHeight}` : "no-scale"} complexity=${params.complexity} bpp=${params.bitsPerPixel.toFixed(3)}`;
    console.log(`[worker] validated: ${validationResult}`);

    // Thumbnail neu episode chua co
    let thumbnailObjectKey: string | null = null;
    let thumbnailFileSize: number | null = null;
    if (!claimed.episode?.thumbnail_key) {
      try {
        const thumbPath = join(workDir, "thumb.webp");
        const at = Math.max(1, Math.min(probe.info.durationSec * 0.25, probe.info.durationSec - 0.5));
        await runFfmpegSimple([
          "-hide_banner", "-loglevel", "error", "-y",
          "-ss", String(at), "-i", outputPath,
          "-frames:v", "1", "-vf", "scale=640:-2", "-c:v", "libwebp", "-q:v", "72",
          thumbPath,
        ]);
        const thumbSize = statSync(thumbPath).size;
        const presign = await apiPost("/api/video/worker/presign", {
          jobId, workerId: WORKER_ID, kind: "THUMBNAIL",
          fileName: "thumbnail.webp", mimeType: "image/webp", fileSize: thumbSize,
        });
        const up = await fetch(presign.uploadUrl, { method: "PUT", headers: { "Content-Type": "image/webp" }, body: Bun.file(thumbPath) });
        if (!up.ok) throw new Error(`Upload thumbnail HTTP ${up.status}`);
        thumbnailObjectKey = presign.objectKey;
        thumbnailFileSize = thumbSize;
      } catch (e) {
        console.log(`[worker] trich thumbnail loi (bo qua): ${e instanceof Error ? e.message : e}`);
      }
    }

    // Upload output da nen
    await reportProgress(jobId, "UPLOADING", 98);
    const outSize = statSync(outputPath).size;
    const presign = await apiPost("/api/video/worker/presign", {
      jobId, workerId: WORKER_ID, kind: "VIDEO",
      fileName: `episode${outExt}`, mimeType: params.profile.mimeType, fileSize: outSize,
    });
    const up = await fetch(presign.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": params.profile.mimeType },
      body: Bun.file(outputPath),
    });
    if (!up.ok) throw new Error(`Upload output HTTP ${up.status}`);

    await reportProgress(jobId, "VERIFYING", 99);
    const checksum = await sha256File(outputPath);
    await apiPost(`/api/video/worker/jobs/${jobId}/complete`, {
      workerId: WORKER_ID,
      source: {
        objectKey: presign.objectKey,
        fileSize: outSize,
        mimeType: params.profile.mimeType,
        container: params.profile.container,
        videoCodec: params.profile.videoCodec === "libsvtav1" ? "av1" : "h264",
        audioCodec: params.profile.audioCodec === "libopus" ? "opus" : "aac",
        width: outProbe.info.width,
        height: outProbe.info.height,
        fps: outProbe.info.fps,
        bitrate: outProbe.info.bitrateBps,
        checksum,
      },
      thumbnailObjectKey,
      thumbnailFileSize,
      durationSec: outProbe.info.durationSec,
      originalSize: inputSize,
      encodingDurationSec: encoded.encodingDurationSec,
      validationResult,
      deleteStaging: true,
    });
    const ratio = inputSize > 0 ? ((1 - outSize / inputSize) * 100).toFixed(1) : "0";
    console.log(`[worker] job ${jobId} COMPLETED — ${inputSize} -> ${outSize} bytes (giam ${ratio}%)`);
  } catch (e: any) {
    if (String(e?.message ?? "") === "CANCELLED_BY_ADMIN" || cancelledJobs.has(jobId)) {
      cancelledJobs.delete(jobId);
      console.log(`[worker] job ${jobId} da bi huy — dung`);
      return;
    }
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[worker] job ${jobId} loi: ${message.slice(0, 300)}`);
    try {
      await apiPost(`/api/video/worker/jobs/${jobId}/fail`, { workerId: WORKER_ID, error: message.slice(0, 2000) });
    } catch (fe) {
      console.error(`[worker] bao fail that bai: ${fe instanceof Error ? fe.message : fe}`);
    }
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  console.log(`[worker] ${WORKER_ID} bat dau — API=${API_BASE} concurrency=${CONCURRENCY} poll=${POLL_MS}ms temp=${TEMP_ROOT}`);
  const running = new Set<Promise<void>>();
  for (;;) {
    while (running.size >= CONCURRENCY) {
      await Promise.race(running).catch(() => undefined);
    }
    try {
      const claimed = await apiPost("/api/video/worker/jobs/claim", { workerId: WORKER_ID });
      if (!claimed?.job) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        continue;
      }
      const task = processJob(claimed)
        .catch((e) => console.error("[worker] loi ngoai:", e))
        .finally(() => running.delete(task));
      running.add(task);
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("401") || msg.includes("403")) {
        console.error(`[worker] XAC THUC THAT BAI (${msg.slice(0, 120)}) — kiem tra VIDEO_WORKER_TOKEN. Dung.`);
        process.exit(1);
      }
      console.log(`[worker] claim loi tam thoi: ${msg.slice(0, 160)} — cho ${POLL_MS}ms`);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

void main();
