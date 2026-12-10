// =============================================================
// Multi-Storage — Zod schemas cho Admin API (provider CRUD,
// test-connection, migration). Credentials chi di mot chieu:
// client -> server (ma hoa truoc khi luu), khong bao gio tra ve.
// =============================================================

import { z } from "zod";
import { PROVIDER_TYPES, STORAGE_STRATEGIES } from "@/lib/storage/types";

const gbField = (label: string) =>
  z
    .number({ message: `${label} phải là số` })
    .finite()
    .positive(`${label} phải lớn hơn 0`)
    .max(1_000_000, `${label} vượt quá mức hợp lý`);

/** So bytes chinh xac (uu tien hon truong GB khi gui len) — dung cho cap free-tier thap phan dung 10^9. */
const bytesField = (label: string) =>
  z
    .number({ message: `${label} phải là số nguyên bytes` })
    .int(`${label} phải là số nguyên bytes`)
    .positive(`${label} phải lớn hơn 0`)
    .max(1_000_000_000_000_000, `${label} vượt quá mức hợp lý`);

export const storageProviderCreateSchema = z
  .object({
    name: z.string().trim().min(1, "Tên kho không được trống").max(80),
    providerType: z.enum(PROVIDER_TYPES, { message: "Loại provider không hợp lệ" }),
    bucket: z.string().trim().min(1, "Tên bucket không được trống").max(128),
    endpoint: z
      .string()
      .trim()
      .min(1, "Endpoint không được trống")
      .max(500)
      .url("Endpoint phải là URL hợp lệ (https://…)"),
    region: z.string().trim().max(64).optional().nullable(),
    accessKeyId: z.string().trim().min(1, "Access Key ID không được trống").max(512),
    secretAccessKey: z.string().min(1, "Secret Access Key không được trống").max(512),
    freeQuotaGb: gbField("Hạn mức miễn phí"),
    quotaGb: gbField("Hạn mức cấu hình"),
    thresholdGb: gbField("Ngưỡng ngừng upload"),
    // Bytes chinh xac (thap phan) —neu gui len thi thang khi tinh cap, ghi de GB o tren
    freeQuotaBytes: bytesField("Hạn mức miễn phí (bytes)").optional(),
    quotaBytes: bytesField("Hạn mức cấu hình (bytes)").optional(),
    thresholdBytes: bytesField("Ngưỡng ngừng upload (bytes)").optional(),
    priority: z.number().int().min(1).max(10000).default(100),
    enabled: z.boolean().default(true),
    readOnly: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.thresholdGb > v.quotaGb) {
      ctx.addIssue({
        code: "custom",
        path: ["thresholdGb"],
        message: "Ngưỡng ngừng upload phải nhỏ hơn hoặc bằng hạn mức cấu hình.",
      });
    }
  });

export const storageProviderUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    bucket: z.string().trim().min(1).max(128).optional(),
    endpoint: z.string().trim().max(500).url("Endpoint phải là URL hợp lệ").optional(),
    region: z.string().trim().max(64).optional().nullable(),
    freeQuotaGb: gbField("Hạn mức miễn phí").optional(),
    quotaGb: gbField("Hạn mức cấu hình").optional(),
    thresholdGb: gbField("Ngưỡng ngừng upload").optional(),
    freeQuotaBytes: bytesField("Hạn mức miễn phí (bytes)").optional(),
    quotaBytes: bytesField("Hạn mức cấu hình (bytes)").optional(),
    thresholdBytes: bytesField("Ngưỡng ngừng upload (bytes)").optional(),
    priority: z.number().int().min(1).max(10000).optional(),
    enabled: z.boolean().optional(),
    readOnly: z.boolean().optional(),
    // Rotate credentials: phai gui ca hai hoac khong gui (route kiem tra chéo).
    accessKeyId: z.string().trim().min(1).max(512).optional(),
    secretAccessKey: z.string().min(1).max(512).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.quotaGb !== undefined && v.thresholdGb !== undefined && v.thresholdGb > v.quotaGb) {
      ctx.addIssue({
        code: "custom",
        path: ["thresholdGb"],
        message: "Ngưỡng ngừng upload phải nhỏ hơn hoặc bằng hạn mức cấu hình.",
      });
    }
    if ((v.accessKeyId && !v.secretAccessKey) || (!v.accessKeyId && v.secretAccessKey)) {
      ctx.addIssue({
        code: "custom",
        path: ["accessKeyId"],
        message: "Rotate credentials cần cả Access Key ID và Secret Access Key.",
      });
    }
  });

export const storageTestConnectionSchema = z.object({
  providerType: z.enum(PROVIDER_TYPES),
  bucket: z.string().trim().min(1).max(128),
  endpoint: z.string().trim().min(1).max(500).url("Endpoint phải là URL hợp lệ (https://…)"),
  region: z.string().trim().max(64).optional().nullable(),
  accessKeyId: z.string().trim().min(1).max(512),
  secretAccessKey: z.string().min(1).max(512),
});

export const storageStrategyUpdateSchema = z.object({
  strategy: z.enum(STORAGE_STRATEGIES, { message: "Chiến lược phân phối không hợp lệ" }),
});

export const storageMigrationCreateSchema = z.object({
  sourceProviderId: z.string().trim().min(1).max(128),
  destProviderId: z.string().trim().min(1).max(128),
  mangaId: z.uuid("ID truyện không hợp lệ").optional().nullable(),
  objectKeys: z.array(z.string().min(1).max(500)).max(5000).optional(),
  deleteSource: z.boolean().default(false),
  dryRun: z.boolean().default(true),
});

export const storageMigrationRunSchema = z.object({
  batchSize: z.number().int().min(1).max(200).default(25),
});

export type StorageProviderCreateInput = z.infer<typeof storageProviderCreateSchema>;
export type StorageProviderUpdateInput = z.infer<typeof storageProviderUpdateSchema>;
export type StorageTestConnectionInput = z.infer<typeof storageTestConnectionSchema>;
