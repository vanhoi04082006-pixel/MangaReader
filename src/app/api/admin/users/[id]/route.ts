// PATCH /api/admin/users/:id — doi vai tro / khoa-mo tai khoan (admin)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, fail, parseBody, requireAdminMutation, withErrorHandling } from "@/lib/api";
import { isAdminUser } from "@/lib/env";
import { getProfile, updateAccount } from "@/services/profile-service";
import { sbAdminSetUserBanned } from "@/lib/supabase-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const updateAccountSchema = z
  .object({
    role: z.enum(["admin", "user"]).optional(),
    isBlocked: z.boolean().optional(),
  })
  .refine((v) => v.role !== undefined || v.isBlocked !== undefined, {
    message: "Không có thay đổi nào được gửi lên",
  });

export const PATCH = withErrorHandling<Ctx>(async (req, ctx) => {
  const me = await requireAdminMutation(req);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("ID tài khoản không hợp lệ.", 400, "invalid_id");
  if (id === me.id) return fail("Không thể tự thay đổi quyền hoặc khóa chính mình.", 403, "self_change");

  const target = await getProfile(id);
  if (!target) return fail("Không tìm thấy tài khoản.", 404, "not_found");
  if (isAdminUser({ id: target.id, email: target.email ?? "" })) {
    return fail("Không thể thay đổi tài khoản admin gốc.", 403, "protected_account");
  }

  const input = await parseBody(req, updateAccountSchema);
  const updated = await updateAccount(id, input);

  // Khoa tai khoan -> ban o GoTrue (chan dang nhap + refresh token), mo khoa -> go ban.
  // API cua app con kiem tra is_blocked truc tiep moi request nen co hieu luc ngay.
  if (typeof input.isBlocked === "boolean") {
    await sbAdminSetUserBanned(id, input.isBlocked);
  }
  return ok(updated);
}) as unknown as (req: NextRequest, ctx: Ctx) => Promise<NextResponse>;
