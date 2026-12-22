import { castInvalid } from "#core/__tests__/session.ts"
import { host } from "#core/hosts/host.ts"

export default host(
  { name: "bad-env-value", target: "bad-env-value.lan", secretEnv: { TOKEN: castInvalid(12_345) } },
  async () => {
    /* empty */
  },
)
