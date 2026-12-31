import {spawnSync} from "node:child_process";
import { nodeGroups, hostOnly } from "../tests/suites/registry.mjs";
import {prepareComposeCapabilityRuntime} from "./prepare-compose-capability-runtime.mjs";
// Docker's source-only verification uses :raw. Host/CI verification additionally
// runs immutable cross-commit integration against real Git objects and Git itself.
const [args] = nodeGroups["test:deploy:raw"];
const compose=await prepareComposeCapabilityRuntime();
const result=spawnSync(process.execPath,[...args,...hostOnly],{stdio:"inherit",env:{...process.env,LUMINA_COMPOSE_2403_PATH:compose},windowsHide:true});
if(result.error)throw result.error;
process.exitCode=result.status??1;
