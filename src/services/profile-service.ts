// =============================================================
// Profile service: dam bao profile ton tai cho user da xac thuc
// + vai tro tai khoan (admin/user) cho nen tang nhieu nguoi dung.
// =============================================================

import { isAdminUser } from "@/lib/env";
import { supabase } from "@/lib/supabase";

export async function ensureProfile(user: { id: string; email: string }) {
  // Upsert: neu da ton tai thi update email, neu chua thi tao moi
  const { data, error } = await supabase
    .from("profiles")
    .upsert({ id: user.id, email: user.email }, { onConflict: "id" })
    .select()
    .single();
  if (error) throw new Error(`ensureProfile failed: ${error.message}`);
  return data;
}

export async function getProfile(userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`getProfile failed: ${error.message}`);
  return data;
}

/**
 * Vai tro cua tai khoan:
 * - "admin" khi la admin goc duoc pin trong env (ADMIN_EMAIL/ADMIN_USER_ID)
 *   HOAC profile co role = "admin" (admin duoc cap quyen trong DB).
 * - con lai la "user".
 */
export async function getAccountRole(user: { id: string; email: string }): Promise<"admin" | "user"> {
  if (isAdminUser(user)) return "admin";
  const profile = await getProfile(user.id);
  return profile?.role === "admin" ? "admin" : "user";
}

export async function isAdminAccount(user: { id: string; email: string }): Promise<boolean> {
  return (await getAccountRole(user)) === "admin";
}
