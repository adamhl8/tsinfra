import { host } from "#core/hosts/host.ts"

// A variable with the password `setup.sh` gives this user, which tsinfra can't mask until it's typed at the prompt.
const env = { NOTE: "sudo takes it's tsinfra" }

// Write root-only files, which need the sudo password the run prompts for.
export default host({ name: "prompted", target: "@local", sudo: true, env }, async (h) => {
  await h.file("/etc/tsinfra-docker-prompt.conf", "a\n", { sudo: true })

  const { sudoPassword } = h.meta
  if (sudoPassword === undefined) throw new Error("the script got no sudo password from the prompt")
  // Call `command sudo` to skip the `sudo` function, like a program that runs sudo itself.
  await h.run("Write a root-only file with the password from h.meta", {
    after: "always",
    command: String.raw`printf '%s\n' "$SUDO_PASSWORD" | command sudo -k -S -p '' touch /etc/tsinfra-docker-prompt-meta.conf`,
    secretEnv: { SUDO_PASSWORD: sudoPassword },
  })
})
