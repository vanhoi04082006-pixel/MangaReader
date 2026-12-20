"use client";

import { useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

type ThemeChoice = "light" | "dark" | "system";

/** Chon chu de giao dien (Sang / Toi / He thong) — dung chung o Ca nhan va Cai dat. */
export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const current = (theme ?? "dark") as ThemeChoice;

  const options: Array<{ value: ThemeChoice; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { value: "light", label: "Sáng", icon: Sun },
    { value: "dark", label: "Tối", icon: Moon },
    { value: "system", label: "Hệ thống", icon: Monitor },
  ];

  return (
    <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-muted p-1" role="radiogroup" aria-label="Chủ đề giao diện">
      {options.map((opt) => {
        const active = current === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(opt.value)}
            className={cn(
              "flex flex-col items-center gap-1 rounded-lg px-2 py-2.5 text-xs font-medium transition-colors",
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            <opt.icon className="h-4 w-4" aria-hidden />
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
