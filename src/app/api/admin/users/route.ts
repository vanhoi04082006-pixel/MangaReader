// GET /api/admin/users — danh sach tai khoan (admin)
import { NextRequest, NextResponse } from "next/server";
import { ok, requireAdmin, withErrorHandling } from "@/lib/api";
import { listAccounts } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  return ok({ items: await listAccounts() });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
