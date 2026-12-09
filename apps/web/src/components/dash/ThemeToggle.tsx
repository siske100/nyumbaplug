import { Monitor, Moon, Sun } from "lucide-react";
import { motion } from "framer-motion";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/cn";

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "Match device", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
];

/** A three-way switch: light, device setting, dark. The sliding pill is shared between the buttons. */
export function ThemeToggle({ className }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  return (
    <div role="radiogroup" aria-label="Colour theme" className={cn("hp-theme-toggle", className)}>
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = preference === value;
        return (
          <button key={value} type="button" role="radio" aria-checked={active} aria-label={label} title={label} onClick={() => setPreference(value)} className="hp-theme-toggle-btn" data-active={active}>
            {active && <motion.span layoutId="hp-theme-pill" className="hp-theme-toggle-pill" transition={{ type: "spring", stiffness: 520, damping: 38 }} />}
            <Icon className="relative size-4" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
