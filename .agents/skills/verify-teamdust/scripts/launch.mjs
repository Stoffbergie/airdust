import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

const START_TIMEOUT_MILLIS = 30_000;
const POLL_INTERVAL_MILLIS = 150;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a loopback port.")));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitForHttpOk(url, deadline) {
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MILLIS));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function seedLocalConnection(homeDir, dataDir, accessToken) {
  fs.mkdirSync(dataDir, { recursive: true });
  const tokenHash = crypto.createHash("sha256").update(accessToken, "utf8").digest("hex");
  const records = [
    {
      id: "conn_verify_harness",
      name: "Verify Harness",
      tokenHash,
      groups: ["read", "organise", "send", "calendar", "presence"],
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    },
  ];
  fs.writeFileSync(
    path.join(dataDir, "local-connections.json"),
    `${JSON.stringify(records, null, 2)}\n`,
    { mode: 0o600 },
  );

  const configDir = path.join(homeDir, ".config", "teamdust");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, "token"), `${accessToken}\n`, { mode: 0o600 });
}

function readPnpmStoreDir(repoRoot) {
  const result = childProcess.spawnSync("pnpm", ["store", "path"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (result.status !== 0) return undefined;
  const trimmed = result.stdout.trim();
  return trimmed === "" ? undefined : trimmed;
}

function ensureDependencies(repoRoot) {
  const required = [
    path.join(repoRoot, "apps/server/node_modules/effect"),
    path.join(repoRoot, "apps/web/node_modules/react"),
  ];
  if (required.every((dir) => fs.existsSync(dir))) return;
  const result = childProcess.spawnSync("pnpm", ["install", "--frozen-lockfile"], {
    cwd: repoRoot,
    stdio: ["ignore", 2, 2],
  });
  if (result.status !== 0) {
    throw new Error("pnpm install --frozen-lockfile failed.");
  }
}

async function main() {
  const repoRoot = path.resolve(import.meta.dirname, "../../../..");
  ensureDependencies(repoRoot);
  const realHome = process.env.HOME ?? os.homedir();
  const pnpmStoreDir = readPnpmStoreDir(repoRoot);
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "teamdust-verify-home-"));
  const dataDir = path.join(tempHome, "data");
  const stateFile = path.join(
    os.tmpdir(),
    `teamdust-verify-state-${process.pid}-${Date.now()}.json`,
  );
  const logFile = path.join(tempHome, "dev-runner.log");
  const serverPort = await freePort();
  const webPort = await freePort();
  const webToken = crypto.randomBytes(24).toString("base64url");
  const accessToken = `tdc_${crypto.randomBytes(24).toString("base64url")}`;

  seedLocalConnection(tempHome, dataDir, accessToken);

  const logFd = fs.openSync(logFile, "a");
  const child = childProcess.spawn(
    process.execPath,
    [path.join(repoRoot, "scripts/dev-runner.ts"), "dev", "--fake"],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOME: tempHome,
        XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? path.join(realHome, ".local/share"),
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? path.join(realHome, ".cache"),
        ...(pnpmStoreDir === undefined ? {} : { npm_config_store_dir: pnpmStoreDir }),
        TEAMDUST_PORT: String(serverPort),
        PORT: String(webPort),
        TEAMDUST_TOKEN: webToken,
        TEAMDUST_MODE: "fake",
        TEAMDUST_DATA_DIR: dataDir,
      },
      stdio: ["ignore", logFd, logFd],
      detached: true,
    },
  );
  fs.closeSync(logFd);
  child.unref();

  if (child.pid === undefined) {
    fs.rmSync(tempHome, { recursive: true, force: true });
    throw new Error("Failed to spawn dev-runner.");
  }

  const state = {
    pid: child.pid,
    home: tempHome,
    dataDir,
    repoRoot,
    serverPort,
    webPort,
    webToken,
    webUrl: `http://localhost:${webPort}/#token=${webToken}`,
    localUrl: `http://127.0.0.1:${serverPort}`,
    accessToken,
    logFile,
    stateFile,
  };
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });

  const deadline = Date.now() + START_TIMEOUT_MILLIS;
  try {
    await waitForHttpOk(`http://127.0.0.1:${serverPort}/health`, deadline);
    await waitForHttpOk(`http://localhost:${webPort}/`, deadline);
  } catch (error) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    const logTail = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").slice(-2000) : "";
    console.error(String(error));
    if (logTail !== "") console.error(logTail);
    fs.rmSync(tempHome, { recursive: true, force: true });
    fs.rmSync(stateFile, { force: true });
    process.exit(1);
  }

  console.log(stateFile);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
