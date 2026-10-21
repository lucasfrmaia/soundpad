const themeColor = (variable) => ({ opacityValue }) =>
  opacityValue === undefined ? `var(${variable})` : `color-mix(in srgb, var(${variable}) calc(${opacityValue} * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        app: {
          bg: themeColor("--bg-primary"),
          surface: themeColor("--bg-secondary"),
          card: themeColor("--bg-card"),
          hover: themeColor("--bg-hover"),
          border: themeColor("--border-subtle"),
          "border-strong": themeColor("--border-strong"),
          elevated: themeColor("--bg-hover"),
          subtle: themeColor("--text-subtle"),
          text: themeColor("--text-primary"),
          muted: themeColor("--text-secondary"),
          accent: themeColor("--accent"),
          "accent-dim": themeColor("--accent-soft"),
          "waveform-blue": "#3B82F6",
          "waveform-violet": "#8B5CF6",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "Segoe UI Variable Display",
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        mono: ["JetBrains Mono", "Cascadia Code", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "0 4px 20px -2px rgba(0, 0, 0, 0.35)",
        lime: "0 0 18px -2px rgba(140, 222, 193, 0.15)",
      },
    },
  },
  plugins: [],
};
