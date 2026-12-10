// GET/PATCH /api/storage/settings — chien luoc phan phoi toan cuc (app_config)
import { NextRequest, NextResponse } from "next/server";
import { ok, parseBody, requireAdmin, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { storageStrategyUpdateSchema } from "@/schemas/storage";
import { getDbModeStatus, getStrategy, setStrategy } from "@/lib/storage/registry";
import { hitRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  const [strategy, dbStatus] = await Promise.all([getStrategy(), getDbModeStatus()]);
  return ok({ strategy, dbMode: dbStatus.dbMode });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;

export const PATCH = withErrorHandling(async (req: NextRequest) => {
  const user = await requireAdminMutation(req);
  const rl = await hitRateLimit(`storage-admin:${user.id}`, RATE_LIMITS.storageAdmin.limit, RATE_LIMITS.storageAdmin.windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Quá nhiều thao tác quản lý lưu trữ, vui lòng thử lại sau.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }
  const { strategy } = await parseBody(req, storageStrategyUpdateSchema);
  await setStrategy(strategy);
  return ok({ strategy });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
