# Integrations

An integration is a set of functions that take `h` and call steps to set up one specific program, service, or piece of config. tsinfra ships them as imports, one export path for each, so a script imports only the integrations it uses:

```ts
import { fileHandlers } from "tsinfra/integrations/macos/file-handlers"
```

<!-- toc -->

- [How integrations work](#how-integrations-work)
- [macOS defaults](#macos-defaults)
  - [Hotkeys](#hotkeys)
- [macOS file handlers](#macos-file-handlers)
  - [Extensions and types](#extensions-and-types)
  - [Choosing extensions from an app](#choosing-extensions-from-an-app)
- [macOS power](#macos-power)

<!-- tocstop -->

## How integrations work

- **An integration is ordinary script code.** It takes `h` and calls steps on it, the same steps a script calls, so it shows in the report as those steps. A script can write its own the same way (see [Steps](./steps.md#run)). tsinfra's own integrations use only what `tsinfra` exports, so a script's own integration can do anything they do.
- **Each one has its own export path** under `tsinfra/integrations/`, named for what it sets up, like `tsinfra/integrations/macos/file-handlers`. An export path can hold helpers that go with its integration, like a function that reads what an app supports.
- **An integration that works on one platform checks the host first,** with [`h.facts.platform`](./steps.md#facts), and throws when the host is on another, like `'fileHandlers' needs a 'darwin' host, but this host is 'linux'`. So `plan` and `apply` both stop the host script there, before the integration's steps.
- **An integration that keeps a file on the host,** like a helper a program it runs needs, puts it in a folder named for the integration under [`h.meta.tsinfraDirectory`](./transport.md#saved-state), like `~/.tsinfra/brew/`.
- **A mistake in what a script passes throws,** like an extension listed under two apps. It fails the host the way any error in a host script does (see [Steps](./steps.md#failure)).
- **An integration with a fixed step name can be called once per host,** because a change step's name must be unique in a host script (see [Steps](./steps.md#steps)).

The integrations that might ship next are in [the roadmap](./roadmap.md#integration-ideas).

## macOS defaults

`tsinfra/integrations/macos/defaults` sets `defaults` keys on a Mac. It checks that the host is a Mac, then runs one [`ensure`](./steps.md#ensure) step, named `macOS defaults`.

```ts
import { data, macosDefaults } from "tsinfra/integrations/macos/defaults"

const defaults = await macosDefaults(h, {
  NSGlobalDomain: { AppleShowAllExtensions: true, KeyRepeat: 2 },
  "com.apple.dock": { autohide: true, tilesize: 48 },
  "com.apple.finder": { FXPreferredViewStyle: "Nlsv" },
  currentHost: { "com.apple.controlcenter": { BatteryShowPercentage: true } },
})

await h.run("Restart Dock and Finder", { after: [defaults], command: "killall Dock Finder" })
```

- **Give each key under its domain,** as `{ domain: { key: value } }`. `NSGlobalDomain` is the global domain, which `defaults write -g` writes. A key that `defaults -currentHost` reads goes under `currentHost`, because it belongs to the Mac's hardware.
- **A value keeps its type.** A boolean is written as a bool, a whole number as an integer, any other number as a float, and a string, an array, and a dict as themselves. Wrap binary data's base64 in `data()`, like `data("AAEC")`. It takes what `defaults export` prints, line breaks and all.
- **The plan compares types too,** so `true` and `1` differ. It reads through the `CFPreferences` API, not `defaults read`, because `defaults read` prints a bool as `1` and cuts data short.
- **A dict sets only the entries it lists,** at every level, and leaves the rest of the stored dict alone. An array is replaced whole.
- **`null` removes a key,** or an entry in a dict. A key the script stops listing stays as it was.
- **Restart the apps that read the keys yourself.** Many apps, like the Dock and Finder, read their defaults only at launch. Which ones need a restart depends on the keys, so the integration leaves it to a [`run`](./steps.md#run) with `after`, like above. `killall` exits 1 for an app that isn't running, and an app that macOS doesn't relaunch stays quit.
- **A sandboxed app's domain works too.** Its defaults live in its container, and the step reads and writes them there. `currentHost` keys for one fail the step, because `CFPreferences` ignores the host scope for a container, so they would land with its other keys.
- **A key stored as a 32-bit float** compares at its own precision, so a wanted `0.2` matches a stored `0.2`, like the Dock's `autohide-delay`.
- **A key set only in the other host scope logs a warning,** like `'showClock' in 'com.example.app' is set only with -currentHost, so it probably belongs under currentHost`.
- **To find a setting's key,** save `defaults read` and `defaults -currentHost read` before and after you change it in System Settings, and compare them.

### Hotkeys

`hotkeys` sets macOS's keyboard shortcuts, the ones under Keyboard Shortcuts in System Settings, by name:

```ts
await macosDefaults(h, {
  hotkeys: {
    showSpotlightSearch: { enabled: false },
    askSiriAboutActiveWindow: { enabled: true, shortcut: ["control", "option", "command", "`"] },
  },
})
```

- **Name each hotkey by its label in System Settings,** in camel case, like `showSpotlightSearch` for "Show Spotlight search". The names come from the shortcut tables in macOS, and the type lists every one.
- **`enabled` turns a hotkey on or off, and `shortcut` sets its keys:** any of `control`, `option`, `shift`, and `command`, then the character the key types without Shift on the host's keyboard layout, like `/` for `?`. Without `shortcut`, the hotkey keeps the keys it has.
- **A `shortcut` reads the host's keyboard layout** to find its key, with an `h.read` that runs before the step, in `plan` too.
- **Changed hotkeys apply right away,** because the step runs macOS's `activateSettings -u` after it writes them. Otherwise macOS would pick them up at the next login.
- **A hotkey under `hotkeys` wins over the same one under `com.apple.symbolichotkeys`.** Set a hotkey there by its ID, in `AppleSymbolicHotKeys`, only when `hotkeys` can't name it.

## macOS file handlers

`tsinfra/integrations/macos/file-handlers` sets which app opens each file extension on a Mac. It checks that the host is a Mac, then runs one [`manual`](./steps.md#manual) step, named `File handlers`.

```ts
import { fileHandlers } from "tsinfra/integrations/macos/file-handlers"

await fileHandlers(
  h,
  {
    "/Applications/Keka.app": ["zip", "7z", "rar"],
    "/System/Applications/Preview.app": ["pdf"],
  },
  { needs: [brew] },
)
```

- **Give the path to the app**, then its extensions without dots.
- **Pass the step that installs the apps as `needs`.** On a fresh Mac the plan then waits for it (see [Waiting on earlier steps](./needs.md)). Without `needs`, the plan fails on an app that isn't installed yet.
- **List only what another app would open.** An app usually gets a type by itself when no other app claims it.
- **macOS asks before each change.** Apply sends every change at once, then prompts you on the terminal while you approve them in macOS's prompts. The step checks every 2 seconds, and moves on once every change has taken effect. Press Enter to check right away. Nothing can approve for you. One of macOS's prompts can cover more than one extension. When you keep the current app, press Ctrl-D to skip the host, and the step fails with the extensions left. In `plan`, the step shows this as `may prompt:`, because macOS may apply the changes without asking.
- **The plan fails** when an app isn't installed, an extension is listed under two apps, or macOS doesn't know the extension.
- **It goes through the Launch Services API, not the `LSHandlers` plist.** macOS keeps handlers in memory and overwrites edits to the plist, so an edit there looks set until macOS next saves, then vanishes.

### Extensions and types

macOS gives each extension one content type, and an app opens types. So listing an extension sets the app for its type.

- **Extensions that share a type move together.** `jpg` and `jpeg` are the same type, so they can't be listed under different apps.
- **macOS goes by the extension, not by what's inside the file.** A TypeScript file and an MPEG video can both end in `ts`, and both open in the app you list `ts` under.
- **An app can define an extension's type**, so the type can change when you install another app. That shows as drift, and the next apply sets the new type.
- **An extension no app or macOS defines can't be set**, like `tsx`.
- **Folders can't be set**, because macOS only lets Finder handle them. Setting the `NSFileViewer` default sends Reveal in Finder to another app, but folders opened from the Desktop or the Dock still open in Finder.
- **An app set for a single file in Finder's Get Info still wins** for that file.

### Choosing extensions from an app

An app lists what it opens in its `Info.plist`. Two helpers read it, for a script that sets an app for everything of one kind instead of listing extensions by hand:

```ts
import { fileHandlers, readInfoPlist, readKnownExtensions } from "tsinfra/integrations/macos/file-handlers"

const documentTypes = await readInfoPlist(h, "/Applications/Keka.app", "CFBundleDocumentTypes")
const listed = documentTypes === undefined ? [] : toKekaExtensions(documentTypes)

await fileHandlers(h, { "/Applications/Keka.app": await readKnownExtensions(h, listed) }, { needs: [brew] })
```

- **`readInfoPlist(h, appPath, key)`** returns a key of the app's `Info.plist`, or `undefined` when there's no app at the path, like before the step that installs it. It throws when the app doesn't have the key. The value is `unknown`, so validate it before you use it.
- **`readKnownExtensions(h, extensions)`** returns the ones macOS has a content type for. An app can list an extension that nothing defines, and `fileHandlers` refuses those.
- **No one rule finds what an app opens.** Some apps rank types they only view as their default, so read the key that fits the app, like `UTImportedTypeDeclarations` or `CFBundleDocumentTypes`, and filter it in your own function, like `toKekaExtensions` here.
- **Both read the host straight away,** like `h.read`. So on a fresh Mac, an app that isn't installed yet gives no extensions in `plan`, and the step installs nothing for it until the next apply.

## macOS power

`tsinfra/integrations/macos/power` sets `pmset` settings on a Mac, for each power source. It checks that the host is a Mac, then runs one [`ensure`](./steps.md#ensure) step, named `Power settings`.

```ts
import { powerSettings } from "tsinfra/integrations/macos/power"

await powerSettings(h, {
  ac: { sleep: 0, displaysleep: 10 },
  battery: { sleep: 1, displaysleep: 2 },
})
```

- **Give each setting under its power source,** `ac` or `battery`, by the key `pmset -g custom` prints, like `displaysleep`, with a number.
- **It reads `pmset -g custom` before the step,** with an `h.read` that runs in `plan` too, and skips any setting the Mac doesn't report. `pmset` exits 0 for a setting the Mac can't hold and saves nothing, so the step would show drift on every run.
- **A skipped setting logs,** as info under a power source the Mac doesn't have, like `battery` on a Mac mini, and as a warning for a key `pmset` doesn't report, which is usually a typo. A typo doesn't throw, unlike other mistakes in what a script passes, because some keys exist only on some Macs, like `powermode`, so one script can serve several Macs.
- **The fix runs `sudo pmset`,** once for each power source with a change, so the host needs sudo (see [Transport](./transport.md#sudo)).
