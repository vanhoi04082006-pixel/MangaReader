// GET /api/storage/operations — nhat ky thao tac storage gan day (sync/migration...)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, parseQuery, requireAdmin, withErrorHandling } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { getDbModeStatus } from "@/lib/storage/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  type: z.string().max(64).optional(),
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  await requireAdmin(req);
  const { limit, type } = parseQuery(req, querySchema);
  const dbStatus = await getDbModeStatus();
  if (!dbStatus.providersTable) {
    return ok({ items: [], dbMode: false });
  }
  let q = supabase
    .from("storage_operations")
    .select(
      "id, type, status, source_provider_id, dest_provider_id, total_count, completed_count, failed_count, total_bytes, transferred_bytes, retry_count, started_at, completed_at, created_at, error_details"
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (type) q = q.eq("type", type);
  const { data, error } = await q;
  if (error) throw new Error(`Đọc nhật ký thất bại: ${error.message}`);
  return ok({
    dbMode: true,
    items: (data ?? []).map((r: any) => ({
      id: r.id,
      type: r.type,
      status: r.status,
      sourceProviderId: r.source_provider_id,
      destProviderId: r.dest_provider_id,
      totalCount: Number(r.total_count ?? 0),
      completedCount: Number(r.completed_count ?? 0),
      failedCount: Number(r.failed_count ?? 0),
      totalBytes: Number(r.total_bytes ?? 0),
      transferredBytes: Number(r.transferred_bytes ?? 0),
      retryCount: Number(r.retry_count ?? 0),
      startedAt: r.started_at,
      completedAt: r.completed_at,
      createdAt: r.created_at,
      errorDetails: typeof r.error_details === "string" ? r.error_details.slice(0, 2000) : null,
    })),
  });
}) as unknown as (req: NextRequest) => Promise<NextResponse>;
