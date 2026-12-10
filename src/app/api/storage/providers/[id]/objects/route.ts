// GET /api/storage/providers/:id/objects — duyet objects cua 1 kho (tu DB,
// khong list bucket de tranh ton request). Phan trang theo page/pageSize.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, fail, parseQuery, requireAdmin, withErrorHandling } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import {
  getDbModeStatus,
  getProviderByIdOrCode,
  listProviders,
  providerPrefixFor,
} from "@/lib/storage/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["PENDING", "CONFIRMED", "DELETE_PENDING"]).optional(),
  kind: z.enum(["PAGE", "COVER"]).optional(),
  search: z.string().max(200).optional(),
});

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdmin(req);
  const { id } = await ctx.params;
  const provider = await getProviderByIdOrCode(id);
  if (!provider) return fail("Không tìm thấy kho lưu trữ.", 404, "not_found");
  const { page, pageSize, status, kind, search } = parseQuery(req, querySchema);

  const dbStatus = await getDbModeStatus();
  let q = supabase
    .from("storage_objects")
    .select("object_key, kind, status, file_name, file_size, mime_type, created_at, confirmed_at", {
      count: "exact",
    })
    .order("created_at", { ascending: false });

  if (dbStatus.providerIdColumn && provider.source === "db") {
    q = q.eq("storage_provider_id", provider.id);
  } else {
    // Env fallback: attribution bang prefix key
    const providers = await listProviders();
    const defaultCode =
      [...providers].sort((a, b) => a.priority - b.priority)[0]?.code;
    if (provider.code === defaultCode) {
      q = q.not("object_key", "ilike", "p-%");
    } else {
      q = q.ilike("object_key", `${providerPrefixFor(provider.code)}%`);
    }
  }
  if (status) q = q.eq("status", status);
  if (kind) q = q.eq("kind", kind);
  if (search) q = q.ilike("object_key", `%${search}%`);

  const from = (page - 1) * pageSize;
  const { data, count, error } = await q.range(from, from + pageSize - 1);
  if (error) throw new Error(`Đọc objects thất bại: ${error.message}`);

  return ok({
    items: (data ?? []).map((r: any) => ({
      objectKey: r.object_key,
      kind: r.kind,
      status: r.status,
      fileName: r.file_name,
      fileSize: Number(r.file_size ?? 0),
      mimeType: r.mime_type,
      createdAt: r.created_at,
      confirmedAt: r.confirmed_at,
    })),
    total: count ?? 0,
    page,
    pageSize,
  });
});
