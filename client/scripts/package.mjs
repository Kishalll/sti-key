// Makes dist/chrome, dist/firefox and a store zip of each from extension/. The manifest used for
// development serves both browsers; here each gets only the keys it understands
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dist = join(root, "dist");
const manifest = JSON.parse(readFileSync(join(root, "extension/manifest.json"), "utf8"));

const { sidebar_action, browser_specific_settings, background, ...shared } = manifest;
const { side_panel, minimum_chrome_version, ...common } = shared;
const manifests = {
  chrome: { ...shared, background: { service_worker: background.service_worker, type: background.type } },
  firefox: {
    ...common,
    permissions: common.permissions.filter((p) => p !== "sidePanel"),
    sidebar_action,
    background: { scripts: background.scripts, type: background.type },
    browser_specific_settings,
  },
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const [browser, own] of Object.entries(manifests)) {
  const dir = join(dist, browser);
  cpSync(join(root, "extension"), dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(own, null, 2) + "\n");

  const files = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[relative(dir, path).split(sep).join("/")] = readFileSync(path);
  }
  const zip = `sti-key-${browser}-${manifest.version}.zip`;
  writeFileSync(join(dist, zip), zipSync(files));
  console.log(`dist/${zip} (${Object.keys(files).length} files)`);
}
