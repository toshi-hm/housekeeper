export default {
  locales: ["ja", "en"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    ignore: ["src/**/*.stories.tsx", "src/**/*.test.{ts,tsx}"],
    output: "src/locales/{{language}}/{{namespace}}.json",
    defaultNS: "common",
    // Static extraction cannot prove every dynamic lookup; preserve all existing translations.
    removeUnusedKeys: false,
    sort: true,
  },
};
