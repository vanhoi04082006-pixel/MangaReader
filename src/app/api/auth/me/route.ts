// GET /api/auth/me — thong tin user hien tai (identity endpoint)
import { NextRequest, NextResponse } from "next/server";
import { ok, requireUser, withErrorHandling } from "@/lib/api";
import { getEnv, isAdminUser } from "@/lib/env";
import { getTotalThresholdBytes } from "@/lib/storage/manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await requireUser(req);
  const env = getEnv();
  return ok({
    user,
    provider: env.authProvider,
    isAdmin: isAdminUser(user),
    // Tong nguong chan upload cua cac kho dang bat (multi-storage)
    quotaBytes: await getTotalThresholdBytes(),
  });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
