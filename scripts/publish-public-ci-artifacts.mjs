import { unlinkSync } from "node:fs";
import path from "node:path";
import { evidenceDirectory, PUBLIC_ARTIFACT_ALLOWLIST, publicQaSummary,
  readPrivateJson, writeEvidenceJson } from "./lib/public-ci-artifacts.mjs";

try {
  const root = process.cwd();
  const output = evidenceDirectory(root, "public-artifacts");
  const filename = PUBLIC_ARTIFACT_ALLOWLIST[0];
  // Remove stale summary before any parse, including failed-run publication.
  try { unlinkSync(path.join(output, filename)); }
  catch (error) { if (error.code !== "ENOENT") throw new Error("CI_PUBLIC_ARTIFACT_RESET_FAILED"); }
  let report = readPrivateJson(evidenceDirectory(root, "browser-qa-chromium-1260"), "report.json");
  const stage = readPrivateJson(evidenceDirectory(root, "ci-private"), "release-status.json");
  if (stage?.result === "PASS") {
    if (!/^[a-z0-9-]{36}$/.test(stage.verificationId)) throw Error("INVALID_VERIFICATION_ID");
    const {verify}=await import("./lib/verification-receipt.mjs");
    const doc=verify(path.join(root,"work","verification",stage.verificationId));
    if(doc.release!=="LOCAL_PASS" || doc.input.gitSha!==process.env.GITHUB_SHA) throw Error("WRONG_CANDIDATE");
    report=readPrivateJson(path.join(evidenceDirectory(root,"browser-qa-chromium-1260"),"runs",stage.verificationId),"report.json");
  } else if(stage?.verificationId) report=null;
  const summary=publicQaSummary(report, stage,
    { runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT });
  if(stage?.result==="PASS" && (summary.releaseGate!=="PASS" || summary.browserQa.result!=="PASS"))throw Error("INVALID_EVIDENCE");
  writeEvidenceJson(output,filename,summary);
  process.stdout.write("CI_PUBLIC_ARTIFACTS_READY\n");
} catch {
  process.stderr.write("CI_PUBLIC_ARTIFACT_PUBLICATION_FAILED\n");
  process.exitCode = 1;
}
