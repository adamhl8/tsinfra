import { host } from "#core/hosts/host.ts"

const sharedOptions = { envv: { URL: "https://example.com" } }

export default host({ name: "unknown-option", target: "unknown-option.lan", ...sharedOptions }, async () => {
  /* empty */
})
