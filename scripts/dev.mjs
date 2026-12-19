import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import net from "node:net";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const workerDir = resolve(projectRoot, "worker");
const projectEnvFile = resolve(projectRoot, ".env");
const workerDevVarsFile = resolve(workerDir, ".dev.vars");
const viteBin = resolve(projectRoot, "node_modules/vite/bin/vite.js");
const wranglerBin = resolve(workerDir, "node_modules/wrangler/bin/wrangler.js");
const workerHost = "127.0.0.1";
const workerPort = 8787;
const workerReadyTimeoutMs = 20_000;
const razorpayVariableNames = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"];

function syncLocalRazorpayCredentials() {
  if (!existsSync(projectEnvFile)) {
    return;
  }

  const projectEnv = parseEnv(readFileSync(projectEnvFile, "utf8"));
  const workerDevVars = existsSync(workerDevVarsFile)
    ? readFileSync(workerDevVarsFile, "utf8")
    : "";
  const existingWorkerEnv = parseEnv(workerDevVars);
  const missingVariables = razorpayVariableNames.filter((name) => (
    !existingWorkerEnv[name]?.trim() && projectEnv[name]?.trim()
  ));
  if (!missingVariables.length) {
    return;
  }

  const existingContents = workerDevVars.trimEnd();
  const additions = missingVariables.map((name) => (
    `${name}=${JSON.stringify(projectEnv[name])}`
  ));
  writeFileSync(
    workerDevVarsFile,
    `${existingContents ? `${existingContents}\n` : ""}${additions.join("\n")}\n`,
    { mode: 0o600 },
  );
  chmodSync(workerDevVarsFile, 0o600);
  console.info("Loaded local Razorpay Test Mode credentials into worker/.dev.vars.");
}

/** Check whether a TCP listener is accepting connections on host:port. */
function isPortOpen(host, port, timeoutMs = 400) {
  return new Promise((resolvePromise) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (open) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolvePromise(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

function delay(ms) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

/** Wait until the local Worker opens port 8787 or exits early. */
async function waitForWorkerReady(workerProcess) {
  const deadline = Date.now() + workerReadyTimeoutMs;
  while (Date.now() < deadline) {
    if (workerProcess.exitCode !== null) {
      throw new Error(`Local Worker exited early with code ${workerProcess.exitCode}.`);
    }
    if (await isPortOpen(workerHost, workerPort)) {
      return;
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for local Worker on http://${workerHost}:${workerPort}.`);
}

function applyLocalD1Migrations() {
  return new Promise((resolvePromise, rejectPromise) => {
    const migrationProcess = spawn(
      process.execPath,
      [wranglerBin, "d1", "migrations", "apply", "DB", "--local", "--force"],
      { cwd: workerDir, stdio: "inherit" },
    );
    migrationProcess.once("error", (error) => {
      rejectPromise(new Error(`Could not start local D1 migrations: ${error.message}`));
    });
    migrationProcess.once("exit", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`Local D1 migrations failed (exit code ${code ?? "unknown"}).`));
      }
    });
  });
}

function terminateChild(child) {
  if (child && child.exitCode === null && !child.killed) {
    child.kill("SIGTERM");
  }
}

async function main() {
  if (!existsSync(viteBin)) {
    console.error("Vite is not installed. Run `npm install` in the project root.");
    process.exit(1);
  }

  syncLocalRazorpayCredentials();

  let workerProcess = null;
  const workerAlreadyRunning = await isPortOpen(workerHost, workerPort);

  if (!workerAlreadyRunning) {
    if (!existsSync(wranglerBin)) {
      console.error("Local Worker dependencies are missing. Run `npm --prefix worker install`.");
      process.exit(1);
    }

    await applyLocalD1Migrations();
    workerProcess = spawn(
      process.execPath,
      [wranglerBin, "dev", "--local", "--port", String(workerPort)],
      { cwd: workerDir, stdio: "inherit" },
    );

    try {
      await waitForWorkerReady(workerProcess);
    } catch (error) {
      terminateChild(workerProcess);
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  }

  const viteProcess = spawn(
    process.execPath,
    [viteBin, ...process.argv.slice(2)],
    { cwd: projectRoot, stdio: "inherit" },
  );

  let shuttingDown = false;
  const shutdown = (exitCode = 0) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    terminateChild(viteProcess);
    terminateChild(workerProcess);
    process.exitCode = exitCode;
  };

  process.on("SIGINT", () => shutdown(130));
  process.on("SIGTERM", () => shutdown(143));

  if (workerProcess) {
    workerProcess.once("exit", (code) => {
      if (!shuttingDown) {
        console.error(`Local Worker stopped unexpectedly (exit code ${code ?? 1}).`);
        shutdown(code || 1);
      }
    });
  }

  viteProcess.once("exit", (code) => {
    shutdown(code ?? 0);
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
