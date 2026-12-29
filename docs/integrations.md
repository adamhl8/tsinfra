# Integrations

An integration is a set of functions that take `h` and call steps to set up one specific program, service, or piece of config. tsinfra ships them as imports, one export path for each, so a script imports only the integrations it uses:

```ts
import { fileHandlers } from "tsinfra/integrations/macos/file-handlers"
```

<!-- toc -->

- [How integrations work](#how-integrations-work)
- [Homebrew](#homebrew)
- [Bun](#bun)
- [Hostname](#hostname)
- [Printers](#printers)
- [macOS defaults](#macos-defaults)
  - [Hotkeys](#hotkeys)
- [macOS Dock](#macos-dock)
- [macOS file handlers](#macos-file-handlers)
  - [Extensions and types](#extensions-and-types)
  - [Choosing extensions from an app](#choosing-extensions-from-an-app)
- [macOS power](#macos-power)
- [macOS wallpaper](#macos-wallpaper)

<!-- tocstop -->

## How integrations work

- **An integration is ordinary script code.** It takes `h` and calls steps on it, the same steps a script calls, so it shows in the report as those steps. A script can write its own the same way (see [Steps](./steps.md#run)). tsinfra's own integrations use only what `tsinfra` exports, so a script's own integration can do anything they do.
- **Each one has its own export path** under `tsinfra/integrations/`, named for what it sets up, like `tsinfra/integrations/macos/file-handlers`. An export path can hold helpers that go with its integration, like a function that reads what an app supports.
- **An integration that works on one platform checks the host first,** with [`h.facts.platform`](./steps.md#facts), and throws when the host is on another, like `'fileHandlers' needs a 'darwin' host, but this host is 'linux'`. So `plan` and `apply` both stop the host script there, before the integration's steps.
- **An integration that keeps a file on the host,** like a helper a program it runs needs, puts it in a folder named for the integration under [`h.meta.tsinfraDirectory`](./transport.md#saved-state), like `~/.tsinfra/brew/`.
- **A mistake in what a script passes throws,** like an extension listed under two apps. It fails the host the way any error in a host script does (see [Steps](./steps.md#failure)).
- **An integration that sets only what the script lists can be called more than once on a host,** like to keep each app's setup in one place. `macosDefaults`, `fileHandlers`, and `powerSettings` work this way. Their steps have fixed names, so a second call without a `label` fails with `step has the same name, and step names must be unique in a host script` (see [Steps](./steps.md#how-steps-work)). The `label` goes after the step's name, like `{ label: "Dock" }` for `macOS defaults (Dock)`. Don't set one thing differently in two calls, because each apply would undo the first call, and every plan would show drift.
- **An integration that makes something exactly what the script lists can be called once on a host,** like `brewPackages`, because a second call would undo the first. It takes no `label`, and a second call fails with the same error, so list everything in one call.
- **Every integration tsinfra ships takes `needs`,** the earlier steps its own step waits for in `plan` (see [Waiting on earlier steps](./needs.md)), except `brewPackages` and `bunGlobals` for now (see [the roadmap](./roadmap.md#follow-ups)). An integration of your own can leave it out.

The integrations that might ship next are in [the roadmap](./roadmap.md#integration-ideas).

## Homebrew

`tsinfra/integrations/brew` keeps a host's Homebrew packages to exactly what the script lists. It runs one [`ensure`](./steps.md#ensure) step, named `Brew packages`, and with `upgrade`, a second one named `Upgrade brew packages`. Two [runs](./steps.md#run) follow whichever of them changes anything: `Remove unused brew dependencies`, with `brew autoremove`, and `Remove old brew versions and downloads`, with `brew cleanup --prune=all --scrub`. It returns the `Brew packages` result, for the `needs` of steps that use what it installs.

```ts
import { brewPackages } from "tsinfra/integrations/brew"

const brew = await brewPackages(
  h,
  {
    taps: ["user/tap"],
    brews: ["git", "fish", "user/tap/tool"],
    casks: ["firefox"],
    mas: { Xcode: "497799835" },
    uv: ["ruff"],
  },
  { upgrade: true },
)
```

- **It removes what the script doesn't list,** with `brew bundle cleanup`: any tap, formula, cask, App Store app, or uv tool, and any orphaned dependency. `plan` shows each one as extra first. An entry type the script can't list, like a VS Code extension that `brew bundle dump` prints, shows as extra too, because cleanup removes it as well.
- **It installs with `brew bundle install`,** from a Brewfile it sends on stdin. Each tap is trusted, because Homebrew loads formulae and casks only from a trusted tap. It never upgrades a package that's already installed.
- **It marks each extra formula as a dependency before cleanup,** with `brew tab --no-installed-on-request`, so cleanup keeps one that a listed package still needs.
- **An App Store app is matched by its ID,** so its name in the script can differ from the App Store's. The report shows it with both, like `Xcode (497799835)`.
- **A package brew bundle skips counts as installed,** the way `brew bundle check` counts it. The skip lists are the `HOMEBREW_BUNDLE_*_SKIP` variables, from the environment or a `brew.env` file.
- **It updates brew first, with `updateBrew`, which is on by default.** It runs `brew update --force` as a read, so it runs in `plan` too and the plan sees the newest versions. Every brew command gets `HOMEBREW_NO_AUTO_UPDATE`, so brew never updates itself in the middle of a run. With `updateBrew: false`, nothing refreshes the package lists, so installs and upgrades use the lists already on the host until something runs `brew update`, and a formula added since then isn't found.
- **`upgrade: true` upgrades every outdated formula and cask,** with `brew upgrade`, dependencies included, but not App Store apps or uv tools. It leaves out pinned formulae, which `brew upgrade` skips, and casks whose version is `latest`. The plan shows each upgrade as the installed version and the new one, like `2.51.0 -> 2.52.0`. The upgrade step needs `Brew packages`, so a `plan` that installs or removes anything shows it as waiting, and lists the upgrades once the packages are in place (see [Needs](./needs.md)).
- **`greedy: true`,** with `upgrade`, also upgrades casks that update themselves, with `--greedy`. It does nothing without `upgrade`.
- **`force: true`** installs over apps and files brew didn't put there, instead of failing.
- **The runs show what they removed,** as their [output](./steps.md#a-runs-output): a line for each unused dependency, and how much space the cleanup freed. A run that removed nothing shows no output.

  ```
  macbook
    > ran: (run) Remove unused brew dependencies
        output: Uninstalling /opt/homebrew/Cellar/libfoo/1.2.0... (12 files, 3.1MB)
    > ran: (run) Remove old brew versions and downloads
        output: ==> This operation has freed approximately 339.8MB of disk space.
  ```

- **Old formula versions stay until the cleanup run,** so the space it shows includes them. Every brew command gets `HOMEBREW_NO_INSTALL_CLEANUP`, because brew otherwise removes them itself after each install or upgrade. The space leaves out a cask's old version, which the cask's upgrade removes, and what the `Brew packages` step frees when it removes something, because `brew bundle cleanup` runs a `brew cleanup` of its own.
- **Brew's own `sudo` gets the host's password.** Some casks run an installer as root, and brew runs `sudo` itself, which tsinfra's `sudo` function doesn't reach. On a host with a sudo password, it writes an askpass helper to `~/.tsinfra/brew/askpass.sh` and points brew at it, the way [Recipes](./recipes.md#a-program-that-runs-sudo-itself) describes. Only the two `ensure` steps get the password, through `secretEnv`.
- **Casks and App Store apps need a Mac.** On Linux, Homebrew installs taps, formulae, and uv tools, and a script that lists a cask or an App Store app throws before any step.

## Bun

`tsinfra/integrations/bun` keeps a host's global Bun packages to exactly what the script lists, each on the newest version its spec allows. It runs one [`ensure`](./steps.md#ensure) step, named `Bun global packages`, then a [`run`](./steps.md#run) named `Update bun global packages` on every apply. It returns the `Bun global packages` result, for the `needs` of steps that use what it installs.

```ts
import { bunGlobals } from "tsinfra/integrations/bun"

await bunGlobals(h, ["typescript", "pnpm@11", "@scope/tool@^2"])
```

- **A spec is a package name, or a name with a range or a tag,** the way `bun add` takes it. A bare name wants the `latest` tag, and `pnpm@11` wants the newest `11.x`. The plan shows each upgrade under its spec, like `pnpm@11: 11.29.0 -> 11.29.1`.
- **It reads each spec's newest version before the step,** with `bun info <spec> version`, so `plan` asks the npm registry too.
- **It removes what the script doesn't list,** with `bun remove -g`. `plan` shows each one as extra first.
- **It installs and upgrades with `bun add -g`, then `bun update -g`,** both with only the specs that need it, like `bun update -g pnpm@11`. `bun add` leaves a package alone when its installed version already matches the spec's range, so `bun update` moves it to the newest. It also keeps a package on its spec's tag, like `typescript@beta`, when a newer version is out. A bare name moves past the range `bun add` saved before, like from `0.18.0` to `0.19.0`, because `bun add` saves a new one.
- **Every apply runs `bun update -g`,** so the packages' dependencies move to the newest versions their ranges allow, even when every listed package is current. The run's [output](./steps.md#a-runs-output) is a line for each package that moved, like `^ ansi-styles 4.2.0 -> 4.3.0 (v7.0.0 available)`, and it shows none when nothing did. `plan` shows the run only from `-v`, like any run with `after: "always"` (see [Steps](./steps.md#run)). It can raise a caret range in the global `package.json`, like `^2.11.13` to `^2.11.17`.
- **Each package is listed once.** Two specs for the same package, like `pnpm` and `pnpm@11`, throw before any step.

## Hostname

`tsinfra/integrations/hostname` sets a host's name, on macOS or Linux. It runs one [`ensure`](./steps.md#ensure) step, named `Hostname`, and on Linux a second one, named `Hostname resolves`. It returns the `Hostname` result.

```ts
import { hostname } from "tsinfra/integrations/hostname"

await hostname(h, "sonarr")
await hostname(h, "alice-laptop", { displayName: "Alice's Laptop" })
```

- **`name` is the network name,** the one `hostname` prints and a shell prompt shows. It must be letters, digits, and hyphens, up to 63 characters, not starting or ending with a hyphen, so a name with a dot, like `sonarr.lan`, throws before any step. macOS's Bonjour name takes nothing else.
- **`displayName` is the name people see,** and it can hold any text. Without it, that name is left alone.
- **On macOS,** `name` sets `HostName` and `LocalHostName`, the Bonjour name in `alice-laptop.local`, and `displayName` sets `ComputerName`, which AirDrop, the Sharing settings, and Finder show. It uses `sudo scutil --set`.
- **On Linux,** `name` sets the static hostname, which also sets the running one, and `displayName` sets the pretty hostname, which GNOME shows as the device name and Bluetooth uses. It uses `sudo hostnamectl`, so it needs systemd 249 or later, and fails on a host without it, like Alpine. On a cloud image, cloud-init can set the name again at boot, unless its config has `preserve_hostname: true`.
- **On Linux, it makes sure the host resolves its own name,** because otherwise every `sudo` prints `unable to resolve host <name>`. The `Hostname resolves` step checks with `getent hosts`, and when the name doesn't resolve, maps it to `127.0.1.1` in `/etc/hosts`, the way Debian and Ubuntu do, on the line that's already there for it or a new one. A host that resolves its own name already, like Fedora through systemd's `myhostname`, keeps its file as it is. The step waits for the rename, so `plan` shows it as waiting while the name would change. macOS resolves its own names through Bonjour, so it has no such step.
- **A name that isn't set shows as missing** in the plan, like `HostName` on a Mac that never set it.

## Printers

`tsinfra/integrations/printers` keeps a host's CUPS printers to exactly what the script lists, on macOS, Linux, or any host with CUPS. It runs one [`ensure`](./steps.md#ensure) step, named `Printers`, and returns its result, for the `needs` of steps that print.

```ts
import { printers } from "tsinfra/integrations/printers"

await printers(
  h,
  {
    Office_Printer: {
      uri: "dnssd://Office%20Printer._ipps._tcp.local./?uuid=00000000-0000-1000-8000-000000000000",
      description: "Office Printer",
    },
    Label_Printer: { uri: "ipps://label-printer.lan/ipp/print", description: "Label Printer" },
  },
  { default: "Office_Printer" },
)
```

- **A printer is what CUPS calls a queue,** like each entry in System Settings' printer list: a name, the device URI its jobs go to, a driver, and a description. One device can have more than one, like a color and a black-and-white printer for the same machine, so each printer is matched by its name, not its device.
- **Each key is a printer's CUPS name,** the one `lpstat` and `lp -d` use. CUPS refuses spaces, control characters, and any of `/ \ ? ' " #` in a name, and a name of 128 bytes or more. `@` is refused too, because `lp -d` reads what follows it as a server. A name with any of them throws before any step. CUPS ignores case in a name, so two names that differ only in case, like `Office_Printer` and `office_printer`, throw too.
- **`uri` is the printer's device URI,** like a `dnssd://` URI from `lpinfo -v`, or a direct one like `ipps://label-printer.lan/ipp/print`. [Recipes](./recipes.md#finding-a-printers-uri) shows how to find one.
- **`description` is the name people see** in print dialogs and System Settings, which CUPS calls `printer-info`. An empty description, or one with a line break, throws.
- **It removes a printer the script doesn't list,** with `lpadmin -x`. `plan` shows each one as extra first. That includes a printer macOS added by itself, like when you print to a device it found on the network. A temporary printer, which CUPS makes for a job sent straight to such a device and deletes a minute after its last job, shows as extra for that minute too.
- **A printer it adds uses the AirPrint driver on macOS, and IPP Everywhere on Linux.** The AirPrint driver is the one System Settings gives a printer, and shows more of its features in the print dialog. The step builds it the way System Settings does, with `ipp2ppd`, from what the device supports and Apple's AirPrint template. Both are undocumented parts of macOS, in `/System/Library/Printers/Libraries/` and `PrintCore.framework`. Like System Settings, it leaves the printer's icon in `/Library/Printers/Icons/`, and doesn't share the printer on the network. Unlike System Settings, the step doesn't link the device's scanner to Image Capture. IPP Everywhere (`lpadmin -m everywhere`) is CUPS' own driverless mode, which AirPrint devices support.
- **The plan doesn't compare drivers.** It compares only each printer's URI and description and which printer is the default, so a printer added another way, like with IPP Everywhere on macOS, matches as long as those do, and keeps its driver. To give it the AirPrint driver, remove it and apply again. A changed URI or description changes only that, with `lpadmin -v` or `-D`.
- **The device must be on and reachable when its printer is added,** because both drivers are built from what the device says it supports. Otherwise the step fails, and the next apply adds the printer. On macOS it fails with `ipp2ppd`'s error, like `INFO: Unable to find printer.` for a `dnssd://` URI, after about 90 seconds of looking, or `ipp2ppd: could not connect to office-printer.lan:631` for a direct one, and adds no printer. On Linux it fails with `lpadmin`'s error, like `lpadmin: Unable to connect to "office-printer.local:631"`. CUPS on Linux keeps the printer it couldn't finish, as a raw queue with no driver, so the step removes it again, and the next plan shows it as missing.
- **`default` is the default printer,** the one print dialogs pick first. It's the name of one of the printers, or `"last used"`, and anything else throws. Without it, the default is left alone. The plan reads it with `lpstat -d`, as the user tsinfra runs as.
- **A printer as `default` sets the server's default and the user's,** with `sudo lpadmin -d` and `lpoptions -d`. A user's own default, in `~/.cups/lpoptions`, wins over the server's, so `lpadmin -d` alone wouldn't change what that user's dialogs pick. Another user with a default of their own keeps it.
- **On macOS, `default` sets System Settings' "Default printer" too.** A printer's name turns off following the last printer used, the `UseLastPrinter` key in `org.cups.PrintingPrefs`, because macOS would otherwise move the default to the printer used last on the current network, which would show as drift after every print to another printer. `"last used"` turns it back on, which is also how a new Mac starts, and leaves CUPS' default alone. The key is the user's own, like `lpoptions`. `"last used"` throws on any other host, because only macOS can follow the last printer used.
- **It runs `lpadmin` with `sudo`,** because on Linux only root and the `lpadmin` group can change printers, so the host needs sudo (see [Transport](./transport.md#sudo)). An admin on macOS can run `lpadmin` without it, and with it every change works the same.
- **On Linux, IPP Everywhere needs CUPS 2.2 or later,** and the integration was checked with CUPS 2.4 on Debian. A `dnssd://` URI or a `.local` name resolves only with `avahi-daemon` running and `libnss-mdns` installed. Without them, give a direct URI, like `ipps://label-printer.lan/ipp/print`.
- **Every `lpstat` runs with `LC_ALL=C`,** because its words are localized, and the plan reads the English ones.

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
- **Give each call a `label` to split the defaults up,** like by app. A `run` can then restart only the app whose defaults changed:

  ```ts
  const dock = await macosDefaults(h, { "com.apple.dock": { autohide: true } }, { label: "Dock" })
  const finder = await macosDefaults(h, { "com.apple.finder": { ShowPathbar: true } }, { label: "Finder" })

  await h.run("Restart Dock", { after: [dock], command: "killall Dock" })
  await h.run("Restart Finder", { after: [finder], command: "killall Finder" })
  ```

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
- **In one call, a hotkey under `hotkeys` wins over the same one under `com.apple.symbolichotkeys`.** Set a hotkey there by its ID, in `AppleSymbolicHotKeys`, only when `hotkeys` can't name it.

## macOS Dock

`tsinfra/integrations/macos/dock` sets the apps in the Dock on a Mac, in order. It checks that the host is a Mac, then runs one [`ensure`](./steps.md#ensure) step, named `Dock apps`.

```ts
import { dockApps } from "tsinfra/integrations/macos/dock"

await dockApps(h, ["/Applications/Safari.app", "/System/Applications/Mail.app", "~/Applications/Tool.app"], {
  needs: [brew],
})
```

- **Give the path to each app,** in the order the Dock should show them. A path can start with `~/`.
- **The Dock's app section becomes exactly the list,** so an app the script doesn't list is removed, and so is a spacer. Folders and stacks, on the Dock's other side, stay as they are. Whether the Dock shows recent apps is the `show-recents` key, which [`macosDefaults`](#macos-defaults) sets.
- **Pass the step that installs the apps as `needs`.** On a fresh Mac the plan then waits for it (see [Waiting on earlier steps](./needs.md)). Without `needs`, the plan fails on an app that isn't installed yet.
- **The plan compares paths,** not the names the Dock shows, so an app whose name differs from its file name still matches.
- **The plan fails** when a path doesn't end in `.app`, an app is listed twice, or an app isn't installed.
- **It writes the Dock's preferences, then restarts the Dock,** because macOS has no API for the Dock. It asks the Dock to quit, the way an app quits, and runs `killall Dock` when it refuses. launchd starts it again, and the step waits until the new Dock has loaded the list, up to 10 seconds, before it verifies.
- **A Dock that was already restarting can keep its old list.** When a script restarts the Dock right before this step, like a `run` with `killall Dock`, the Dock can save the list it was loading over the new one. The step then fails with "verification failed", and the next apply sets the list.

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
- **Give each call a `label` to split the handlers up,** like `{ label: "Keka", needs: [brew] }`, so only the apps brew installs wait for it. Each call is its own step, so each one that needs your approval prompts you separately.
- **List only what another app would open.** An app usually gets a type by itself when no other app claims it.
- **macOS asks before each change.** Apply sends every change in a call at once, then prompts you on the terminal while you approve them in macOS's prompts. The step checks every 2 seconds, and moves on once every change has taken effect. Press Enter to check right away. Nothing can approve for you. One of macOS's prompts can cover more than one extension. When you keep the current app, press Ctrl-D to skip the host, and the step fails with the extensions left. In `plan`, the step shows this as `may prompt:`, because macOS may apply the changes without asking.
- **The plan fails** when an app isn't installed, a call lists an extension under two apps, or macOS doesn't know the extension. An extension under different apps in two calls doesn't fail, and shows as drift in every plan.
- **It goes through the Launch Services API, not the `LSHandlers` plist.** macOS keeps handlers in memory and overwrites edits to the plist, so an edit there looks set until macOS next saves, then vanishes.

### Extensions and types

macOS gives each extension one content type, and an app opens types. So listing an extension sets the app for its type.

- **Extensions that share a type move together.** `jpg` and `jpeg` are the same type, so a call can't list them under different apps. Two calls that do don't fail, and show as drift in every plan.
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
- **Give each call a `label` to split the settings up,** like `{ label: "Display" }` (see [How integrations work](#how-integrations-work)).

## macOS wallpaper

`tsinfra/integrations/macos/wallpaper` sets the desktop picture on a Mac. It checks that the host is a Mac, then runs one [`ensure`](./steps.md#ensure) step, named `Wallpaper`.

```ts
import { wallpaper } from "tsinfra/integrations/macos/wallpaper"

const image = await h.file("~/Pictures/wallpaper.jpg", Bun.file("files/wallpaper.jpg"))
await wallpaper(h, "~/Pictures/wallpaper.jpg", { needs: [image] })
```

- **Give the path to an image on the host.** A path can start with `~/`, and it can be a symlink. To use an image from your repo, write it to the host with [`h.file`](./steps.md#file) first, and pass that step as `needs`, so the plan waits for it.
- **Every display gets the picture.** The plan shows a display with another picture as extra. Whether each Space gets it too, or only the one showing on each display, is up to macOS.
- **The plan fails** when the image isn't there.
- **It sets the picture through System Events.** Tools that write the wallpaper store directly get reverted by macOS, and the old picture comes back. The first apply asks you to allow the terminal running tsinfra to control System Events, and the step fails if you refuse. The plan reads the picture without that permission.
- **It checks again for up to 10 seconds after the change,** because a new picture can take a moment to show, like the first time an Aerial is set.
