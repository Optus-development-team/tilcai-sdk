import {readFileSync} from "node:fs";
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
for (const [name, spec] of Object.entries(pkg.dependencies || {})) {
 if (/^(file:|link:|workspace:)/.test(spec)) throw new Error(`Release blocked: ${name} uses local dependency ${spec}. Configure an approved registry version first.`);
}
