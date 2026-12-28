import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

function resolveAsarPath(inputArg) {
  if (!inputArg) {
    return "release/mac-arm64/Exo.app/Contents/Resources/app.asar";
  }
  if (inputArg.endsWith(".app")) {
    return join(inputArg, "Contents/Resources/app.asar");
  }
  return inputArg;
}

function extractAsarFile(asarPath, asarInnerPath) {
  const dir = mkdtempSync(join(tmpdir(), "exo-verify-worker-"));
  try {
    execFileSync("npx", ["asar", "extract-file", asarPath, asarInnerPath], {
      cwd: dir,
      stdio: "ignore",
    });
    const outputName = basename(asarInnerPath);
    return readFileSync(join(dir, outputName));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const asarPath = resolve(process.cwd(), resolveAsarPath(process.argv[2]));
  if (!existsSync(asarPath)) {
    throw new Error(`ASAR not found: ${asarPath}`);
  }

  const workerEntry = extractAsarFile(asarPath, "out/worker/agent-worker.cjs").toString("utf8");
  const chunkMatch = workerEntry.match(/require\("\.\/(agent-worker-[^"]+\.cjs)"\)/);
  if (!chunkMatch) {
    throw new Error("Could not resolve active worker chunk from out/worker/agent-worker.cjs");
  }

  // Compared with the last build, because a stale one looks the same from the outside
  const files = [chunkMatch[1], "agent-bridge.cjs"].map((name) => `out/worker/${name}`);
  for (const file of files) {
    if (!existsSync(file)) {
      throw new Error(`${file} is not in the last build. Build and package again.`);
    }
    if (!extractAsarFile(asarPath, file).equals(readFileSync(file))) {
      throw new Error(`${file} in ${asarPath} is not the one from the last build.`);
    }
  }

  console.log(`OK: ${files.join(" and ")} are up to date in ${asarPath}`);
}

main();
