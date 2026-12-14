import "../scripts/local-readers.mjs";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import {fileURLToPath} from "node:url";
const path=s=>fileURLToPath(new URL(s,import.meta.url));
await build({configFile:false,root:path("./web/"),publicDir:path("../public/"),
 define:{"import.meta.env.VITE_ARCHIVE_TARGET":JSON.stringify("linux")},
 plugins:[react()],build:{outDir:path("./public/"),emptyOutDir:true}});
