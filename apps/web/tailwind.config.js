/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        background:           "hsl(var(--background))",
        "background-subtle":  "hsl(var(--background-subtle))",
        "background-card":    "hsl(var(--background-card))",
        foreground:           "hsl(var(--foreground))",
        "muted-foreground":   "hsl(var(--foreground-muted))",
        border:               "hsl(var(--border))",
        "border-subtle":      "hsl(var(--border-subtle))",
        card:                 "hsl(var(--background-card))",
        "card-hover":         "hsl(var(--background-subtle))",
        gold:                 "hsl(var(--gold))",
        "gold-foreground":    "hsl(var(--gold-foreground))",
        success:              "hsl(var(--success))",
        warning:              "hsl(var(--warning))",
        destructive:          "hsl(var(--destructive))",
        info:                 "hsl(var(--info))",
      },
      fontFamily: {
        sans:  ["var(--font-inter)", "system-ui", "sans-serif"],
        serif: ["var(--font-playfair)", "Georgia", "serif"],
        mono:  ["JetBrains Mono", "Fira Code", "monospace"],
      },
      borderRadius: {
        sm: "var(--radius-sm)",
        DEFAULT: "var(--radius)",
        lg: "var(--radius-lg)",
      },
      typography: {
        DEFAULT: {
          css: {
            color:          "hsl(var(--foreground))",
            "h1,h2,h3,h4":  { color: "hsl(var(--foreground))" },
            a:              { color: "hsl(var(--gold))" },
            code:           { color: "hsl(var(--foreground))" },
            "pre code":     { color: "hsl(var(--foreground))" },
            blockquote:     { borderColor: "hsl(var(--border))" },
          },
        },
        sm: {
          css: {
            fontSize: "0.8125rem",
            lineHeight: "1.6",
          },
        },
        invert: {
          css: {
            "--tw-prose-body":    "hsl(var(--foreground))",
            "--tw-prose-headings": "hsl(var(--foreground))",
          },
        },
      },
    },
  },
  plugins: [
    require("@tailwindcss/typography"),
  ],
};
