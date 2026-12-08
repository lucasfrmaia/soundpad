import React from "react";
import {
  BookOpen,
  Zap,
  Cable,
  MessageSquare,
  Volume2,
  Radio,
  Scissors,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  ArrowRight,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { useSoundpadStore } from "@/stores/useSoundpadStore";

export const TutorialView: React.FC = () => {
  const { t } = useI18n();
  const setActiveTab = useSoundpadStore((s) => s.setActiveTab);

  const discordChecks = [
    {
      label: t("tutorial.step2Check1Label"),
      val: t("tutorial.step2Check1Val"),
    },
    {
      label: t("tutorial.step2Check2Label"),
      val: t("tutorial.step2Check2Val"),
      highlight: true,
    },
    {
      label: t("tutorial.step2Check3Label"),
      val: t("tutorial.step2Check3Val"),
    },
    {
      label: t("tutorial.step2Check4Label"),
      val: t("tutorial.step2Check4Val"),
    },
    {
      label: t("tutorial.step2Check5Label"),
      val: t("tutorial.step2Check5Val"),
    },
    {
      label: t("tutorial.step2Check6Label"),
      val: t("tutorial.step2Check6Val"),
    },
  ];

  const exceptions = [
    {
      title: t("tutorial.ex1Title"),
      cause: t("tutorial.ex1Cause"),
      fix: t("tutorial.ex1Fix"),
    },
    {
      title: t("tutorial.ex2Title"),
      cause: t("tutorial.ex2Cause"),
      fix: t("tutorial.ex2Fix"),
    },
    {
      title: t("tutorial.ex3Title"),
      cause: t("tutorial.ex3Cause"),
      fix: t("tutorial.ex3Fix"),
    },
    {
      title: t("tutorial.ex4Title"),
      cause: t("tutorial.ex4Cause"),
      fix: t("tutorial.ex4Fix"),
    },
    {
      title: t("tutorial.ex5Title"),
      cause: t("tutorial.ex5Cause"),
      fix: t("tutorial.ex5Fix"),
    },
  ];

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg select-none">
      <div className="max-w-4xl mx-auto space-y-5 pb-12">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-app-border">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-app-accent/14 border border-app-accent/35 text-app-accent flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-[16px] font-black tracking-[0.06em] text-app-text uppercase">
                {t("tutorial.title")}
              </h1>
              <p className="text-xs text-app-muted mt-0.5">
                {t("tutorial.subtitle")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className="h-9 px-3.5 rounded-xl bg-app-accent-bright hover:brightness-105 text-[#090c05] font-extrabold text-xs flex items-center gap-1.5 shadow-lime transition-all"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{t("tutorial.openSettingsBtn")}</span>
          </button>
        </header>

        {/* Step 1: Dual Audio Modes (VB-CABLE & Capture APO) */}
        <section className="p-5 rounded-2xl bg-app-card/60 border border-app-accent/35 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-app-accent/15 text-app-accent text-[10px] font-mono font-bold tracking-wider uppercase">
                <Zap className="w-3 h-3" />
                {t("tutorial.step1Badge")}
              </span>
              <h2 className="text-sm font-extrabold text-app-text">
                {t("tutorial.step1Title")}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="h-8 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
            >
              <span>{t("tutorial.openSettingsBtn")}</span>
              <ArrowRight className="w-3.5 h-3.5 text-app-accent" />
            </button>
          </div>

          <p className="text-xs text-app-muted leading-relaxed">
            {t("tutorial.step1Desc")}
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {/* Option A: VB-CABLE */}
            <div className="p-4 rounded-xl bg-app-inset border border-app-accent/30 space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-app-text">
                    <Cable className="w-4 h-4 text-app-accent shrink-0" />
                    <span>{t("tutorial.modeVbHeader")}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-app-accent/15 border border-app-accent/40 text-[10px] font-mono font-bold text-app-accent">
                    {t("tutorial.modeVbBadge")}
                  </span>
                </div>

                <ol className="space-y-2 text-[11px] text-app-text/90">
                  {[
                    t("tutorial.modeVbItem1"),
                    t("tutorial.modeVbItem2"),
                    t("tutorial.modeVbItem3"),
                  ].map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-app-accent/18 border border-app-accent/40 text-app-accent text-[9px] font-mono font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="p-2.5 rounded-lg bg-app-accent/8 border border-app-accent/25 flex items-start gap-2 text-[11px] text-app-muted leading-relaxed">
                <Sparkles className="w-3.5 h-3.5 text-app-accent shrink-0 mt-0.5" />
                <span>{t("tutorial.modeVbTip")}</span>
              </div>
            </div>

            {/* Option B: Capture APO */}
            <div className="p-4 rounded-xl bg-app-inset border border-app-border space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-app-text">
                    <Zap className="w-4 h-4 text-app-accent shrink-0" />
                    <span>{t("tutorial.modeApoHeader")}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-app-card border border-app-border text-[10px] font-mono font-semibold text-app-muted">
                    {t("tutorial.modeApoBadge")}
                  </span>
                </div>

                <ol className="space-y-2 text-[11px] text-app-text/90">
                  {[
                    t("tutorial.modeApoItem1"),
                    t("tutorial.modeApoItem2"),
                    t("tutorial.modeApoItem3"),
                  ].map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-app-hover border border-app-border text-app-accent text-[9px] font-mono font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-start gap-2 text-[11px] text-amber-200/90 leading-relaxed">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>{t("tutorial.modeApoTip")}</span>
              </div>
            </div>
          </div>
        </section>

        {/* Step 2: Discord Audio Clarity */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3.5">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-app-hover text-app-muted text-[10px] font-mono font-bold tracking-wider uppercase">
              <MessageSquare className="w-3 h-3 text-app-accent" />
              {t("tutorial.step2Badge")}
            </span>
            <h2 className="text-sm font-extrabold text-app-text">
              {t("tutorial.step2Title")}
            </h2>
          </div>

          <p className="text-xs text-app-muted leading-relaxed">
            {t("tutorial.step2Desc")}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {discordChecks.map((row, idx) => (
              <div
                key={idx}
                className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                  row.highlight
                    ? "bg-amber-500/10 border-amber-500/35"
                    : "bg-app-inset border-app-border"
                }`}
              >
                {row.highlight ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-app-text">
                    {row.label}
                  </div>
                  <div
                    className={`text-[11px] font-semibold mt-0.5 leading-snug ${
                      row.highlight ? "text-amber-300" : "text-app-accent"
                    }`}
                  >
                    {row.val}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Exceptions & Troubleshooting */}
        <section className="p-5 rounded-2xl bg-app-card/60 border border-amber-500/35 space-y-3.5">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-mono font-bold tracking-wider uppercase">
              <ShieldAlert className="w-3 h-3" />
              {t("tutorial.troubleBadge")}
            </span>
            <h2 className="text-sm font-extrabold text-app-text">
              {t("tutorial.troubleTitle")}
            </h2>
          </div>

          <p className="text-xs text-app-muted leading-relaxed">
            {t("tutorial.troubleDesc")}
          </p>

          <div className="space-y-2.5">
            {exceptions.map((ex, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-xl bg-app-inset border border-app-border space-y-1.5"
              >
                <div className="flex items-start gap-2 text-xs font-extrabold text-app-text">
                  <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>{ex.title}</span>
                </div>
                <p className="text-[11px] text-app-muted leading-relaxed pl-5">
                  {ex.cause}
                </p>
                <p className="text-[11px] text-app-accent/95 leading-relaxed pl-5 font-medium">
                  {ex.fix}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Step 3: Soundboard */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-app-hover text-app-muted text-[10px] font-mono font-bold tracking-wider uppercase">
                <Volume2 className="w-3 h-3 text-app-accent" />
                {t("tutorial.step3Badge")}
              </span>
              <h2 className="text-sm font-extrabold text-app-text">
                {t("tutorial.step3Title")}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("all_sounds")}
              className="h-8 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
            >
              <span>{t("tutorial.openSoundsBtn")}</span>
              <ArrowRight className="w-3.5 h-3.5 text-app-accent" />
            </button>
          </div>

          <ul className="space-y-2 text-xs text-app-muted">
            {[
              t("tutorial.step3Item1"),
              t("tutorial.step3Item2"),
              t("tutorial.step3Item3"),
              t("tutorial.step3Item4"),
            ].map((item, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 p-2.5 rounded-xl bg-app-inset border border-app-border text-app-text/90 leading-relaxed"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-app-accent shrink-0 mt-1.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Step 4: App Mic */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-app-hover text-app-muted text-[10px] font-mono font-bold tracking-wider uppercase">
                <Radio className="w-3 h-3 text-app-accent" />
                {t("tutorial.step4Badge")}
              </span>
              <h2 className="text-sm font-extrabold text-app-text">
                {t("tutorial.step4Title")}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("app_bridge")}
              className="h-8 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
            >
              <span>{t("tutorial.openAppMicBtn")}</span>
              <ArrowRight className="w-3.5 h-3.5 text-app-accent" />
            </button>
          </div>

          <ul className="space-y-2 text-xs text-app-text/90">
            {[
              t("tutorial.step4Item1"),
              t("tutorial.step4Item2"),
              t("tutorial.step4Item3"),
            ].map((item, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 p-2.5 rounded-xl bg-app-inset border border-app-border leading-relaxed"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-app-accent shrink-0 mt-1.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-[11px] text-amber-200/90 leading-relaxed">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{t("tutorial.step4Warn")}</span>
          </div>
        </section>

        {/* Step 5: URL Downloader & Waveform Editor */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-app-hover text-app-muted text-[10px] font-mono font-bold tracking-wider uppercase">
                <Scissors className="w-3 h-3 text-app-accent" />
                {t("tutorial.step5Badge")}
              </span>
              <h2 className="text-sm font-extrabold text-app-text">
                {t("tutorial.step5Title")}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("downloader")}
                className="h-8 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <span>{t("tutorial.openMediaBtn")}</span>
                <ArrowRight className="w-3.5 h-3.5 text-app-accent" />
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("editor")}
                className="h-8 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <span>{t("tutorial.openEditorBtn")}</span>
                <ArrowRight className="w-3.5 h-3.5 text-app-accent" />
              </button>
            </div>
          </div>

          <ul className="space-y-2 text-xs text-app-text/90">
            {[t("tutorial.step5Item1"), t("tutorial.step5Item2")].map(
              (item, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 p-2.5 rounded-xl bg-app-inset border border-app-border leading-relaxed"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-app-accent shrink-0 mt-1.5" />
                  <span>{item}</span>
                </li>
              )
            )}
          </ul>
        </section>
      </div>
    </div>
  );
};
