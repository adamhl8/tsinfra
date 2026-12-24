# Transport

Two transports, local and SSH. Both run the same scripts the same way. The only difference is the command that starts the remote shell.

<!-- toc -->

- [Commands travel on stdin](#commands-travel-on-stdin)
  - [No terminal](#no-terminal)
  - [Input](#input)
- [What `PATH` starts as](#what-path-starts-as)
- [File writes](#file-writes)
  - [How other tools write files](#how-other-tools-write-files)
- [SSH and ControlMaster](#ssh-and-controlmaster)
  - [How other tools reach hosts](#how-other-tools-reach-hosts)
- [Link writes](#link-writes)
- [Directory writes](#directory-writes)
- [sudo](#sudo)
- [Saved state](#saved-state)

<!-- tocstop -->

```ts
export default host({ name: "sonarr", target: "sonarr.lan" }, async (h) => { ... }) // SSH, any target ssh accepts
export default host({ name: "macbook", target: "@local" }, async (h) => { ... }) // the control machine itself
```

`"@local"` is the same magic name pyinfra uses.

Any other target goes to `ssh` exactly as written, so it can name a user, like `alice@incus.lan`. Without one, ssh logs in as the `User` that `~/.ssh/config` gives the host, or else as the local user. Each user gets its own connection.

## Commands travel on stdin

Every command is sent as a script on stdin to a shell on the host. The command that starts that shell is a fixed string:

```sh
ssh <options> sonarr.lan sh -s  # SSH
sh -s                           # local
```

A command that escalates says `sudo` inside the script, so the shell itself never starts under sudo (see [sudo](#sudo)).

The remote login shell only ever parses the command that starts the shell, like `sh -s`, so the content of a command never needs quoting for it. Whether that login shell is bash or fish, nothing changes. So a command is never quoted once for each shell it passes through.

The script is wrapped as `{ <script>\n} </dev/null`. The shell parses the whole group before running it, then runs it with stdin from `/dev/null`. Without that wrapper, a command in the script that reads stdin (`apt` asking a question, a nested `ssh`) would read the rest of the script as its input.

When the host, a step, or a tool call sets `env`, `secretEnv`, or `path` (see [Steps](./steps.md#commands)), each command it reaches gets a prelude. It exports each variable with its value single-quoted, then puts the `path` directories in front of `PATH`:

```sh
export TOKEN='s3cr'\''et'
export URL='https://example.com'
export PATH='/home/alice/.bun/bin':'/opt/go/bin':"$PATH"
```

- **The value travels on stdin,** inside the script, like the sudo password, so it's never on a command line.
- **The `PATH` line comes last,** so it adds to a `PATH` that `env` sets. A `~/` is already resolved against the home directory preparation read, because the shell doesn't expand one in quotes.
- **Each step gets its own shell,** bound when the step starts to its `sudo`, and to its `env`, `secretEnv`, and `path` added to the host's. The step's variables win for a name both set, and its `path` goes in front of the host's. The shell adds the prelude to each command, then, for `sudo: true`, wraps the prelude with the command in the nested `sudo sh -s`. So the variables are set inside the root shell, and sudo's reset of the environment doesn't drop them.
- **The shell records each command before it changes it,** so the record holds the command as the script wrote it, without the prelude or `sudo sh -s`. The host's record and the step's each keep the options they set, with each secret as `[MASKED]` (see [What a host records](./cli.md#what-a-host-records)).
- **A tool call inside the step's functions gets the step's environment with its own added.** Each tool call gets a shell of its own, with the call's `env` and `secretEnv` merged over the step's, so they win for a name both set, and the call's `path` in front of the step's. Its `sudo` is off, because no tool runs as root.
- **Preparation's commands get no prelude,** not even for the host's options, because they're all tsinfra's own, and a `~/` in the host's `path` needs the home directory they read.

Output comes back as stdout, stderr, and an exit code. `ssh` itself exits 255 when the connection fails, so a 255 always fails as a connection error, with ssh's stderr, rather than being treated as the command's exit code (see [SSH and ControlMaster](#ssh-and-controlmaster)).

### No terminal

Every process tsinfra starts on the control machine, `sh -s` for a local host and `ssh` for any other, starts in a session of its own, through `spawn`'s `detached` option, which calls `setsid()`. So it has no controlling terminal, and nothing it runs can open `/dev/tty`, the terminal tsinfra runs in. A program that runs `/usr/bin/sudo` itself without `-A` fails under its step with `sudo: a terminal is required to read the password; either use the -S option to read from standard input or configure an askpass helper`, instead of prompting in the middle of the report, where nothing would say which step asked. A step can still give that sudo the password through askpass (see [sudo](#sudo)). A command on an ssh host had no terminal already, because `-T` never gives the session one. A command that needs a person waits for [Interactive commands](./roadmap.md#interactive-commands).

- **Ctrl-C still stops the commands that are running.** A detached process isn't in the terminal's foreground process group, so Ctrl-C reaches only tsinfra. While commands are running, tsinfra sends the `SIGINT` on to each one's process group, which holds everything the command started. Then it raises the signal again on itself, so the run ends by `SIGINT`, the same as with no command running. Closing the terminal (`SIGHUP`) and `SIGTERM` are passed on the same way.
- **A signal while no command runs ends tsinfra straight away,** like at the sudo password prompt, because tsinfra listens for these signals only while a command runs.
- **The tests check** that a local command run in a terminal can't open `/dev/tty`, and that Ctrl-C during a long local command ends the run by `SIGINT` and stops the command.

### Input

A command given `input` (see [Steps](./steps.md#commands)) reads it on its stdin. The input travels the way `file` sends content, as base64 in a quoted heredoc inside the script (see [File writes](#file-writes)), decoded into a pipe to the command:

```sh
base64 -d <<'__TSINFRA_EOF__' |
<input as base64>
__TSINFRA_EOF__
{ brew bundle install --file=-
}
```

- **The heredoc's body comes before the command,** because a heredoc's body starts at the next newline, and a command can span lines. The shell never searches the command's text for the delimiter, so the command can hold any line.
- **The delimiter is fixed,** because base64 has no `_`, so the encoded input can't hold it.
- **Only the script's command is wrapped,** before the shell adds the env prelude. The prelude, the nested `sudo sh -s`, the `sudo` function, and the outer `{ ... } </dev/null` then wrap it the way they wrap any command, so none of them change.
- **The pipeline's exit code is the command's,** so `exec` fails and `inspect` answers on the command's own exit code. A command that stops reading early ends `base64` with SIGPIPE, which nothing reports.
- **The command reads a pipe,** not a file, so a command that seeks in its stdin can't use it.
- **sudo never takes the input.** A `sudo foo` in the command calls the `sudo` function, which uses `-n` or the askpass helper, never `-S`. So sudo never reads stdin, and the input reaches `foo`.
- **The recorder sees the command before it's wrapped,** so the record holds the command as the script wrote it, never the input.

The tests check that binary input arrives intact, with the command's own exit code, under dash, busybox sh, and macOS `/bin/sh`, and that 10 MB arrives intact over SSH. They also check that a command run with `sudo` gets the input, with passwordless sudo and with a password. Like `file`'s content, 10 MB of input takes a host whose `sh` is bash about 2.5 seconds to read (see [File writes](#file-writes)).

## What `PATH` starts as

`sh -s` is not a login shell, so `.profile` never loads, and neither do `.zprofile` and `.zshrc`. What `PATH` starts as depends on what started the shell:

| Commands run                                 | `PATH` starts as                                               |
| -------------------------------------------- | -------------------------------------------------------------- |
| on `@local`                                  | the one tsinfra was started with                               |
| over SSH, with zsh as the user's login shell | the SSH server's default, with what `.zshenv` adds             |
| over SSH, with fish                          | the default, with what `config.fish` adds                      |
| over SSH, with bash                          | the default, with what the start of `.bashrc` adds (see below) |
| over SSH, with dash                          | the default                                                    |
| as root, with `sudo: true`                   | the one sudo sets, like Debian's `secure_path`                 |

- **Over SSH, the user's login shell starts `sh -s`,** so `sh` inherits what that shell loads for a command that isn't interactive. This was checked on Debian with a real sshd.
- **bash stops partway through Debian's `.bashrc`,** which returns early in a shell that isn't interactive. A `PATH` line above that check works, and one at the end of the file, where installers often add theirs, never runs.
- **On `@local`, a script's changes to `process.env` don't reach the host's commands.** They only affect the script's own code, like Bun's `$`. Passing them on would mix the script's environment with the host's, and would do nothing for an SSH host, so `@local` works like any other host.

So a tool whose directory only a shell's startup files add, like Go's, may not be found by name. The `path` option on `host()`, a step, or a tool call adds it (see [Steps](./steps.md#commands)). A `shell` option that replaces `sh -s` is planned (see [The `shell` host option](./roadmap.md#the-shell-host-option)).

## File writes

`file` writes with one script, run on the host by `sh -s`, and in a nested `sudo sh -s` with `sudo: true`. The content travels inside the script, base64-encoded in a quoted heredoc, and lands in a temp file in a temp directory next to the destination:

```sh
set -eu
mkdir -p '/etc/app'                                    # 1. parent directories, before the umask
umask 077                                              # 2. new files start private
tmp=$(mktemp -d '/etc/app/.app.conf.tsinfra.XXXXXX')   # 3. a unique temp directory next to the destination
trap 'rm -rf "$tmp"' EXIT                              #    removed if anything below fails
tmppath="$tmp"/'app.conf'                              #    the temp file keeps the destination's name
base64 -d > "$tmppath" <<'__TSINFRA_EOF__'             # 4. the content, decoded into the temp file
<content as base64>
__TSINFRA_EOF__
chown -h -- '1000:1000' "$tmppath"                     # 5. user and group first
chmod 00644 "$tmppath"                                 #    then the mode
chcon --reference='/etc/app/app.conf' "$tmppath"       # 6. an existing file's SELinux label, when chcon exists
( <validate command>                                   # 7. the validate command, when there is one
) >&2 || { status=$?; echo validate=failed; exit "$status"; }
mv -f "$tmppath" '/etc/app/app.conf'                   # 8. one rename puts it in place
rm -rf "$tmp"
trap - EXIT
restorecon '/etc/app/app.conf'                         # 9. a new file's default SELinux label, when restorecon exists
```

Each step's place in the order matters:

1. **`mkdir -p` runs before `umask 077`,** so a parent directory it creates gets the usual permissions. After the umask it would come out `0700`, and a daemon that isn't root couldn't reach the file.
2. **`umask 077`** means the temp file exists only as private, so a secret is never readable while it is written.
3. **`mktemp -d` creates a private temp directory,** with a name nobody can predict. A fixed name could be a symlink someone planted, and writing to it would follow the link. The directory sits next to the destination, so the final rename stays on one filesystem and is atomic. The temp file inside it has the destination's own name, extension included, because some validators pick a parser by extension, and `mktemp` can only put its random part at the end of a name. `mktemp -d` exists on GNU, BSD and macOS, and busybox. `link` writes the same way (see [Link writes](#link-writes)).
4. **The heredoc** is part of the script, so the shell parses it before running anything, and the content arrives intact whatever the shell's buffering. The delimiter has underscores, which base64 never contains, so no line of the content can end it early.
5. **`chown` comes before `chmod`,** because `chown` clears setuid and setgid, even when root runs it. Chef and cdist both have comments about this. With no `user`, `group`, or `mode` given, the values come from the existing file, as the file details script found them, or the defaults for a new file. `chown` runs whenever there's a value, because the temp file's owner is whoever ran the script. So a write without `sudo` to a file owned by someone else is refused before it starts (see [Steps](./steps.md#sudo-and-permissions)), and never takes ownership away from an app. A new file with no `user` or `group` skips it. `chown` keeps its `--`, because a user or group name comes from the script. It takes `-h` too, because a link's own `chown` shares this line, and `-h` changes nothing for a regular file. Paths need none, because they're always absolute. The mode is five octal digits, for every write (see [Directory writes](#directory-writes)).
6. **SELinux.** `mv` keeps the temp file's label, so the replacement takes the old file's label first. Both SELinux steps run only when the command exists, and a failure is ignored, because `chcon` can exist on a system with SELinux off, and then it fails.
7. **The validate command** checks the temp file once it has its final owner and mode, because `visudo -c` checks those too. It runs in a subshell, so an `exit` in it ends only the command. Its stdout goes to stderr, so the script's stdout holds only the `validate=failed` marker, which tells a failed validation apart from a failed write. The script exits with the command's own code, so the error shows it. The write runs through `shell.exec`, whose error holds the script's stdout, so tsinfra finds the marker there.
8. **`mv -f`** is the only moment the destination changes, so it is always either the old file or the complete new one, already with its owner and mode.
9. **`restorecon`** gives a newly created file the label the policy expects. It skips an existing file, because it could reset a label that `chcon` just kept.

No step runs `fsync` before the rename. A crash at the wrong moment could leave the new file empty after a reboot. Ansible and Chef skip it too, and Puppet and Salt don't (see [the roadmap](./roadmap.md#fsync-before-the-rename)).

The record never holds the content. It stores the script with `<content as base64>` in place of the heredoc's content, because the content may be a secret, and it can be large.

An earlier draft streamed the raw bytes after the script and let `cat` read them. dash and busybox sh both read ahead on stdin and swallow part of the content, so that only worked under bash and zsh. The tests check that 10 MB of binary through the heredoc arrives intact under dash and busybox sh, through a pipe and over SSH, and under macOS `/bin/sh`. A check by hand found the same under bash and zsh.

bash is slow to read large content, though. It reads a script on a pipe one byte at a time, so it never reads past a command into that command's stdin. So a host whose `sh` is bash, like a Mac or Fedora, takes about 2.5 seconds to read 10 MB of content, where dash takes about 60 ms. zsh is as slow as bash. Decoding the base64 takes about 15 ms. A faster path is open (see [the roadmap](./roadmap.md#files-over-10-mb)).

### How other tools write files

Researched from the source of Ansible, pyinfra, Salt, Chef, Puppet, and cdist:

| Tool    | Hash                 | Transfer    | Temp file                                | sudo                       |
| ------- | -------------------- | ----------- | ---------------------------------------- | -------------------------- |
| Ansible | sha1, in Python      | SFTP or scp | `~/.ansible/tmp`, then a rename          | upload, then root moves it |
| pyinfra | sha1, md5, or sha256 | SFTP        | the destination, or `/tmp` then `cp`     | upload, then `sudo cp`     |
| Salt    | sha256               | agent       | destination's directory, `fsync`, rename | runs as root               |
| Chef    | sha256               | agent       | destination's directory, `mv`            | runs as root               |
| Puppet  | sha256               | agent       | destination's directory, `fsync`, rename | runs as root               |
| cdist   | `cksum` (CRC32)      | scp         | destination's directory, not atomic      | connects as root           |

Ansible applies the mode and owner after its rename, and falls back to the destination's directory when the rename would cross filesystems. pyinfra writes straight to the destination without sudo, so its write isn't atomic there. Chef sets the owner before the mode. Puppet sets the mode before its rename. cdist sets the mode last.

What tsinfra takes from them, and where it differs:

- **The hash, the temp file in the destination's directory, and owner before mode** match the careful tools.
- **Setting mode and owner on the temp file before the rename** follows Puppet. Ansible, Chef, Salt, and pyinfra apply them after, which leaves a moment where the file is in place with the wrong permissions.
- **The transfer differs.** Every agentless tool uses SFTP or scp. SFTP always writes as the SSH user, so for a root-owned file they upload to a user-writable place like `/tmp`, then a root command copies or moves it into place. That second hop is where pyinfra (a `cp`) and Chef (an `mv` across filesystems from `/tmp`) lose atomicity. SFTP's real advantage is streaming large files. tsinfra's script runs as one user from start to finish, so there is no hop, and the 10 MB limit keeps the heredoc to the files it suits (see [Steps](./steps.md#file)).

## SSH and ControlMaster

tsinfra runs the system `ssh` binary. That means `~/.ssh/config`, `ProxyJump`, `known_hosts`, and the SSH agent (including 1Password's) all work with no tsinfra configuration.

Every `ssh` call passes:

```sh
ssh -T -o ControlMaster=auto -o ControlPath=~/.ssh/tsinfra-%C -o ControlPersist=60 -o BatchMode=yes -- <target> sh -s
```

- **`-T`** never gives the session a terminal, even when `~/.ssh/config` sets `RequestTTY`. A terminal would merge stderr into stdout and echo the script on stdin back as output.
- **ControlMaster** makes the first `ssh` to a host open a connection and leave a socket on the control machine. Every later `ssh` to that host goes through the socket and skips the TCP connect, key exchange, and authentication, so a command starts in milliseconds.
- **ControlPath** uses `%C`, a hash of the connection details, which keeps the socket path short. Unix socket paths are limited to 104 bytes on macOS, and ssh adds 17 characters to the path for a temporary name while it sets the socket up. That leaves room for a home directory of about 33 characters, and a longer one fails with ssh's `too long for Unix domain socket`. The `tsinfra-` prefix keeps these sockets apart from any the user configures.
- **ControlPersist** keeps the connection open for 60 seconds after the last command. That is a safety net, because the CLI closes each connection at the end of the run with `ssh -O stop`. `stop` lets sessions already on the connection finish, where `exit` would kill them. Two tsinfra runs to the same host share one socket, so one run's `exit` would kill the other's commands.
- **BatchMode** makes ssh fail instead of prompting, because a password or host-key prompt would hang the run, and with hosts in parallel it would mix with their output. The error says to run `ssh <host>` once by hand.
- **`--`** ends ssh's options, so a target can't be read as one.

The first command to a host, the home read when it's prepared, opens the connection. An unreachable host fails there, before its script runs, with ssh's error.

**Exit 255 is ssh's own failure.** A 255 fails the host with ssh's stderr, because a lost connection must never read as a check that came back false. A command that itself exits 255, like a nested `ssh` that failed, reads as a lost connection too. Ansible has the same limit. `file`'s `validate` is the exception, because the write script's marker says that the command failed and not ssh. That matters for `sshd -t`, which exits 255 for a bad config. One 255 gets a single retry: `mux_client_hello_exchange: write packet: Broken pipe` means the connection closed at its 60 idle seconds just as the command tried to join it. The command never started, so running it again is safe. The retry waits 100 ms first, because the closing connection removes its socket as it exits, and a retry before that would join it again. A host that sits idle while earlier hosts run can hit it. Ansible retries this case too.

**Host keys and timeouts follow `~/.ssh/config`, with defaults where it says nothing.** A command-line `-o` always beats the config file, so tsinfra reads the host's effective settings first, with `ssh -G -T <host>`. That runs locally, with no network, once per host in preparation. `-T` stops `-G` warning that it won't allocate a terminal. A config `-G` can't read fails the host there, with ssh's error. Then tsinfra fills in only what ssh would otherwise leave unworkable:

| `StrictHostKeyChecking` | tsinfra passes | Why                                                                     |
| ----------------------- | -------------- | ----------------------------------------------------------------------- |
| `ask`, the default      | `accept-new`   | `ask` can't prompt under `BatchMode`, so every new host would fail      |
| `yes`                   | nothing        | The user chose strict. An unknown host fails, with a hint to `ssh` once |
| `accept-new` or `no`    | nothing        | Neither prompts                                                         |

- **What the settings mean.** For an unknown host, `yes` refuses, `ask` prompts and saves the key if you accept, and `accept-new` and `no` save it silently. For a changed key, all but `no` refuse. `-G` can't tell an explicit `ask` from the default, so an explicit `ask` gets upgraded too. It couldn't prompt anyway, and `yes` is the setting that keeps tsinfra strict.
- **A changed key always fails,** because `accept-new` refuses one too, and a changed key can mean the host isn't the one it was. tsinfra adds `if the host was recreated, remove its old key from the known_hosts line named above`, and offers no way around it. ssh names that line as `Offending ED25519 key in ~/.ssh/known_hosts:12`. At `LogLevel=ERROR` it leaves out the `ssh-keygen -R` command it would otherwise print. A container recreated under the same name hits this, unless cloud-init gives it a stable key.
- **`ConnectTimeout=10`** is passed when `-G` shows `connecttimeout none`, ssh's default, which leaves it to the OS and can take about 75 seconds. A timeout the user set is kept.
- **Connect retries are left to ssh.** `ConnectionAttempts` defaults to 1, and `-G` can't tell that from an explicit 1.
- **`LogLevel=ERROR`** is passed when `-G` shows `loglevel INFO`, ssh's default. At `INFO`, ssh prints a server's login banner and `accept-new`'s `Permanently added ... to the list of known hosts` on stderr, mixed into a command's own. A level the user set is kept, except an explicit `INFO`, which `-G` can't tell from the default.
- **The hints** show under a host that couldn't be prepared, like the sudo hint under a step. An unknown host under `yes` gets `run 'ssh <target>' once to check the host's key and save it`. tsinfra finds both host-key failures from ssh's own lines, `REMOTE HOST IDENTIFICATION HAS CHANGED` and `Host key verification failed`.

### How other tools reach hosts

Researched from the source of each tool in November 2026:

| Tool                        | Reaches the host with                                | Reuses connections                               | Closes them                      |
| --------------------------- | ---------------------------------------------------- | ------------------------------------------------ | -------------------------------- |
| Ansible                     | the `ssh` binary, command as an argument or on stdin | `ControlPersist=60s`, in `~/.ansible/cp`         | never, except `reset_connection` |
| Mitogen                     | one `ssh` process per host for the whole run         | the one process                                  | at the end                       |
| Salt SSH                    | the `ssh` and `scp` binaries, under a terminal       | no                                               | no                               |
| nixos-rebuild               | the `ssh` binary, `--` before the command            | `ControlPersist=60`, in a temp directory per run | `-O exit` at exit                |
| colmena, Docker, git, rsync | the `ssh` binary                                     | no                                               | no                               |
| pyinfra, Fabric             | Paramiko, a Python library                           | no                                               | no                               |
| Chef, Kamal, Bolt           | net-ssh, a Ruby library (Bolt can run `ssh` instead) | no                                               | no                               |

What tsinfra takes from them, and where it differs:

- **The system `ssh` binary** is what Ansible, Salt SSH, nixos-rebuild, and colmena run, and what Ansible now runs only. The library tools keep catching up with ssh: pyinfra's issues cover the 1Password agent, `ProxyJump` edge cases, host certificates, and FIDO keys. Fabric and Train, Chef's library, skip host key checks by default. Bolt added a mode that runs `ssh`, because net-ssh lacked algorithms.
- **Defaults only where the config says nothing** is stricter than the others. Ansible always passes `ConnectTimeout`, colmena always passes `accept-new`, and pyinfra's `accept-new` default overrides the config's.
- **`-T`** comes from colmena and Docker. **`--`** comes from nixos-rebuild and Docker.
- **The retry on a closing connection** comes from Ansible. So does the limit on a command's own 255.
- **`-O stop` at the end** is between the two tools that close. nixos-rebuild runs `-O exit` on sockets that are its own, in a temp directory per run. A temp directory under macOS's `$TMPDIR` is too long for a socket path, so tsinfra shares `~/.ssh` between runs and stops instead.
- **The script on stdin** is Ansible's pipelining, which Ansible leaves off by default because sudo's `requiretty` needs a terminal. tsinfra's sudo gets its password through askpass, so it needs no terminal. A host with `requiretty` refuses sudo, and that setting has been off by default on RHEL since 7.

## Link writes

`link` writes with one script too, and it has its own problem. A plain `mv` onto a link to a directory moves the new link into that directory, so the script has to tell `mv` not to follow it:

```sh
set -eu
mkdir -p '/home/alice/.config/fish'
tmp=$(mktemp -d '/home/alice/.config/fish/.config.fish.tsinfra.XXXXXX')
trap 'rm -rf "$tmp"' EXIT
tmppath="$tmp"/'config.fish'
touch "$tmp/probe"
if mv -T "$tmp/probe" "$tmp/probed" 2>/dev/null; then flag=-T; else flag=-h; fi
rm -f "$tmp/probe" "$tmp/probed"
ln -s '/home/alice/dotfiles/fish/config.fish' "$tmppath"
chown -h -- '501:20' "$tmppath"                     # when there's a value
rmdir '/home/alice/.config/fish/config.fish'        # only for a forced empty directory
mv -f "$flag" "$tmppath" '/home/alice/.config/fish/config.fish'   # with a fallback when replacing a link, see below
rm -rf "$tmp"
trap - EXIT
chown -- 'alice:staff' '/home/alice/dotfiles/fish/config.fish'    # the target's, when targetAttributes differ
chmod 00600 '/home/alice/dotfiles/fish/config.fish'
```

- **A temp directory, not a temp name.** `mktemp` can't create a symlink, and a fixed name could be a symlink someone planted. A new private directory has neither problem, and it's on the same filesystem, so the rename is atomic.
- **The flag gets tried on a file of its own.** GNU and busybox use `mv -T`, and BSD and macOS use `mv -h`. Trying them in turn on the real link would hide a real failure behind `invalid option`. The probe runs before the link exists, so a link named `probe` can't be mistaken for it.
- **The temp link is named like the destination,** the same as `file`'s temp file, so both writes share their temp directory lines.
- **`rmdir` runs first for an empty directory,** because a rename can't replace a directory with a link. That leaves a brief moment with nothing at the path. A file that appears in the directory makes `rmdir` fail, so nothing is lost.
- **Replacing a link falls back to removing it.** busybox's `mv -T` refuses to replace a link to a directory, unless the new link also points to a directory, and busybox has nothing else that renames a link. So when `mv` fails on an existing link, the script runs `rm -f` and tries again. That leaves the same brief moment, on busybox, in this case only. GNU and BSD rename it directly.
- **Only what differs is written.** A link that's already right skips the link's own lines, so a change to only the target never remakes the link, and the link keeps its owner. The target's lines run only when one of its `targetAttributes` differs, and then set all of them, because the target's owner check has passed.
- **The target's `chown` leaves out `-h`,** so it follows the link to the file at the end, like `chmod` always does. Its mode is five octal digits, because a target can be a directory (see [Directory writes](#directory-writes)).

Of the tools in the table above, only Ansible replaces a link atomically by default, and Salt does with `atomic: true`. Both call `rename()` directly, which never follows a link. pyinfra, Chef, Puppet, and cdist remove the old link first.

## Directory writes

`dir` writes with a short script, because a directory has no content to swap in:

```sh
set -eu
mkdir -p '/srv/sonarr'
chown -h -- 'sonarr:sonarr' '/srv/sonarr'   # when there's a value
chmod 00750 '/srv/sonarr'                   # when there's a mode
```

- **`mkdir -p` makes missing parents,** with the default mode and owner. Only the directory itself gets the step's attributes.
- **`chown` runs before `chmod`,** like `file`'s, because POSIX lets `chown` clear the setuid and setgid bits. Linux leaves a directory's alone, but the mode has to win where they're cleared.
- **The mode is five octal digits,** like `00750`. GNU `chmod` keeps a directory's setuid and setgid bits for a numeric mode with fewer, so `chmod 750` on a `2750` directory would change nothing. GNU documents the leading zeros as the way to clear them, and BSD and busybox read them as plain octal. Every write uses the same form, `file`'s and a link target's too, because a link's target can be a directory, and a regular file reads it the same either way.

## sudo

Commands say `sudo` themselves, exactly where they need it, like `fix: "sudo systemctl enable --now sonarr"` or `curl -fsSL ... | sudo tar -x -C /opt`. Only that command escalates, and the rest of a pipeline runs as the SSH user. No command step or tool takes a `sudo` option. `file`, `link`, and `dir` do, because tsinfra writes their commands, so there's nowhere else to put it (see [Steps](./steps.md#sudo-and-permissions)).

A host whose script uses sudo declares `sudo` on `host()`, whether that's a command's own `sudo` or `sudo: true` on `file`, `link`, or `dir`. It's off by default:

```ts
export default host({ name: "macbook", target: "@local", sudo: true }, fn) // prompts when passwordless sudo isn't set up
export default host({ name: "incus", target: "incus.lan", sudo: { password: incusSudo } }, fn) // a password the script decrypted, never prompts
```

- **Declare `sudo: true` even with passwordless sudo.** There it only adds a check in preparation, with no prompt and no password. A broken sudo then fails in preparation, before any host changes anything. Without it, the host fails at the first `sudo` that needs a password, after the steps before it have run.
- **Give `{ password }` only when the run can't prompt,** like in CI or a cron job. A password already implies sudo, so one option has both forms.

The Incus containers have passwordless sudo through cloud-init, so `sudo: true` only checks it there. The Mac and the first run on the Incus host need a password.

**Preparation.** Every host is prepared before any script runs: connect, read and check `$HOME`, for a host that declares `sudo`, check it, and read the host's saved state from `~/.tsinfra/state/<name>.json`. That happens for every host at once. The saved state read never needs sudo, and isn't on the record, because it's tsinfra's own file (see [Saved state](#saved-state)). A saved state file that isn't one tsinfra wrote fails the host here, with the file's path. Then the hosts that need a password prompt, one at a time, in the hosts' order. Then the scripts run, one after another, so a prompt never mixes with a running host's output. A host that can't be reached fails here, before any other host changes anything. A host has to declare `sudo` because of this: by the time its script runs, it's too late to ask.

- **The check** runs with no `sudo` function in front of it, and ignores cached credentials with `-k`. With `sudo: true`, it runs `sudo -n -k true`, so it works only when sudo needs no password. A password is checked by giving it to sudo on stdin, with `-p ''` so sudo prints no prompt:

  ```sh
  printf '%s\n' '...' | sudo -k -S -p '' true
  ```

  With `-S`, sudo makes one try and stops at the end of stdin, so a wrong password logs one failed try. Through the askpass helper, sudo would ask three times and log three, which can lock an account that `pam_faillock` guards. `printf` is a shell builtin, so the password still never goes into a command line. It works when sudo accepts the password or needs none. A wrong password ends sudo's output with a line like `sudo: 1 incorrect password attempt`, so the host fails with just `incorrect sudo password`, and sudo's lines add nothing. Any other failure, like a user who isn't in sudoers, fails with `failed to check the sudo password` and sudo's output under it, because then the password may well be right. The match is on English text, so another locale gets the second form.

- **`sudo: true` without passwordless sudo needs a password,** so preparation prompts for it, naming the SSH user from `id -un`:

  ```
  press Ctrl-D to skip this host · Ctrl-C to cancel the entire run
  To run host 'macbook', enter the sudo password for user 'alice'.
  Password:
  ```

  The first line is dim, like the plan reminder, and the host and user are in the value color. Each password is checked the same way. A wrong one prints `Sorry, try again.` and asks again with only `Password:`, like sudo's own prompt, up to three tries like sudo itself. Then a warning says `incorrect sudo password, skipping host`, in the words of the error the host fails with, and a blank line comes before the next host's prompt, as it does after a right password. Any other failure stops at once, because typing again won't help, with the warning `failed to check the sudo password, skipping host`. Ctrl-D, anywhere in the line, warns `skipping host` the same way, and fails the host with `skipped at the sudo password prompt`. Ctrl-C ends the run. A wrong password from `host()` fails without a prompt, after the wait sudo adds to a failed try where it's set up to (about 2 seconds on Debian, none on Alpine).

- **The prompt goes to stderr,** because stdout is the report. sudo itself prompts on `/dev/tty`, which still works when stdout and stderr are redirected, but Bun can't read from it. The input is read from stdin with `node:readline`, whose output is muted so nothing typed is echoed. The prompt prints only once readline has the terminal in raw mode, because the terminal echoes anything typed before that.
- **No terminal, no prompt.** When stdin or stderr isn't a TTY, like in CI or with `2>file`, a host that needs a prompt fails in preparation with `needs a sudo password: set up passwordless sudo, or pass sudo: { password } to host()`. stderr counts too, because a redirected prompt would leave the run waiting on a prompt nobody sees.

**How a command's `sudo` gets the password.** On a host with a password, preparation writes an askpass helper to `.tsinfra/askpass.sh` in the home directory it read and checked, and every script tsinfra sends starts with a preamble that defines `sudo` as a shell function, with the helper's absolute path quoted:

```sh
sudo() { TSINFRA_SUDO_PASSWORD='...' SUDO_ASKPASS='/home/alice/.tsinfra/askpass.sh' command sudo -A "$@"; }
```

- **The helper stays between runs.** It only prints `$TSINFRA_SUDO_PASSWORD`, so it holds no secret. Preparation writes it again on every run, so a deleted or changed helper comes back as it should be. It's written under a temp name and renamed into place, because another host on the same machine can be running it at that moment.
- **It lives in the home directory, not `/tmp`,** because sudo can't run a helper from a `/tmp` mounted `noexec`, which hardened hosts often do.
- **A host with a password always gets the askpass function,** even where sudo needs no password, because sudo only runs the helper when it wants a password. That also covers sudoers that let only some commands skip the password.

With `-A`, sudo runs the `SUDO_ASKPASS` program when it needs a password and reads the password from what it prints. It was made for graphical password dialogs, and here the helper prints the password tsinfra holds. sudo only calls it when it wants a password, so on a passwordless host, or with cached credentials, the helper never runs. sudo's own cached credentials can't stand in for this, because they belong to one terminal session, and every tsinfra command is a new session with no terminal.

- **The password never goes into a command line, a file, or the record.** The helper reads it from a variable the function sets for that one `sudo` call, and the script that sets it travels on stdin. sudo runs the helper with the caller's environment, which the Docker tests check on Alpine and Debian. Root and the same user can still see it while the command runs, the same as Ansible's become password.
- **The record shows the command as written,** like `sudo systemctl restart caddy`.
- **tsinfra's own commands escalate the same way,** through the same function, so the command that starts the shell never runs under sudo. With `sudo: true`, the step's script runs in a nested `sudo sh -s`, sent in a heredoc with a random delimiter, because a path in the script can hold any line. The record holds the step's script as tsinfra wrote it, without the nesting.
- **A `sudo` inside a child process,** like a script file the command runs, or `xargs sudo`, doesn't see the function. With no terminal (see [No terminal](#no-terminal)), sudo runs an exported `SUDO_ASKPASS` without `-A` only when `DISPLAY` is set too, to any value. tsinfra's helper still can't serve it, because `TSINFRA_SUDO_PASSWORD` is set only for the function's own `sudo` call. Such a program needs passwordless sudo, or the password from `h.meta.sudoPassword`, passed the way that program takes it, like through a helper of the script's own (see [Recipes](./recipes.md#a-program-that-runs-sudo-itself)).

**The script gets the password as `h.meta.sudoPassword`.** It's a string when the host has a password, whether `host()` passed `sudo: { password }` or preparation prompted for it, and `undefined` when the host leaves `sudo` off or sets `sudo: true` on passwordless sudo. Both ways give the same value, so an integration reads it from `h` and never takes it as an option.

- **Its type follows the `sudo` option.** `host()` passes the type of the host's options on to its function's `h`, and `HostMeta` derives each field's type from them, so `h.meta.sudoPassword` is a `string` with `sudo: { password }`, and `undefined` with `sudo` left off. With `sudo: true` it stays `string | undefined`, because a host with passwordless sudo gets no prompt and so has no password. A function typed with the plain `Host`, like an integration's, gets `string | undefined`, and takes any host's `h`.

- **It's masked from the start.** The session adds it to the host's secrets before the script runs, so it shows as `[MASKED]` in every command's output and error, and in the record, like a `secretEnv` value. A script still gives it to a command through `secretEnv`, never in the command's text.
- **It's a non-enumerable getter,** so `console.log(h.meta)` shows `[Getter]`, and `{ ...h.meta }` and `JSON.stringify(h.meta)` leave it out. Bun's `console.log` prints a plain non-enumerable value, unlike Node's. Masking only covers what the recorder sees, and a script's own output goes straight to the terminal.
- **There's no step option that hands it to a program.** Each program that runs sudo itself takes the password its own way. One that passes `-A` to sudo runs `SUDO_ASKPASS`, but Homebrew, which does, drops every variable but its own `HOMEBREW_*` ones and a short list of others, so `TSINFRA_SUDO_PASSWORD` never reaches the helper. Only the script knows what its program needs.

**A host without a password,** one that leaves `sudo` out or sets `sudo: true` on passwordless sudo, gets a preamble that defines `sudo` as `sudo -n`. On a passwordless host that's all it needs. Where a password is needed, a plain `sudo` fails anyway, because no command has a terminal to prompt on (see [No terminal](#no-terminal)). `-n` makes it fail with only sudo's `a password is required`, and keeps sudo from running an askpass helper that the host's own environment sets. When a host that leaves `sudo` off fails in a step whose own command printed that line, the report adds a hint under that step's failure, in italic yellow: `sudo needs a password on this host, so set the sudo option on host()`. The session works it out when the step fails, from the step's own commands and the host's `sudo` option, and records it on the step's failure. It's a hint, not part of the error, so the error keeps sudo's own words. The match is on English text, so another locale gets no hint.

On `file`, `sudo: true` covers the whole operation: the file details script, the diff, and the write. A root-only file under `/etc` could not be hashed or read otherwise, so `plan` needs sudo too, which preparation provides. Content travels on stdin, inside the script, so it never shows up in `ps` or in the sudo log, unless sudoers sets `log_input`, which records stdin.

## Saved state

tsinfra keeps one small file on each host, its saved state, at `~/.tsinfra/state/<name>.json`, next to the askpass helper in the SSH user's home. `<name>` is the `name` in the host's config, not its target, so two host scripts that manage the same machine, like two that both target `@local`, each get their own file. Loading fails when two scripts define the same name, so no two hosts share one. Every checkout and control machine sees the same saved state, and a rebuilt host starts with none.

It holds only the host's [open changes](./steps.md#when-an-apply-doesnt-finish): each step's name, which already shows in the output, with the follow-ups that already ran after its change. A `file` or `link` is named by its path.

```json
{
  "version": 1,
  "openChanges": {
    "/etc/caddy/Caddyfile": ["Restart caddy"]
  }
}
```

- **Reading it** takes one command in preparation that prints the file. tsinfra parses it on the control machine and validates it with an ArkType schema, so the host needs no tools. A missing file means no open changes, which also covers a host tsinfra has never touched.
- **A file that can't be parsed, or doesn't match the schema, fails the host** in preparation, with an error that names the file. Atomic writes mean this only happens when something else went wrong, like a hand edit.
- **tsinfra keeps the saved state in memory** after reading it, and each write replaces the whole file from that copy. It never reads the file again during the apply.
- **A write puts the JSON in its script, quoted with `quoteShellArg`,** like the askpass helper's content, so it reaches the host on `sh -s`'s stdin like every command. It writes a temp file and moves it into place, so a Ctrl-C mid-write leaves the old file whole. JSON holds a name with a newline in it, which a file with one change per line couldn't.
- **The file is `600`,** and the write creates `~/.tsinfra` and its `state` directory as `700` when they're missing, because only a host with a sudo password gets the askpass helper there.
- **The script gets `~/.tsinfra` as `h.meta.tsinfraDirectory`,** an absolute path built from [`h.facts.home`](./steps.md#facts), like `/home/alice/.tsinfra`. tsinfra's own files there are `askpass.sh` and `state/`, so a script or an integration that keeps a file there, like a helper, puts it in a folder of its own, named for it.
- **No write needs sudo,** because the file is in the SSH user's home, even when the host's steps run as root.
- **There are two writes:** one before each fix or run, and one after each run that succeeds and follows an open change. tsinfra skips a write when the saved state in memory didn't change, like a run whose steps have no open changes.
- **A host that finishes an `apply` cleanly closes its open changes,** and with nothing else in the saved state, that deletes the file with `rm -f`. A delete that fails is a saved state failure (see [CLI](./cli.md#kinds-of-failure)).
- **The commands that read and write it aren't on the record** at any level, because they're tsinfra's own work, not a step's. They belong in the [diagnostic logs](./roadmap.md#diagnostic-logs).
