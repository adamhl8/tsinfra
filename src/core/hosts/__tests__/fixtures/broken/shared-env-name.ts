import { host } from "#core/hosts/host.ts"

export default host(
  { name: "shared-env-name", target: "shared-env-name.lan", env: { TOKEN: "a" }, secretEnv: { TOKEN: "b" } },
  async () => {
    /* empty */
  },
)
