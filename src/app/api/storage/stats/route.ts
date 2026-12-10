// GET /api/storage/stats — thong ke dung luong chi tiet
// quotaBytes = tong nguong chan upload cua cac kho dang bat
// (multi-storage; khong con con so 100GB hardcode).
import { NextRequest, NextResponse } from "next/server";
import { ok, requireAdmin, withErrorHandling } from "@/lib/api";
import { getStorageStats } from "@/services/storage-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (_req: NextRequest) => {
  await requireAdmin(_req);
  const stats = await getStorageStats();
  return ok(stats);
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
