const colors = require("tailwindcss/colors");

// Classic keeps Tailwind's own colors. The new look sets these variables (inbox/theme.css), so
// one-off colors anywhere in the app follow its palette without a second set of class names.
const ROLES = {
  plain: ["gray"],
  tone: ["blue", "indigo", "purple", "green", "amber", "yellow", "orange"],
};

const rgb = (hex) => hex.match(/\w\w/g).map((pair) => parseInt(pair, 16)).join(" ");
const themed = (role, shade, hex) => `rgb(var(--${role}-${shade}, ${rgb(hex)}) / <alpha-value>)`;

const palette = Object.fromEntries(
  Object.entries(ROLES).flatMap(([role, families]) =>
    families.map((family) => [
      family,
      Object.fromEntries(
        Object.entries(colors[family]).map(([shade, hex]) => [shade, themed(role, shade, hex)]),
      ),
    ]),
  ),
);

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: [
    './src/renderer/**/*.{js,ts,jsx,tsx,html}',
    './src/extensions-private/**/src/renderer/**/*.{js,ts,jsx,tsx}'
  ],
  theme: {
    extend: {
      colors: { ...palette, white: "rgb(var(--white, 255 255 255) / <alpha-value>)" },
      // Tailwind can only fade this default itself when it is a plain color
      ringColor: { DEFAULT: colors.blue[500] },
    },
  },
  plugins: [
    require('@tailwindcss/forms'),
  ],
}
