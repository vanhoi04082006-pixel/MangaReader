// =============================================================
// Cinema — Zod schemas cho Video API (series/episodes/genres/
// import/worker/progress). Chi admin duoc goi cac route quan tri;
// worker dung VIDEO_WORKER_TOKEN rieng.
// =============================================================

import { z } from "zod";
import { PROFILE_KEYS } from "@/lib/video/profiles";

const profileEnum = z.enum(PROFILE_KEYS as unknown as [string, ...string[]]);

export const videoGenreCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

export const videoSeriesCreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  alternativeTitles: z.string().trim().max(1000).optional().nullable(),
  description: z.string().trim().max(8000).optional().nullable(),
  bannerImageKey: z.string().max(500).optional().nullable(),
  releaseYear: z.number().int().min(1900).max(2100).optional().nullable(),
  status: z.enum(["ONGOING", "COMPLETED", "HIATUS", "DROPPED"]).default("ONGOING"),
  isPublished: z.boolean().default(false),
  genres: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
});

export const videoSeriesUpdateSchema = videoSeriesCreateSchema.partial();

export const videoEpisodeCreateSchema = z.object({
  episodeNumber: z.string().trim().min(1).max(50),
  seasonNumber: z.number().int().min(0).max(100).default(1),
  title: z.string().trim().max(300).optional().nullable(),
  description: z.string().trim().max(4000).optional().nullable(),
  isPublished: z.boolean().default(false),
});

export const videoEpisodeUpdateSchema = videoEpisodeCreateSchema.partial().extend({
  processingStatus: z
    .enum(["QUEUED", "ANALYZING", "ENCODING", "VALIDATING", "UPLOADING", "VERIFYING", "READY", "FAILED", "CANCELLED"])
    .optional(),
});

export const videoCoverFinalizeSchema = z.object({
  objectKey: z.string().min(1).max(500),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(100),
  fileSize: z.number().int().positive().max(100 * 1024 * 1024),
});

export const videoImportItemInputSchema = z.object({
  episodeNumber: z.string().trim().min(1).max(50),
  seasonNumber: z.number().int().min(0).max(100).default(1),
  title: z.string().trim().max(300).optional().nullable(),
  videoFilename: z.string().max(500).optional().nullable(),
  thumbnailFilename: z.string().max(500).optional().nullable(),
});

export const videoImportBatchCreateSchema = z.object({
  seriesId: z.uuid("ID bộ phim không hợp lệ"),
  profile: profileEnum.default("balanced"),
  items: z.array(videoImportItemInputSchema).min(1).max(2000),
});

export const videoItemUploadedSchema = z.object({
  stagingObjectKey: z.string().min(1).max(500),
  stagingFileSize: z.number().int().positive().max(2 * 1024 * 1024 * 1024),
  thumbnailObjectKey: z.string().max(500).optional().nullable(),
  thumbnailFileSize: z.number().int().positive().max(20 * 1024 * 1024).optional().nullable(),
  /** true = phat thang file goc (khong qua worker nen, khong tao job) */
  direct: z.boolean().default(false),
});

export const videoProgressSchema = z.object({
  seriesId: z.uuid(),
  episodeId: z.uuid(),
  positionSec: z.number().finite().min(0),
  durationSec: z.number().finite().min(0),
});

export const workerClaimSchema = z.object({
  workerId: z.string().trim().min(1).max(100),
});

export const workerProgressSchema = z.object({
  stage: z.enum(["ANALYZING", "ENCODING", "VALIDATING", "UPLOADING", "VERIFYING"]).optional(),
  progressPct: z.number().int().min(0).max(100).optional(),
});

export const workerPresignSchema = z.object({
  jobId: z.uuid(),
  workerId: z.string().trim().min(1).max(100),
  kind: z.enum(["VIDEO", "THUMBNAIL"]),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().min(1).max(100),
  fileSize: z.number().int().positive().max(2 * 1024 * 1024 * 1024),
});

export const workerCompleteSchema = z.object({
  workerId: z.string().trim().min(1).max(100),
  source: z.object({
    objectKey: z.string().min(1).max(500),
    fileSize: z.number().int().positive(),
    mimeType: z.string().min(1).max(100),
    container: z.string().max(20).optional().nullable(),
    videoCodec: z.string().max(50).optional().nullable(),
    audioCodec: z.string().max(50).optional().nullable(),
    width: z.number().int().min(0).optional().nullable(),
    height: z.number().int().min(0).optional().nullable(),
    fps: z.number().finite().min(0).optional().nullable(),
    bitrate: z.number().int().min(0).optional().nullable(),
    checksum: z.string().max(128).optional().nullable(),
  }),
  thumbnailObjectKey: z.string().max(500).optional().nullable(),
  thumbnailFileSize: z.number().int().positive().optional().nullable(),
  durationSec: z.number().finite().min(0).optional().nullable(),
  originalSize: z.number().int().min(0).optional().nullable(),
  encodingDurationSec: z.number().int().min(0).optional().nullable(),
  validationResult: z.string().max(2000).optional().nullable(),
  deleteStaging: z.boolean().default(true),
});

export const workerFailSchema = z.object({
  workerId: z.string().trim().min(1).max(100),
  error: z.string().trim().min(1).max(4000),
});

export type VideoSeriesCreateInput = z.infer<typeof videoSeriesCreateSchema>;
export type VideoSeriesUpdateInput = z.infer<typeof videoSeriesUpdateSchema>;
export type VideoEpisodeCreateInput = z.infer<typeof videoEpisodeCreateSchema>;
export type VideoEpisodeUpdateInput = z.infer<typeof videoEpisodeUpdateSchema>;
export type VideoImportBatchCreateInput = z.infer<typeof videoImportBatchCreateSchema>;
export type VideoProgressInput = z.infer<typeof videoProgressSchema>;
