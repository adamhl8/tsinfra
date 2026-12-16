import { knipConfig } from "@adamhl8/configs"

const config = knipConfig({
  // Name these as entries, because they run by path from `bask.ts`, `setup.sh`, and `tstyche`, so nothing imports them.
  entry: [
    "report-preview.ts",
    "src/**/*.docker.ts",
    "src/**/*.tst.ts",
    // Mark the hotkeys generator as production, because it builds `ids.json`, which ships.
    "src/integrations/macos/defaults/hotkeys/generate.ts!",
  ],
})

export default config
