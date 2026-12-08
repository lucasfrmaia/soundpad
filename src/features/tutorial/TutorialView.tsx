import React, { useState } from "react";
import {
  BookOpen,
  Zap,
  Cable,
  MessageSquare,
  Volume2,
  Radio,
  Scissors,
  Download,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  ArrowRight,
  ChevronDown,
  Sparkles,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { useSoundpadStore } from "@/stores/useSoundpadStore";

type GuideTab = "setup" | "discord" | "faq" | "features";
type SetupMode = "vb_cable" | "direct";

export const TutorialView: React.FC = () => {
  const { t } = useI18n();
  const setActiveTab = useSoundpadStore((s) => s.setActiveTab);

  const [guideTab, setGuideTab] = useState<GuideTab>("setup");
  const [setupMode, setSetupMode] = useState<SetupMode>("vb_cable");
  const [openFaq, setOpenFaq] = useState<number | null>(0);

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

  const faqs = [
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

  const setupSteps =
    setupMode === "vb_cable"
      ? [
          t("tutorial.modeVbItem1"),
          t("tutorial.modeVbItem2"),
          t("tutorial.modeVbItem3"),
          t("tutorial.modeVbItem4"),
        ]
      : [
          t("tutorial.modeApoItem1"),
          t("tutorial.modeApoItem2"),
          t("tutorial.modeApoItem3"),
        ];

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg select-none">
      <div className="max-w-3xl mx-auto space-y-5 pb-12">
        {/* Clean Header */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-app-text tracking-tight">
              {t("tutorial.title")}
            </h1>
            <p className="text-xs text-app-muted mt-0.5">
              {t("tutorial.subtitle")}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className="h-8 px-3.5 rounded-lg bg-app-accent-bright hover:brightness-105 text-[#090c05] font-bold text-xs flex items-center gap-1.5 transition-all"
          >
            <span>{t("tutorial.openSettingsBtn")}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </header>

        {/* Clean 4-Tab Bar */}
        <div className="inline-flex flex-wrap p-1 rounded-xl bg-app-card/80 border border-app-border gap-1">
          {(
            [
              { id: "setup", label: t("tutorial.tabSetup"), icon: Zap },
              {
                id: "discord",
                label: t("tutorial.tabDiscord"),
                icon: MessageSquare,
              },
              { id: "faq", label: t("tutorial.tabFaq"), icon: HelpCircle },
              {
                id: "features",
                label: t("tutorial.tabFeatures"),
                icon: BookOpen,
              },
            ] as { id: GuideTab; label: string; icon: React.ElementType }[]
          ).map((tab) => {
            const Icon = tab.icon;
            const active = guideTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGuideTab(tab.id)}
                className={`h-8 px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                  active
                    ? "bg-app-accent text-[#090c05] shadow-sm"
                    : "text-app-muted hover:text-app-text"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* ==================== TAB 1: SETUP ==================== */}
        {guideTab === "setup" && (
          <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
            <div>
              <h2 className="text-sm font-bold text-app-text">
                {t("tutorial.step1Title")}
              </h2>
              <p className="text-xs text-app-muted mt-0.5">
                {t("tutorial.step1Desc")}
              </p>
            </div>

            {/* Clean 2-Option Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setSetupMode("vb_cable")}
                className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                  setupMode === "vb_cable"
                    ? "bg-app-accent/10 border-app-accent"
                    : "bg-app-inset border-app-border hover:border-app-border-strong"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Cable className="w-4 h-4 text-app-accent shrink-0" />
                  <span className="text-xs font-bold text-app-text truncate">
                    {t("tutorial.modeVbHeader")}
                  </span>
                </div>
                <span className="px-1.5 py-[1px] rounded bg-app-accent/15 text-app-accent text-[9px] font-bold shrink-0">
                  {t("tutorial.modeVbBadge")}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSetupMode("direct")}
                className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                  setupMode === "direct"
                    ? "bg-app-accent/10 border-app-accent"
                    : "bg-app-inset border-app-border hover:border-app-border-strong"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Zap className="w-4 h-4 text-app-accent shrink-0" />
                  <span className="text-xs font-bold text-app-text truncate">
                    {t("tutorial.modeApoHeader")}
                  </span>
                </div>
                <span className="px-1.5 py-[1px] rounded bg-app-hover text-app-muted text-[9px] font-semibold shrink-0">
                  {t("tutorial.modeApoBadge")}
                </span>
              </button>
            </div>

            {/* 3 Simple Steps */}
            <ol className="space-y-2.5">
              {setupSteps.map((step, idx) => (
                <li
                  key={idx}
                  className="p-3.5 rounded-xl bg-app-inset border border-app-border flex items-start gap-3 text-xs text-app-text/90"
                >
                  <span className="w-5 h-5 rounded-full bg-app-accent/18 border border-app-accent/40 text-app-accent text-[11px] font-mono font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>

            {/* Concise Tip */}
            <div
              className={`p-3 rounded-xl border flex items-start gap-2.5 text-xs leading-relaxed ${
                setupMode === "vb_cable"
                  ? "bg-app-accent/8 border-app-accent/25 text-app-muted"
                  : "bg-amber-500/10 border-amber-500/30 text-amber-200/90"
              }`}
            >
              {setupMode === "vb_cable" ? (
                <Sparkles className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              )}
              <span>
                {setupMode === "vb_cable"
                  ? t("tutorial.modeVbTip")
                  : t("tutorial.modeApoTip")}
              </span>
            </div>
          </section>
        )}

        {/* ==================== TAB 2: DISCORD ==================== */}
        {guideTab === "discord" && (
          <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
            <div>
              <h2 className="text-sm font-bold text-app-text">
                {t("tutorial.step2Title")}
              </h2>
              <p className="text-xs text-app-muted mt-0.5">
                {t("tutorial.step2Desc")}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {discordChecks.map((row, idx) => (
                <div
                  key={idx}
                  className={`p-3.5 rounded-xl border flex items-start gap-2.5 ${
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
                    <div className="text-xs font-bold text-app-text">
                      {row.label}
                    </div>
                    <div
                      className={`text-[11px] font-medium mt-0.5 leading-snug ${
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
        )}

        {/* ==================== TAB 3: TROUBLESHOOTING ACCORDION ==================== */}
        {guideTab === "faq" && (
          <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3.5">
            <div>
              <h2 className="text-sm font-bold text-app-text">
                {t("tutorial.troubleTitle")}
              </h2>
              <p className="text-xs text-app-muted mt-0.5">
                {t("tutorial.troubleDesc")}
              </p>
            </div>

            <div className="space-y-2">
              {faqs.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div
                    key={idx}
                    className={`rounded-xl border transition-colors overflow-hidden ${
                      isOpen
                        ? "bg-app-inset border-app-accent/45"
                        : "bg-app-inset/70 border-app-border hover:border-app-border-strong"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full px-4 py-3 text-left flex items-center justify-between gap-3"
                    >
                      <span className="text-xs font-bold text-app-text">
                        {item.title}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-app-muted shrink-0 transition-transform ${
                          isOpen ? "rotate-180 text-app-accent" : ""
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div className="px-4 pb-3.5 pt-1 border-t border-app-border/70 space-y-2 text-xs">
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-app-subtle block">
                            {t("tutorial.causeLabel")}
                          </span>
                          <p className="text-app-muted mt-0.5 leading-relaxed">
                            {item.cause}
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-app-accent block">
                            {t("tutorial.fixLabel")}
                          </span>
                          <p className="text-app-text mt-0.5 leading-relaxed">
                            {item.fix}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ==================== TAB 4: FEATURES ==================== */}
        {guideTab === "features" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="p-4 rounded-2xl bg-app-card/55 border border-app-border flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                  <Volume2 className="w-4 h-4 text-app-accent" />
                  <span>{t("tutorial.feat1Title")}</span>
                </div>
                <p className="text-xs text-app-muted leading-relaxed">
                  {t("tutorial.feat1Desc")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("all_sounds")}
                className="self-start h-7 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <span>{t("tutorial.openSoundsBtn")}</span>
                <ArrowRight className="w-3 h-3 text-app-accent" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-app-card/55 border border-app-border flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                  <Radio className="w-4 h-4 text-app-accent" />
                  <span>{t("tutorial.feat2Title")}</span>
                </div>
                <p className="text-xs text-app-muted leading-relaxed">
                  {t("tutorial.feat2Desc")}
                </p>
                <p className="text-[11px] text-amber-300/90 leading-snug">
                  {t("tutorial.feat2Warn")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("app_bridge")}
                className="self-start h-7 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <span>{t("tutorial.openAppMicBtn")}</span>
                <ArrowRight className="w-3 h-3 text-app-accent" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-app-card/55 border border-app-border flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                  <Download className="w-4 h-4 text-app-accent" />
                  <span>{t("tutorial.feat3Title")}</span>
                </div>
                <p className="text-xs text-app-muted leading-relaxed">
                  {t("tutorial.feat3Desc")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("downloader")}
                className="self-start h-7 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <span>{t("tutorial.openMediaBtn")}</span>
                <ArrowRight className="w-3 h-3 text-app-accent" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-app-card/55 border border-app-border flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                  <Scissors className="w-4 h-4 text-app-accent" />
                  <span>{t("tutorial.feat4Title")}</span>
                </div>
                <p className="text-xs text-app-muted leading-relaxed">
                  {t("tutorial.feat4Desc")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("editor")}
                className="self-start h-7 px-3 rounded-lg bg-app-inset hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <span>{t("tutorial.openEditorBtn")}</span>
                <ArrowRight className="w-3 h-3 text-app-accent" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
