"use client";

import { create } from "zustand";
import { api } from "@/lib/client/api";
import type { AuthUser } from "@/types";

interface AuthState {
  user: AuthUser | null;
  provider: string | null;
  /** Tai khoan co quyen quan tri (admin) hay khong */
  isAdmin: boolean;
  status: "loading" | "authenticated" | "unauthenticated";
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, turnstileToken?: string) => Promise<void>;
  logout: () => Promise<void>;
  bootstrap: () => Promise<void>;
  forceUnauthenticated: () => void;
}

type AuthResponse = { user: AuthUser; provider: string; isAdmin?: boolean };

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  provider: null,
  isAdmin: false,
  status: "loading",

  login: async (email, password) => {
    const res = await api.post<AuthResponse>("/api/auth/login", { email, password });
    set({ user: res.user, provider: res.provider, isAdmin: Boolean(res.isAdmin), status: "authenticated" });
  },

  register: async (email, password, turnstileToken) => {
    const res = await api.post<AuthResponse>("/api/auth/register", { email, password, turnstileToken });
    set({ user: res.user, provider: res.provider, isAdmin: Boolean(res.isAdmin), status: "authenticated" });
  },

  logout: async () => {
    try {
      await api.post("/api/auth/logout");
    } catch {
      // best effort
    }
    set({ user: null, provider: null, isAdmin: false, status: "unauthenticated" });
  },

  bootstrap: async () => {
    try {
      const res = await api.get<AuthResponse>("/api/auth/me");
      set({ user: res.user, provider: res.provider, isAdmin: Boolean(res.isAdmin), status: "authenticated" });
    } catch {
      set({ user: null, provider: null, isAdmin: false, status: "unauthenticated" });
    }
  },

  forceUnauthenticated: () => {
    set({ user: null, provider: null, isAdmin: false, status: "unauthenticated" });
  },
}));
