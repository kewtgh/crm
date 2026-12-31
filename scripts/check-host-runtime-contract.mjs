import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { HOST_CONTRACT } from "../deploy/libexec/lumina-host-contract.mjs";
import { localHostTarget } from "./lib/host-preflight.mjs";

const { node, npm } = HOST_CONTRACT.components;

export function assertDockerToolchainAlignment(dockerfile) {
  const nodeImages = [...dockerfile.matchAll(/^ARG[ \t]+NODE_IMAGE=node:(\d+\.\d+\.\d+)-[^\s]+[ \t]*\r?$/gm)];
  const npmArchives = [...dockerfile.matchAll(/^[ \t]+npm_archive=npm-(\d+\.\d+\.\d+)\.tgz[ \t]+\\[ \t]*\r?$/gm)];
  if (nodeImages.length !== 1 || nodeImages[0][1] !== node.recommended ||
      npmArchives.length !== 1 || npmArchives[0][1] !== npm.recommended) {
    throw new Error("HOST_DOCKER_ALIGNMENT_FAILED");
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  localHostTarget();
  for (const file of ["infrastructure/email-delivery-worker/package.json", "planning-source/education-intelligent-crm-planning-v1/package.json"]) {
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (pkg.engines.node !== node.required || pkg.engines.npm !== npm.required || pkg.packageManager !== `npm@${npm.recommended}`) {
      throw new Error("HOST_MANIFEST_ALIGNMENT_FAILED");
    }
  }
  assertDockerToolchainAlignment(readFileSync("Dockerfile", "utf8"));
  for (const file of ["ci.yml", "full-release-gate.yml", "public-privacy.yml", "security.yml"]) {
    const workflow = readFileSync(`.github/workflows/${file}`, "utf8");
    const pins = [...workflow.matchAll(/npm install --global npm@([\d.]+)/g)];
    if (!workflow.includes("node-version-file: .nvmrc") || !pins.length || pins.some(match => match[1] !== npm.recommended)) {
      throw new Error("HOST_CI_ALIGNMENT_FAILED");
    }
  }
  console.log(`Host contract aligned: ${HOST_CONTRACT.revision}`);
}
