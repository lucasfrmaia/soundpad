const themeColor = (variable) => ({ opacityValue }) =>
  opacityValue === undefined
    ? `var(${variable})`
    : `color-mix(in srgb, var(${variable}) calc(${opacityValue} * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        app: {
          bg: themeColor("--bg-primary"),
          rail: themeColor("--bg-rail"),
          topbar: themeColor("--bg-topbar"),
          surface: themeColor("--bg-secondary"),
          card: themeColor("--bg-card"),
          inset: themeColor("--bg-inset"),
          hover: themeColor("--bg-hover"),
          elevated: themeColor("--bg-hover"),
          border: themeColor("--border-subtle"),
          "border-strong": themeColor("--border-strong"),
          subtle: themeColor("--text-subtle"),
          text: themeColor("--text-primary"),
          muted: themeColor("--text-secondary"),
          accent: themeColor("--accent"),
          "accent-bright": themeColor("--accent-bright"),
          "accent-dim": themeColor("--accent-soft"),
          amber: themeColor("--amber"),
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "Segoe UI Variable Display",
          "Segoe UI",
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        mono: ["JetBrains Mono", "Cascadia Code", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "0 8px 28px -4px rgba(0, 0, 0, 0.55)",
        lime: "0 0 20px -2px rgba(163, 230, 53, 0.32)",
        "lime-sm": "0 0 10px rgba(163, 230, 53, 0.55)",
        amber: "0 0 12px rgba(245, 158, 11, 0.25)",
        popover: "0 16px 48px rgba(0, 0, 0, 0.65)",
      },
    },
  },
  plugins: [],
};
