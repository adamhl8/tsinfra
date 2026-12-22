import { host } from "#core/hosts/host.ts"

export default host(
  { name: "unknown-sudo-key", target: "unknown-sudo-key.lan", sudo: { password: "s3cret", user: "alice" } },
  async () => {
    /* empty */
  },
)
