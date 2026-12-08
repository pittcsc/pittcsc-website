import reactHooks from "eslint-plugin-react-hooks-modern";
import globals from "globals";

const serverModules = [
  "src/api/**/*",
  "src/lib/meet/{http,store}.js",
  "src/lib/site/leadership.mjs",
];

export default [
  {
    files: ["**/*.{js,cjs,mjs,jsx}"],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      "no-dupe-keys": "error",
      "no-undef": "error",
      "no-unreachable": "error",
    },
  },
  {
    files: ["src/**/*.{js,mjs,jsx}", "gatsby-browser.js"],
    ignores: serverModules,
    languageOptions: {
      globals: {
        ...globals.browser,
        process: "readonly", // Gatsby substitutes public environment variables.
      },
    },
    plugins: { "react-hooks": reactHooks },
    rules: { "react-hooks/rules-of-hooks": "error" },
  },
  {
    files: [
      ...serverModules,
      "{scripts,tests}/**/*.{js,mjs}",
      "gatsby-ssr.js",
      "eslint.config.mjs",
    ],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ["gatsby-{config,node}.js", "tailwind.config.js"],
    languageOptions: { globals: globals.node, sourceType: "commonjs" },
  },
  {
    files: ["src/api/attendance.js"],
    // Gatsby bundles this legacy function's mixed require and export syntax.
    languageOptions: { globals: { require: "readonly" } },
  },
  {
    files: ["src/components/eventItem.js"],
    // The existing exhaustive-deps directive applies to Gatsby's development lint.
    linterOptions: { reportUnusedDisableDirectives: "off" },
  },
];
