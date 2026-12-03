import { precompile } from "@ark/aot/bun"
import { plugin } from "bun"

// Precompile the schemas before `test-setup.ts` imports any, so the tests run the validators the build ships.
plugin(precompile())
