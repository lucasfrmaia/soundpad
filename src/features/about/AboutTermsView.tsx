import React, { useState } from "react";
import {
  Info,
  FileText,
  BookOpen,
  User,
  MessageSquare,
  Code2,
  Copy,
  Check,
  ShieldCheck,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { useSoundpadStore } from "@/stores/useSoundpadStore";

export const AboutTermsView: React.FC = () => {
  const { t } = useI18n();
  const setActiveTab = useSoundpadStore((s) => s.setActiveTab);
  const [copiedDiscord, setCopiedDiscord] = useState(false);

  const handleCopyDiscord = async () => {
    try {
      await navigator.clipboard.writeText("yLexter");
      setCopiedDiscord(true);
      window.setTimeout(() => setCopiedDiscord(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg select-none">
      <div className="max-w-4xl mx-auto space-y-5 pb-12">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-app-border">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-app-accent/14 border border-app-accent/35 text-app-accent flex items-center justify-center shrink-0">
              <Info className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-[16px] font-black tracking-[0.06em] text-app-text uppercase">
                {t("about.pageTitle")}
              </h1>
              <p className="text-xs text-app-muted mt-0.5">
                {t("about.tagline")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab("tutorial")}
            className="h-9 px-3.5 rounded-xl bg-app-card hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-2 transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-app-accent" />
            <span>{t("about.openTutorial")}</span>
          </button>
        </header>

        {/* 1. About & Creator Credits */}
        <section className="p-5 rounded-2xl bg-app-card/60 border border-app-accent/35 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <ShieldCheck className="w-4 h-4 text-app-accent" />
            <span>{t("about.sectionTitle")}</span>
          </div>

          <div className="p-4 rounded-xl bg-app-inset border border-app-border flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-sm font-extrabold text-app-text">
                  {t("about.appName")}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-app-accent/15 border border-app-accent/40 text-[10px] font-mono font-bold text-app-accent">
                  v1.0.0
                </span>
                <span className="px-2 py-0.5 rounded-md bg-app-card border border-app-border text-[10px] font-mono text-app-muted">
                  GPL-3.0
                </span>
              </div>
              <p className="text-xs text-app-muted leading-relaxed">
                {t("about.tagline")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="p-3.5 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <User className="w-3 h-3 text-app-accent" />
                <span>{t("about.creatorLabel")}</span>
              </div>
              <div className="text-xs font-extrabold text-app-text mt-1.5">
                Lucas Maia
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                  <MessageSquare className="w-3 h-3 text-app-accent" />
                  <span>{t("about.discordLabel")}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyDiscord}
                  title={t("about.copyDiscord")}
                  className={`h-5 px-1.5 rounded border text-[9px] font-semibold flex items-center gap-1 transition-colors ${
                    copiedDiscord
                      ? "bg-app-accent/15 border-app-accent/45 text-app-accent"
                      : "bg-app-card border-app-border text-app-muted hover:text-app-text"
                  }`}
                >
                  {copiedDiscord ? (
                    <>
                      <Check className="w-2.5 h-2.5" />
                      <span>{t("about.copied")}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-2.5 h-2.5" />
                      <span>{t("about.copyDiscord")}</span>
                    </>
                  )}
                </button>
              </div>
              <div className="text-xs font-mono font-bold text-app-accent mt-1.5 select-text">
                yLexter
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Code2 className="w-3 h-3 text-app-accent" />
                <span>{t("about.versionLabel")}</span>
              </div>
              <div className="text-xs font-mono font-bold text-app-text mt-1.5">
                1.0.0 ({t("about.licenseLabel")}: GPL v3.0)
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Code2 className="w-3 h-3 text-app-accent" />
                <span>{t("about.githubLabel")}</span>
              </div>
              <div
                className="text-[11px] font-mono text-app-muted mt-1.5 truncate select-text"
                title="https://github.com/lucasfrmaia/soundpad"
              >
                github.com/lucasfrmaia/soundpad
              </div>
            </div>
          </div>
        </section>

        {/* 2. Services & Terms of Use */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <FileText className="w-4 h-4 text-app-accent" />
            <span>{t("terms.sectionTitle")}</span>
          </div>

          <div className="space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block">
              {t("terms.servicesTitle")}
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {[
                {
                  title: t("terms.service1Title"),
                  desc: t("terms.service1Desc"),
                },
                {
                  title: t("terms.service2Title"),
                  desc: t("terms.service2Desc"),
                },
                {
                  title: t("terms.service3Title"),
                  desc: t("terms.service3Desc"),
                },
                {
                  title: t("terms.service4Title"),
                  desc: t("terms.service4Desc"),
                },
              ].map((svc, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-app-inset border border-app-border"
                >
                  <div className="text-xs font-bold text-app-text">
                    {svc.title}
                  </div>
                  <p className="text-[11px] text-app-muted mt-1 leading-relaxed">
                    {svc.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-app-border space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block">
              {t("terms.legalTitle")}
            </span>
            <ul className="space-y-2 text-[11px] text-app-muted leading-relaxed">
              {[
                t("terms.clause1"),
                t("terms.clause2"),
                t("terms.clause3"),
                t("terms.clause4"),
              ].map((clause, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 p-2.5 rounded-xl bg-app-inset border border-app-border"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-app-accent shrink-0 mt-1.5" />
                  <span>{clause}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
};
