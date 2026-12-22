import { host } from "#core/hosts/host.ts"

export default host({ name: "bad-env-name", target: "bad-env-name.lan", env: { "MY-VAR": "a" } }, async () => {
  /* empty */
})
