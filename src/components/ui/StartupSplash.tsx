import React, { useEffect, useState } from "react";
import { useI18n } from "@/i18n";

interface StartupSplashProps {
  ready: boolean;
}

export const StartupSplash: React.FC<StartupSplashProps> = ({ ready }) => {
  const { t } = useI18n();
  const [minElapsed, setMinElapsed] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinElapsed(true), 520);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!ready || !minElapsed) return;
    setFadingOut(true);
    const hideTimer = window.setTimeout(() => setUnmounted(true), 320);
    return () => window.clearTimeout(hideTimer);
  }, [ready, minElapsed]);

  if (unmounted) return null;

  return (
    <div
      aria-live="polite"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-app-bg transition-all duration-300 ${
        fadingOut
          ? "opacity-0 scale-[1.015] pointer-events-none"
          : "opacity-100 scale-100"
      }`}
      style={{
        backgroundImage:
          "radial-gradient(circle at 50% 42%, rgba(163, 230, 53, 0.09), transparent 56%)",
      }}
    >
      {/* Glowing Studio Icon with Animated Equalizer Bars */}
      <div className="relative flex items-center justify-center">
        <span className="splash-ring absolute -inset-3 rounded-[28px] border border-app-accent/25" />
        <span className="splash-ring-delayed absolute -inset-6 rounded-[34px] border border-app-accent/12" />

        <div className="relative w-[84px] h-[84px] rounded-[22px] shadow-[0_0_44px_rgba(163,230,53,0.22)] overflow-hidden">
          <img
            src="/vortex-icon.png"
            alt="Vortex Soundpad"
            className="w-full h-full object-contain block"
          />
        </div>
      </div>

      {/* Subtle Live Equalizer Accent */}
      <div className="mt-5 flex items-center justify-center gap-1 h-4">
        <span
          className="splash-eq-bar w-1 rounded-full bg-app-accent"
          style={{ height: "10px", animationDelay: "0ms" }}
        />
        <span
          className="splash-eq-bar w-1 rounded-full bg-app-accent"
          style={{ height: "16px", animationDelay: "130ms" }}
        />
        <span
          className="splash-eq-bar w-1 rounded-full bg-app-accent-bright"
          style={{ height: "14px", animationDelay: "260ms" }}
        />
        <span
          className="splash-eq-bar w-1 rounded-full bg-app-accent"
          style={{ height: "10px", animationDelay: "390ms" }}
        />
      </div>

      {/* Brand Title & Status */}
      <div className="mt-4 text-center space-y-1.5">
        <div className="text-[15px] font-black tracking-[0.22em] text-app-text uppercase">
          VORTEX SOUNDPAD
        </div>
        <p className="text-xs text-app-muted font-medium">
          {ready ? t("splash.ready") : t("splash.loading")}
        </p>
      </div>

      {/* Sleek Animated Progress Bar */}
      <div className="mt-5 w-44 h-1 rounded-full bg-app-card border border-app-border overflow-hidden">
        <div
          className={`h-full rounded-full bg-gradient-to-r from-app-accent via-app-accent-bright to-app-accent transition-all duration-300 ${
            ready ? "w-full" : "splash-progress-bar w-2/5"
          }`}
        />
      </div>
    </div>
  );
};
