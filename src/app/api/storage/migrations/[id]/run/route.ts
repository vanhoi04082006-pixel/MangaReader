// POST /api/storage/migrations/:id/run — xu ly 1 batch (client poll roi goi tiep)
// Neu job co deleteSource=true -> bat buoc destructive guard (xoa object nguon).
import { NextRequest, NextResponse } from "next/server";
import {
  ok, parseBody, requireAdminMutation, requireAdminDestructive, withErrorHandling,
} from "@/lib/api";
import { storageMigrationRunSchema } from "@/schemas/storage";
import { getMigration, migrationToDto as migrationDto, runMigrationBatch } from "@/lib/storage/migration";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-admin:${user.id}`, RATE_LIMITS.storageAdmin.limit, RATE_LIMITS.storageAdmin.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác quản lý lưu trữ, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const { id } = await ctx.params;
  const existing = await getMigration(id);
  if (existing.deleteSource) {
    await requireAdminDestructive(req);
  }

  const input = await parseBody(req, storageMigrationRunSchema);
  const op = await runMigrationBatch(id, { batchSize: input.batchSize });
  return ok({ migration: migrationDto(op) });
});
