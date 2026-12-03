import { tsdownConfig } from "@adamhl8/configs"
import { precompile } from "@ark/aot/unplugin"
import { defineConfig } from "tsdown"

const config = tsdownConfig({
  platform: "node",
  entry: ["./src/cli.ts", "./src/integrations/**/index.ts"],
  suppressWarnings: ["TypeScript 7.0 does not yet have a stable API"],
  deps: { onlyBundle: ["arktype"] },
  plugins: [precompile.rolldown()],
})

export default defineConfig(config)
