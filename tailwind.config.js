/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        app: {
          bg: "var(--bg-primary)",
          surface: "var(--bg-secondary)",
          card: "var(--bg-card)",
          hover: "var(--bg-hover)",
          border: "var(--border-subtle)",
          text: "var(--text-primary)",
          muted: "var(--text-secondary)",
          accent: "#A3E635",
          "accent-dim": "rgba(163, 230, 53, 0.14)",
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
        lime: "0 0 18px -2px rgba(163, 230, 53, 0.45)",
      },
    },
  },
  plugins: [],
};
