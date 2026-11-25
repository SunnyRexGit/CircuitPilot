import { readFileSync, writeFileSync } from "node:fs";
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const rows = [];
for (const [path, metadata] of Object.entries(lock.packages)) {
  if (!path || !path.includes("node_modules/")) continue;
  const name = path.split("node_modules/").at(-1);
  rows.push(
    `| ${name} | ${metadata.version} | ${metadata.license ?? "UNDECLARED — review before redistribution"} | ${metadata.dev ? "development" : "runtime/transitive"} |`,
  );
}
writeFileSync(
  "THIRD_PARTY_NOTICES.md",
  `# Third-party dependency inventory\n\nGenerated from package-lock.json by scripts/dependency-notices.mjs.\nFull license texts are shipped by the corresponding npm packages; retain them on redistribution.\nThe Connector bundle embeds Zod; its MIT license is included under licenses/ in the extension archive.\nNo source from easyeda-agent is incorporated. Freerouting is not integrated or redistributed.\n\n| Package | Locked version | Declared license | Scope |\n|---|---|---|---|\n${rows.sort().join("\n")}\n`,
);
console.log(`Recorded ${rows.length} locked dependency entries`);
