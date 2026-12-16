import { oxlintConfig } from "@adamhl8/configs"
import { defineConfig } from "oxlint"

const config = oxlintConfig({
  rules: {
    // Allow four, because a step's handler and helpers take `ctx`, then each value the step works with.
    "eslint/max-params": ["error", { max: 4 }],
  },
  overrides: [
    {
      // Turn this off here, because the rule reports at the file's first character, before a comment can suppress it.
      // The declaration has to be a script, because `declare module` in a module fails.
      files: ["src/__tests__/fixtures/tsinfra.d.ts"],
      rules: { "import/unambiguous": "off" },
    },
    {
      // Hold tsinfra's own integrations to what a script's own integration can import.
      // List both `#*` and `#*/**`, because `#*` matches only a path with no folder, like `#utils.ts`.
      files: ["src/integrations/**"],
      excludeFiles: ["src/integrations/**/__tests__/**"],
      rules: {
        // Allow only the entry point, so an integration still can't import another integration's `index.ts`.
        "package-boundaries/no-index-imports": ["error", { allow: ["index.ts"] }],
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["#*", "#*/**", "!#index.ts", "!#integrations/**"],
                message: "An integration imports only from #index.ts, the way a script's own integration does.",
              },
            ],
          },
        ],
      },
    },
  ],
})

export default defineConfig(config)
