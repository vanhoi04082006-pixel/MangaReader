// POST /api/storage/migrations/:id/cancel
import { NextRequest, NextResponse } from "next/server";
import { ok, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { migrationToDto as migrationDto, setMigrationStatus } from "@/lib/storage/migration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withErrorHandling<Ctx>(async (req, ctx) => {
  await requireAdminMutation(req);
  const { id } = await ctx.params;
  const op = await setMigrationStatus(id, "CANCELLED");
  return ok({ migration: migrationDto(op) });
});
