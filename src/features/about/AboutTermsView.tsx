import React, { useEffect, useState } from "react";
import {
  Info,
  FileText,
  BookOpen,
  User,
  MessageSquare,
  Code2,
  Copy,
  Check,
  ArrowRight,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { isTauriRuntime } from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";

type AboutTab = "about" | "terms";

export const AboutTermsView: React.FC = () => {
  const { t } = useI18n();
  const setActiveTab = useSoundpadStore((s) => s.setActiveTab);
  const [subTab, setSubTab] = useState<AboutTab>("about");
  const [copiedDiscord, setCopiedDiscord] = useState(false);
  const [appVersion, setAppVersion] = useState("1.0.0");

  useEffect(() => {
    if (!isTauriRuntime()) return;
    import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .then((v) => {
        if (v) setAppVersion(v);
      })
      .catch(() => {});
  }, []);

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
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg">
      <div className="max-w-3xl mx-auto space-y-5 pb-12">
        {/* Clean Header (matches Settings & Guide) */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-app-text tracking-tight">
              {t("about.pageTitle")}
            </h1>
            <p className="text-xs text-app-muted mt-0.5">
              {t("about.tagline")}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab("tutorial")}
            className="h-8 px-3.5 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-app-accent" />
            <span>{t("about.openTutorial")}</span>
            <ArrowRight className="w-3 h-3 text-app-muted" />
          </button>
        </header>

        {/* Segmented Sub-Tabs */}
        <div className="inline-flex p-1 rounded-xl bg-app-card/80 border border-app-border gap-1">
          {(
            [
              { id: "about", label: t("about.tabAbout"), icon: Info },
              { id: "terms", label: t("about.tabTerms"), icon: FileText },
            ] as { id: AboutTab; label: string; icon: React.ElementType }[]
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`h-8 px-3.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-all ${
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

        {/* ==================== TAB 1: ABOUT & CREDITS ==================== */}
        {subTab === "about" && (
          <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-app-border">
              <div className="flex items-center gap-3">
                <img
                  src="/vortex-icon.png"
                  alt="Vortex Soundpad"
                  className="w-11 h-11 rounded-xl shrink-0 shadow-[0_0_20px_rgba(163,230,53,0.18)]"
                />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-extrabold text-app-text">
                      {t("about.appName")}
                    </h2>
                    <span className="px-2 py-0.5 rounded-md bg-app-accent/15 border border-app-accent/40 text-[10px] font-mono font-bold text-app-accent">
                      v{appVersion}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-app-inset border border-app-border text-[10px] font-mono text-app-muted">
                      GPL-3.0
                    </span>
                  </div>
                  <p className="text-xs text-app-muted mt-0.5">
                    {t("about.sectionTitle")}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                    className={`h-5 px-2 rounded border text-[10px] font-semibold flex items-center gap-1 transition-colors ${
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
                  className="text-xs font-mono text-app-muted mt-1.5 truncate select-text"
                  title="https://github.com/lucasfrmaia/soundpad"
                >
                  github.com/lucasfrmaia/soundpad
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== TAB 2: SERVICES & TERMS ==================== */}
        {subTab === "terms" && (
          <div className="space-y-4">
            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3">
              <h2 className="text-xs font-bold text-app-text">
                {t("terms.servicesTitle")}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
            </section>

            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3">
              <h2 className="text-xs font-bold text-app-text">
                {t("terms.legalTitle")}
              </h2>
              <ul className="space-y-2 text-xs text-app-muted leading-relaxed">
                {[
                  t("terms.clause1"),
                  t("terms.clause2"),
                  t("terms.clause3"),
                  t("terms.clause4"),
                ].map((clause, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-app-inset border border-app-border"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-app-accent shrink-0 mt-1.5" />
                    <span>{clause}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
