import { host } from "#core/hosts/host.ts"

export default host(
  {
    name: "environment",
    target: "environment.lan",
    env: { URL: "https://example.com" },
    secretEnv: { TOKEN: "s3cret" },
    path: ["~/.bun/bin", "/opt/go/bin"],
  },
  async () => {
    /* empty */
  },
)
