import { describe, expect, it } from "bun:test"
import path from "node:path"
import process from "node:process"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import { attempt, isErr, messageChain } from "ts-explicit-errors"

import {
  createFakeToolSession,
  createSessionWithFacts,
  createWrappedSession,
  getFailedCommandOutput,
  getStepRecords,
  writeFakeTool,
} from "#core/__tests__/session.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { Printer, PrintersOptions } from "#integrations/printers/index.ts"
import { printers } from "#integrations/printers/index.ts"
import type { Mode } from "#mode.ts"

const FAKE_CUPS = path.join(import.meta.dir, "fixtures/fake-cups.sh")
const TIMEOUT_MS = 30_000

const OFFICE_URI = "dnssd://Office%20Printer._ipps._tcp.local./?uuid=00000000-0000-1000-8000-000000000000"
const LABEL_URI = "ipps://label-printer.lan/ipp/print"
const IPP2PPD = "/System/Library/Printers/Libraries/ipp2ppd"
const AIRPRINT_TEMPLATE =
  "/System/Library/Frameworks/ApplicationServices.framework/Versions/A/Frameworks/PrintCore.framework/Versions/A/Resources/AirPrint.ppd"

// The path of the temp driver file an add passes to `lpadmin`.
const DRIVER_OPTION = / -P (?<driverPath>\S+) /v

/** What the fake CUPS starts with. */
interface FakeCupsState {
  /** Each printer's URI and description, by name. */
  printers?: Record<string, Printer>
  /** The server's default. */
  defaultPrinter?: string
  /** MacOS's `UseLastPrinter`, which is unset when omitted. */
  usesLastPrinter?: boolean
  /** The URIs whose device is off, so adding a printer for one fails. */
  unreachable?: string[]
}

const createFakeCups = async (fakeCupsState: FakeCupsState = {}) => {
  const { printers: fakePrinters = {}, defaultPrinter, usesLastPrinter, unreachable = [] } = fakeCupsState
  const stateDir = await makeTempDir()
  const writes = Object.entries(fakePrinters).flatMap(([name, { uri, description }]) => [
    bun.write(path.join(stateDir, "printers", name, "uri"), `${uri}\n`),
    bun.write(path.join(stateDir, "printers", name, "description"), `${description}\n`),
  ])
  if (defaultPrinter !== undefined) writes.push(bun.write(path.join(stateDir, "default"), `${defaultPrinter}\n`))
  if (usesLastPrinter !== undefined)
    writes.push(bun.write(path.join(stateDir, "use-last-printer"), usesLastPrinter ? "1\n" : "0\n"))
  writes.push(bun.write(path.join(stateDir, "unreachable"), unreachable.map((uri) => `${uri}\n`).join("")))
  await Promise.all(writes)
  return stateDir
}

/** Returns the calls the fix made, leaving out the reads the check made. */
const readFixCalls = async (stateDir: string) => {
  const log = bun.file(path.join(stateDir, "calls.log"))
  if (!(await log.exists())) return []
  const calls = (await log.text()).trim().split("\n")
  return calls.filter((call) => !call.startsWith("lpstat ") && !call.startsWith("defaults read "))
}

/** Returns what the fake CUPS has after a run: each printer's URI and description, and what `lpstat -d` would print. */
const readFakeCups = async (stateDir: string) => {
  const printersDir = path.join(stateDir, "printers")
  const names = await Array.fromAsync(new bun.Glob("*").scan({ cwd: printersDir, onlyFiles: false }))
  const readValue = async (...parts: string[]) => (await bun.file(path.join(stateDir, ...parts)).text()).trim()
  const readPrinter = async (name: string) => {
    const printer = {
      uri: await readValue("printers", name, "uri"),
      description: await readValue("printers", name, "description"),
    }
    return [name, printer] as const
  }
  const hostPrinters = Object.fromEntries(await Promise.all(names.toSorted().map(readPrinter)))
  const { stdout } = await bun.$`sh ${FAKE_CUPS} lpstat -d`.env({ ...process.env, CUPS_STATE: stateDir }).quiet()
  return { printers: hostPrinters, lpstatDefault: stdout.toString().trim() }
}

const runWithFakeCups = async <P extends Record<string, Printer>>(
  mode: Mode,
  stateDir: string,
  wantedPrinters: P,
  options?: PrintersOptions<P>,
) => {
  const runFakeCups = (tool: string) => `CUPS_STATE='${stateDir}' exec sh '${FAKE_CUPS}' ${tool} "$@"`
  const fakeTools = {
    lpstat: runFakeCups("lpstat"),
    lpadmin: runFakeCups("lpadmin"),
    lpoptions: runFakeCups("lpoptions"),
    defaults: runFakeCups("defaults"),
    ipp2ppd: runFakeCups("ipp2ppd"),
    // Skip `-n`, because tsinfra's `sudo` shell function adds it for passwordless sudo.
    sudo: '[ "$1" = -n ] && shift\nFAKE_SUDO=1 exec "$@"',
  }
  const binDir = await makeTempDir()
  await Promise.all(Object.entries(fakeTools).map(async ([name, body]) => writeFakeTool(binDir, name, body)))
  const { host: h, hostRecord } = await createWrappedSession(mode, (transport) => async (cmd) => {
    // Swap `IPP2PPD` for the fake in the command itself, because a fake on `PATH` can't stand in for a full path.
    const fakedCmd = cmd.replaceAll(IPP2PPD, path.join(binDir, "ipp2ppd"))
    return transport(`PATH='${binDir}':"$PATH"\n${fakedCmd}`)
  })
  const result = await attempt(async () => printers(h, wantedPrinters, options))
  const statuses = getFinishedStepRecords(hostRecord).map(({ name, status }) => [name, status])
  return { result, statuses }
}

const OFFICE_PRINTERS = { Office_Printer: { uri: OFFICE_URI, description: "Office Printer" } }

describe("printers", () => {
  it(
    "should change only a printer's URI or description",
    async () => {
      const stateDir = await createFakeCups({
        printers: {
          Office_Printer: { uri: "ipp://old-office.lan/ipp/print", description: "Office Printer" },
          Label_Printer: { uri: LABEL_URI, description: "Old Label" },
        },
      })
      const wantedPrinters = {
        ...OFFICE_PRINTERS,
        Label_Printer: { uri: LABEL_URI, description: "Label Printer" },
      }
      await runWithFakeCups("apply", stateDir, wantedPrinters)

      expect(await readFixCalls(stateDir)).toStrictEqual([
        `sudo lpadmin -p Office_Printer -v ${OFFICE_URI}`,
        "sudo lpadmin -p Label_Printer -D Label Printer",
      ])
    },
    TIMEOUT_MS,
  )

  it(
    "should remove a printer the script doesn't list",
    async () => {
      const stateDir = await createFakeCups({
        printers: { ...OFFICE_PRINTERS, Old_Printer: { uri: "ipp://old.lan/ipp/print", description: "Old Printer" } },
      })
      await runWithFakeCups("apply", stateDir, OFFICE_PRINTERS)

      expect(await readFixCalls(stateDir)).toStrictEqual(["sudo lpadmin -x Old_Printer"])
      expect(Object.keys((await readFakeCups(stateDir)).printers)).toStrictEqual(["Office_Printer"])
    },
    TIMEOUT_MS,
  )

  it(
    "should set the server's and this user's default, so it wins over the user's own",
    async () => {
      const stateDir = await createFakeCups({
        printers: { ...OFFICE_PRINTERS, Label_Printer: { uri: LABEL_URI, description: "Label Printer" } },
        defaultPrinter: "Label_Printer",
        usesLastPrinter: false,
      })
      await bun.write(path.join(stateDir, "user-default"), "Label_Printer\n")
      const wantedPrinters = { ...OFFICE_PRINTERS, Label_Printer: { uri: LABEL_URI, description: "Label Printer" } }
      const apply = await runWithFakeCups("apply", stateDir, wantedPrinters, { default: "Office_Printer" })
      const plan = await runWithFakeCups("plan", stateDir, wantedPrinters, { default: "Office_Printer" })

      expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
      expect((await readFixCalls(stateDir)).filter((call) => !call.startsWith("defaults "))).toStrictEqual([
        "sudo lpadmin -d Office_Printer",
        "lpoptions -d Office_Printer",
      ])
      expect((await readFakeCups(stateDir)).lpstatDefault).toBe("system default destination: Office_Printer")
      expect(plan.statuses).toStrictEqual([["Printers", "unchanged"]])
    },
    TIMEOUT_MS,
  )

  it(
    "should plan the changes and make none",
    async () => {
      const stateDir = await createFakeCups({
        printers: { Old_Printer: { uri: "ipp://old.lan/ipp/print", description: "Old Printer" } },
      })
      const plan = await runWithFakeCups("plan", stateDir, OFFICE_PRINTERS, { default: "Office_Printer" })

      expect(plan.statuses).toStrictEqual([["Printers", "changed"]])
      expect(await readFixCalls(stateDir)).toStrictEqual([])
    },
    TIMEOUT_MS,
  )

  it(
    "should fail the check, rather than read no printers, when lpstat isn't there",
    async () => {
      const { host: h } = await createFakeToolSession("plan", { lpstat: "echo 'lpstat: not found' >&2\nexit 127" })
      const result = await attempt(async () => printers(h, OFFICE_PRINTERS))

      expect(isErr(result) ? messageChain(result) : result).toContain("'lpstat -v' failed with exit code 127")
    },
    TIMEOUT_MS,
  )
})

// Only on macOS, because preparation reads the platform before the fake tools go on `PATH`.
describe.skipIf(process.platform !== "darwin")("printers on macOS", () => {
  it(
    "should add a printer with the AirPrint driver ipp2ppd builds, and remove the driver file after",
    async () => {
      const stateDir = await createFakeCups()
      const apply = await runWithFakeCups("apply", stateDir, OFFICE_PRINTERS)
      const plan = await runWithFakeCups("plan", stateDir, OFFICE_PRINTERS)
      const calls = await readFixCalls(stateDir)
      const driverPath = DRIVER_OPTION.exec(calls.join("\n"))?.groups?.["driverPath"] ?? ""

      expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
      expect(calls).toStrictEqual([
        `ipp2ppd ${OFFICE_URI} ${AIRPRINT_TEMPLATE}`,
        `sudo lpadmin -p Office_Printer -E -v ${OFFICE_URI} -P ${driverPath} -D Office Printer -o printer-is-shared=false`,
      ])
      expect(await bun.file(driverPath).exists()).toBe(false)
      expect(await bun.file(path.join(stateDir, "printers/Office_Printer/ppd")).text()).toContain("*APAirPrint: True")
      expect(plan.statuses).toStrictEqual([["Printers", "unchanged"]])
    },
    TIMEOUT_MS,
  )

  it(
    "should fail the step with ipp2ppd's error, and leave no printer, when the device is off",
    async () => {
      const stateDir = await createFakeCups({ unreachable: [OFFICE_URI] })
      const { result } = await runWithFakeCups("apply", stateDir, OFFICE_PRINTERS)

      expect(getFailedCommandOutput(result)?.stderr).toContain("INFO: Unable to find printer.")
      expect(await readFixCalls(stateDir)).toStrictEqual([
        `ipp2ppd ${OFFICE_URI} ${AIRPRINT_TEMPLATE}`,
        "sudo lpadmin -x Office_Printer",
      ])
      expect((await readFakeCups(stateDir)).printers).toStrictEqual({})
    },
    TIMEOUT_MS,
  )

  it(
    "should turn off following the last printer used for a default printer",
    async () => {
      const stateDir = await createFakeCups({ printers: OFFICE_PRINTERS, defaultPrinter: "Office_Printer" })
      const apply = await runWithFakeCups("apply", stateDir, OFFICE_PRINTERS, { default: "Office_Printer" })

      expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
      expect(await readFixCalls(stateDir)).toStrictEqual([
        "defaults write org.cups.PrintingPrefs UseLastPrinter -bool false",
        "sudo lpadmin -d Office_Printer",
        "lpoptions -d Office_Printer",
      ])
    },
    TIMEOUT_MS,
  )

  it(
    "should follow the last printer used, and leave CUPS' default alone",
    async () => {
      const stateDir = await createFakeCups({
        printers: OFFICE_PRINTERS,
        defaultPrinter: "Office_Printer",
        usesLastPrinter: false,
      })
      const apply = await runWithFakeCups("apply", stateDir, OFFICE_PRINTERS, { default: "last used" })
      const plan = await runWithFakeCups("plan", stateDir, OFFICE_PRINTERS, { default: "last used" })

      expect(await readFixCalls(stateDir)).toStrictEqual([
        "defaults write org.cups.PrintingPrefs UseLastPrinter -bool true",
      ])
      expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
      expect(plan.statuses).toStrictEqual([["Printers", "unchanged"]])
    },
    TIMEOUT_MS,
  )

  it(
    "should fail the check, rather than read the key as unset, when defaults fails another way",
    async () => {
      const { host: h } = await createFakeToolSession("plan", { lpstat: "exit 0", defaults: "exit 2" })
      const result = await attempt(async () => printers(h, OFFICE_PRINTERS, { default: "Office_Printer" }))

      expect(isErr(result) ? messageChain(result) : result).toContain(
        "'defaults read org.cups.PrintingPrefs UseLastPrinter' failed with exit code 2",
      )
    },
    TIMEOUT_MS,
  )
})

// Only on Linux, because preparation reads the platform before the fake tools go on `PATH`.
describe.skipIf(process.platform !== "linux")("printers on Linux", () => {
  it(
    "should add every printer with IPP Everywhere on a host with none, and plan no change after",
    async () => {
      const stateDir = await createFakeCups()
      const wantedPrinters = { ...OFFICE_PRINTERS, Label_Printer: { uri: LABEL_URI, description: "Label Printer" } }
      const apply = await runWithFakeCups("apply", stateDir, wantedPrinters)
      const plan = await runWithFakeCups("plan", stateDir, wantedPrinters)

      expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
      expect(await readFixCalls(stateDir)).toStrictEqual([
        `sudo lpadmin -p Office_Printer -E -v ${OFFICE_URI} -m everywhere -D Office Printer`,
        `sudo lpadmin -p Label_Printer -E -v ${LABEL_URI} -m everywhere -D Label Printer`,
      ])
      expect((await readFakeCups(stateDir)).printers).toStrictEqual({
        Label_Printer: { uri: LABEL_URI, description: "Label Printer" },
        Office_Printer: { uri: OFFICE_URI, description: "Office Printer" },
      })
      expect(plan.statuses).toStrictEqual([["Printers", "unchanged"]])
    },
    TIMEOUT_MS,
  )

  it(
    "should fail the step with lpadmin's error and remove the raw queue CUPS leaves, when the device is off",
    async () => {
      const stateDir = await createFakeCups({ unreachable: [OFFICE_URI] })
      const { result } = await runWithFakeCups("apply", stateDir, OFFICE_PRINTERS)

      expect(getFailedCommandOutput(result)?.stderr).toContain(`lpadmin: Unable to connect to "${OFFICE_URI}"`)
      expect(await readFixCalls(stateDir)).toStrictEqual([
        `sudo lpadmin -p Office_Printer -E -v ${OFFICE_URI} -m everywhere -D Office Printer`,
        "sudo lpadmin -x Office_Printer",
      ])
      expect((await readFakeCups(stateDir)).printers).toStrictEqual({})
    },
    TIMEOUT_MS,
  )
})

/** Runs `printers` on a Linux host, checks that it stopped before any step, and returns its error. */
const expectRefused = async (
  wantedPrinters: Record<string, Printer>,
  options: PrintersOptions<typeof wantedPrinters>,
) => {
  const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "linux" })
  const result = await attempt(async () => printers(h, wantedPrinters, options))

  expect(getStepRecords(hostRecord)).toStrictEqual([])

  return isErr(result) ? result.message : result
}

describe("printers' input", () => {
  it("should refuse a printer name CUPS refuses, before any step", async () => {
    const message = `'printers' takes a printer name of up to 127 bytes, without spaces, control characters, or any of / \\ ? ' " # @, but got`
    // 64 two-byte characters make 128 bytes.
    const badNames = [
      "Office Printer",
      "Office/Printer",
      "Office#1",
      "Office@server",
      "Office\tPrinter",
      "",
      "é".repeat(64),
    ]

    for (const badName of badNames) {
      const wantedPrinters = { [badName]: { uri: OFFICE_URI, description: "Office Printer" } }

      // oxlint-disable-next-line no-await-in-loop - check one name at a time, so a failure names it
      expect(await expectRefused(wantedPrinters, {})).toBe(`${message} '${badName}'`)
    }
  })

  it("should refuse two names that differ only in case, because CUPS takes them as one printer", async () => {
    const wantedPrinters = {
      Office_Printer: { uri: OFFICE_URI, description: "Office Printer" },
      office_printer: { uri: OFFICE_URI, description: "Office Printer" },
    }

    expect(await expectRefused(wantedPrinters, {})).toBe(
      "'printers' lists one printer twice, as 'Office_Printer' and 'office_printer', because CUPS ignores case in a printer's name",
    )
  })

  it("should refuse an empty description, or one with a line break", async () => {
    const message =
      "'printers' takes a description that isn't empty and has no line breaks, for printer 'Office_Printer'"

    expect(await expectRefused({ Office_Printer: { uri: OFFICE_URI, description: "" } }, {})).toBe(message)
    expect(await expectRefused({ Office_Printer: { uri: OFFICE_URI, description: "a\nb" } }, {})).toBe(message)
  })

  it("should refuse a default that isn't one of the printers", async () => {
    expect(await expectRefused(OFFICE_PRINTERS, { default: "Label_Printer" })).toBe(
      "'printers' takes a default that's one of its printers or 'last used', but got 'Label_Printer'",
    )
  })

  it("should refuse following the last printer used on Linux", async () => {
    expect(await expectRefused(OFFICE_PRINTERS, { default: "last used" })).toBe(
      "'printers' can follow the last printer used only on a 'darwin' host, but this host is 'linux'",
    )
  })
})
