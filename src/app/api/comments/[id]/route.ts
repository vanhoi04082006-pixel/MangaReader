// DELETE /api/comments/:id — xoa binh luan (chu so huu hoac admin)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, fail, requireUser, withErrorHandling, assertSameOrigin } from "@/lib/api";
import { deleteComment } from "@/services/community-service";
import { isAdminAccount } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = withErrorHandling<Ctx>(async (req, ctx) => {
  assertSameOrigin(req);
  const user = await requireUser(req);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("ID bình luận không hợp lệ.", 400, "invalid_id");
  await deleteComment(id, { id: user.id, isAdmin: await isAdminAccount(user) });
  return ok({ deleted: true });
}) as unknown as (req: NextRequest, ctx: Ctx) => Promise<NextResponse>;
