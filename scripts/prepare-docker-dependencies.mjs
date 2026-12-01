import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const installHooks = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare", "dependencies"];

export function dockerDependencyInputs(manifest, lockfile) {
  const lockedRoot = lockfile.packages?.[""];
  if (!lockedRoot || typeof manifest.version !== "string" || typeof manifest.name !== "string"
    || manifest.version !== lockfile.version || manifest.version !== lockedRoot.version
    || manifest.name !== lockfile.name || manifest.name !== lockedRoot.name) {
    throw new Error("DOCKER_NPM_ROOT_METADATA_MISMATCH");
  }
  if (manifest.private !== true || manifest.workspaces !== undefined || !/^\d+\.\d+\.\d+$/.test(manifest.version)
    || installHooks.some(hook => Object.hasOwn(manifest.scripts ?? {}, hook))
    || Object.values(lockfile.packages).some(dependency => dependency.link === true)) {
    return { manifest, lockfile };
  }

  // Only the disposable root release headers vary independently of the install.
  // Keep dependency entries, resolutions, integrity and all npm settings intact.
  const version = "0.0.0";
  return {
    manifest: { ...manifest, version },
    lockfile: { ...lockfile, version, packages: { ...lockfile.packages, "": { ...lockedRoot, version } } },
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const files = ["package.json", "package-lock.json"];
  const [manifest, lockfile] = await Promise.all(files.map(async file => JSON.parse(await readFile(file, "utf8"))));
  const inputs = dockerDependencyInputs(manifest, lockfile);
  await Promise.all([inputs.manifest, inputs.lockfile].map((data, index) =>
    writeFile(files[index], `${JSON.stringify(data, null, 2)}\n`)));
}
