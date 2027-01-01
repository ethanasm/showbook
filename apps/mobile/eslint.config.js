// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    // Parity with apps/web/eslint.config.mjs, which disables these same
    // three React-Compiler-era hooks rules. eslint-config-expo ships them
    // on by default, but they flag a large set of legitimate patterns
    // (synchronous setState in effects for derived/reset state, ref writes
    // during render). The web surface already opts out; keep both surfaces
    // consistent rather than enforcing the rules on mobile only.
    rules: {
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
    },
  },
  {
    // Metro doesn't tree-shake, so the lucide barrel ships every icon
    // (~2 MB of JS). lib/icons.ts deep-imports the ones the app uses.
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "lucide-react-native",
              message: "Import icons from '@/lib/icons' (add new ones there); the barrel bundles every lucide icon.",
            },
          ],
          // `lucide-react-native/icons` is a second full barrel, and stray
          // per-icon deep imports skip the component-test icon stub.
          patterns: [
            {
              group: ["lucide-react-native/*"],
              message: "Import icons from '@/lib/icons' (add new ones there).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["lib/icons.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    ignores: ["dist/*", "native-preview/*"],
  }
]);
