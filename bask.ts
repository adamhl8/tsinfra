import { task } from "@adamhl8/bask"
import { lint, test } from "@adamhl8/configs/bask"
import bun, { Glob } from "bun"

export * from "@adamhl8/configs/bask"

// Sync the TOCs under `docs/` before `lint` so oxfmt formats them.
// The base task only syncs README.md's TOC.
lint.before(async ({ sh }) => {
  const files = await Array.fromAsync(new Glob("docs/*.md").scan())
  await Promise.all(files.map(async (file) => sh`markdown-toc -i --bullets '-' --maxdepth 3 ${file}`))
})

export const reportPreview = task(
  { desc: "Print the report with every element and every kind of line tsinfra writes at least once" },
  async ({ sh }) => {
    await sh`bun report-preview.ts`
  },
)

const HOTKEYS_DIR = "src/integrations/macos/defaults/hotkeys"

export const hotkeysGenerate = task(
  { desc: "Generate the IDs of macOS's hotkeys from the shortcut tables of the Mac it runs on" },
  async ({ sh }) => {
    await sh`bun ${HOTKEYS_DIR}/generate.ts`
    await sh`oxfmt ${HOTKEYS_DIR}/ids.json`
  },
)

// Use one distro per shell: Alpine for busybox, and Debian for dash.
const DOCKER_DISTROS = ["alpine", "debian"]

test.wrap(
  { args: { all: { desc: "Also run the tests that need Linux, real root, and real sudo, in Docker" } } },
  async ({ sh, args, original }) => {
    await original()
    // Run the type tests too, because `bun test` doesn't check types.
    // Run them on the real Node, because TypeScript 7's API reads a Node-only internal of a child process's stdout.
    await sh`tstyche`.bun(false)
    if (!args.all) return
    for (const distro of DOCKER_DISTROS) {
      const image = `oven/bun:${bun.version}-${distro}`
      // oxlint-disable-next-line eslint/no-await-in-loop - run one at a time, so each container's output stays together
      await sh`docker run --rm -v ${import.meta.dir}:/repo:ro ${image} sh /repo/src/__tests__/docker/setup.sh ${distro}`
    }
  },
)
