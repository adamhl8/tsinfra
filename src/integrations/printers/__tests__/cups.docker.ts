import { beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test"
import { rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { $ } from "bun"
import { attempt, isErr, messageChain } from "ts-explicit-errors"

import { createSession } from "#core/__tests__/session.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { Printer, PrintersOptions } from "#integrations/printers/index.ts"
import { printers } from "#integrations/printers/index.ts"
import { parseDevices } from "#integrations/printers/lpstat.ts"
import type { Mode } from "#mode.ts"

// `setup.sh` runs an `ippeveprinter` here, and nothing listens on the port after it.
const PRINTER_URI = "ipp://localhost:8631/ipp/print"
const OFF_PRINTER_URI = "ipp://localhost:8632/ipp/print"

// Allow each test 30 seconds, because it prepares several sessions and real `lpadmin` asks the printer what it supports.
setDefaultTimeout(30_000)

// Reads through a session, because `inspect` keeps the output when `lpstat -v` exits 1 for no printers.
const lpstat = async (args: string) => {
  const { host: h } = await createSession("plan")
  const { stdout } = await h.inspect(`lpstat ${args}`, { env: { LC_ALL: "C" } })
  return stdout
}

const runPrinters = async <P extends Record<string, Printer>>(
  mode: Mode,
  wantedPrinters: P,
  options?: PrintersOptions<P>,
) => {
  const { host: h, hostRecord } = await createSession(mode)
  const result = await attempt(async () => printers(h, wantedPrinters, options))
  const statuses = getFinishedStepRecords(hostRecord).map(({ name, status }) => [name, status])
  return { result, statuses }
}

// Remove every printer and this user's default, because each test starts from a CUPS with none.
beforeEach(async () => {
  const devices = parseDevices(await lpstat("-v"))
  for (const name of Object.keys(devices))
    // oxlint-disable-next-line no-await-in-loop - remove one printer at a time, like the step does
    await $`sudo lpadmin -x ${name}`
  await rm(path.join(os.homedir(), ".cups"), { recursive: true, force: true })
})

describe("printers with real CUPS", () => {
  it("should add printers and set the default with real lpadmin and sudo, and plan no change after", async () => {
    const wantedPrinters = {
      Office_Printer: { uri: PRINTER_URI, description: `Alice's "Office" Printer` },
      Label_Printer: { uri: PRINTER_URI, description: "Label Printer" },
    }
    const apply = await runPrinters("apply", wantedPrinters, { default: "Office_Printer" })
    const plan = await runPrinters("plan", wantedPrinters, { default: "Office_Printer" })

    expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
    expect(plan.statuses).toStrictEqual([["Printers", "unchanged"]])
    expect(await lpstat("-v")).toBe(
      `device for Label_Printer: ${PRINTER_URI}\ndevice for Office_Printer: ${PRINTER_URI}`,
    )
    expect(await lpstat("-l -p Office_Printer")).toContain(`Description: Alice's "Office" Printer`)
    expect(await lpstat("-d")).toBe("system default destination: Office_Printer")
  })

  it("should change a URI and a description, and remove a printer the script doesn't list", async () => {
    await runPrinters("apply", {
      Office_Printer: { uri: PRINTER_URI, description: "Old Office" },
      Old_Printer: { uri: PRINTER_URI, description: "Old Printer" },
    })
    const newUri = "ipp://127.0.0.1:8631/ipp/print"
    const apply = await runPrinters("apply", { Office_Printer: { uri: newUri, description: "Office Printer" } })

    expect(apply.statuses).toStrictEqual([["Printers", "changed"]])
    expect(await lpstat("-v")).toBe(`device for Office_Printer: ${newUri}`)
    expect(await lpstat("-l -p Office_Printer")).toContain("Description: Office Printer")
  })

  it("should fail with lpadmin's error and leave no printer, when the device is off", async () => {
    const { result } = await runPrinters("apply", {
      Office_Printer: { uri: OFF_PRINTER_URI, description: "Office Printer" },
    })

    expect(isErr(result) ? messageChain(result) : result).toContain("lpadmin: Unable to connect to localhost:8632")
    expect(await lpstat("-v")).toBe("")
  })
})
