// GET /api/storage/migrations/:id — chi tiet + tien do job
import { NextRequest, NextResponse } from "next/server";
import { ok, requireAdmin, withErrorHandling } from "@/lib/api";
import { getMigration, migrationToDto as migrationDto } from "@/lib/storage/migration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdmin(req);
  const { id } = await ctx.params;
  const op = await getMigration(id);
  return ok({ migration: migrationDto(op) });
});
