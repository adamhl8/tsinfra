import { host } from "#core/hosts/host.ts"

export default host({ name: "relative-path", target: "relative-path.lan", path: ["bin"] }, async () => {
  /* empty */
})
