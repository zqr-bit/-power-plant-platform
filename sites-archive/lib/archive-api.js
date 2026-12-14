import {env} from "cloudflare:workers";
import {createArchiveApi} from "./archive-core.js";

export const {handleArchiveApi}=createArchiveApi({
 get DB(){return env.DB}, get BUCKET(){return env.BUCKET},
 get OWNER_EMAIL(){return env.OWNER_EMAIL}, DEV_OWNER:import.meta.env?.DEV
});
