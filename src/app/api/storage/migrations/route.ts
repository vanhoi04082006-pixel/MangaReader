// GET/POST /api/storage/migrations — danh sach job di chuyen + tao job (hoac dry-run plan)
import { NextRequest, NextResponse } from "next/server";
import { ok, fail, parseBody, requireAdmin, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { storageMigrationCreateSchema } from "@/schemas/storage";
import {
  createMigration,
  listMigrations,
  migrationToDto as toDto,
  planMigration,
} from "@/lib/storage/migration";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  const ops = await listMigrations(20);
  return ok({ items: ops.map(toDto) });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

export const POST = withErrorHandling(async (req: NextRequest) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-admin:${user.id}`, RATE_LIMITS.storageAdmin.limit, RATE_LIMITS.storageAdmin.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác quản lý lưu trữ, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  const input = await parseBody(req, storageMigrationCreateSchema);

  if (input.dryRun) {
    const plan = await planMigration({
      sourceProviderId: input.sourceProviderId,
      destProviderId: input.destProviderId,
      mangaId: input.mangaId ?? undefined,
      objectKeys: input.objectKeys,
    });
    return ok({
      dryRun: true,
      sourceProviderId: plan.source.id,
      destProviderId: plan.dest.id,
      sourceCode: plan.source.code,
      destCode: plan.dest.code,
      totalCount: plan.candidates.length,
      totalBytes: plan.totalBytes,
      alreadyAtDest: plan.alreadyAtDest,
      deleteSource: input.deleteSource,
      sampleKeys: plan.candidates.slice(0, 10).map((c) => c.key),
    });
  }

  const op = await createMigration({
    sourceProviderId: input.sourceProviderId,
    destProviderId: input.destProviderId,
    mangaId: input.mangaId ?? undefined,
    objectKeys: input.objectKeys,
    deleteSource: input.deleteSource,
    dryRun: false,
    actor: user.id,
  });
  return ok({ migration: toDto(op) }, { status: 201 });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
