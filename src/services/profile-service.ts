// =============================================================
// Profile service: dam bao profile ton tai cho user da xac thuc
// + vai tro tai khoan (admin/user) cho nen tang nhieu nguoi dung.
// =============================================================

import { isAdminUser } from "@/lib/env";
import { supabase } from "@/lib/supabase";

export async function ensureProfile(user: { id: string; email: string }) {
  // Khong co email (mot so service chi biet userId): chi dam bao dong da ton tai.
  // KHONG upsert email rong — se pha unique constraint profiles.email khi co
  // nhieu tai khoan (loi "duplicate key profiles_email_key" da gap).
  if (!user.email?.trim()) {
    const existing = await getProfile(user.id);
    if (existing) return existing;
    throw new Error("ensureProfile failed: thieu email de tao profile moi");
  }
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

// Cache ngan trang thai khoa: requireUser goi moi request, cache 60s tranh
// 1 query DB/request khi dong nguoi dung. Khoa/mo khoa se xoa cache ngay.
const BLOCKED_TTL_MS = 60_000;
const blockedCache = new Map<string, { value: boolean; at: number }>();

export function invalidateAccountCache(userId?: string): void {
  if (userId) blockedCache.delete(userId);
  else blockedCache.clear();
}

/** Tai khoan bi khoa (admin khoa) hay khong. */
export async function isAccountBlocked(userId: string): Promise<boolean> {
  const hit = blockedCache.get(userId);
  if (hit && Date.now() - hit.at < BLOCKED_TTL_MS) return hit.value;
  const profile = await getProfile(userId);
  const value = Boolean(profile?.is_blocked);
  blockedCache.set(userId, { value, at: Date.now() });
  return value;
}

export interface AdminAccountRow {
  id: string;
  email: string;
  display_name: string | null;
  role: "admin" | "user";
  is_blocked: boolean;
  created_at: string;
}

/** Danh sach tai khoan cho trang quan tri (admin). */
export async function listAccounts(): Promise<AdminAccountRow[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, display_name, role, is_blocked, created_at")
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) throw new Error(`listAccounts failed: ${error.message}`);
  return (data ?? []) as AdminAccountRow[];
}

/** Cap nhat vai tro / trang thai khoa cua 1 tai khoan. */
export async function updateAccount(
  id: string,
  input: { role?: "admin" | "user"; isBlocked?: boolean }
): Promise<AdminAccountRow> {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.role) patch.role = input.role;
  if (typeof input.isBlocked === "boolean") patch.is_blocked = input.isBlocked;
  const { data, error } = await supabase
    .from("profiles")
    .update(patch)
    .eq("id", id)
    .select("id, email, display_name, role, is_blocked, created_at")
    .single();
  if (error) throw new Error(`updateAccount failed: ${error.message}`);
  invalidateAccountCache(id);
  return data as AdminAccountRow;
}
