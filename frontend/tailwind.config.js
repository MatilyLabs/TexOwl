/**
 * Semantic color tokens — values live as RGB triplets in src/index.css
 * (dark "Midnight Harbor" default, light "Porcelain" via html.light).
 * Components use ONLY these names; never raw hex.
 */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        chrome: token('chrome'),
        rail: token('rail'),
        panel: token('panel'),
        surface: token('surface'),
        line: token('line'),
        sel: token('sel'),
        ink: token('ink'),
        muted: token('muted'),
        accent: token('accent'),
        'accent-ink': token('accent-ink'),
        'accent-hi': token('accent-hi'),
        well: token('well'),
        good: token('good'),
        danger: token('danger'),
        warn: token('warn'),
      },
    },
  },
  plugins: [],
}
