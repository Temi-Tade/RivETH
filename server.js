import express from "express";
import path from "path";
import fs from "fs";
import net from "net";
import { spawn } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const ROOT_DIR = path.resolve(__dirname);
const ARTIFACTS_DIR = path.join(ROOT_DIR, "artifacts");

const app = express();

let hardhatProcess = null;
let hardhatPort = 8545;
let hardhatReadyPromise = null;
let compilePromise = null;

function getHardhatCliPath() {
  const pkgPath = require.resolve("hardhat/package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const binRel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.hardhat || "dist/src/cli.js";
  return path.join(path.dirname(pkgPath), binRel);
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

async function findAvailablePort(startPort) {
  let port = startPort;
  while (port < startPort + 100) {
    if (await isPortAvailable(port)) return port;
    port += 1;
  }
  return startPort;
}

async function waitForHardhat(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      });
      if (res.ok) return;
    } catch {
      // keep polling until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Hardhat node did not become ready on port ${port} within ${timeoutMs}ms`);
}

function startHardhatNode() {
  if (hardhatReadyPromise) return hardhatReadyPromise;

  hardhatReadyPromise = (async () => {
    hardhatPort = await findAvailablePort(Number(process.env.HARDHAT_PORT) || 8545);
    const hardhatCli = getHardhatCliPath();

    hardhatProcess = spawn(
      process.execPath,
      [hardhatCli, "node", "--hostname", "127.0.0.1", "--port", String(hardhatPort)],
      {
        cwd: ROOT_DIR,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    hardhatProcess.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      if (text.includes("Started HTTP")) {
        console.log(`[RivETH] Hardhat node listening on 127.0.0.1:${hardhatPort}`);
      }
    });

    hardhatProcess.stderr.on("data", (chunk) => {
      console.error(`[Hardhat stderr] ${chunk.toString()}`);
    });

    hardhatProcess.on("exit", (code) => {
      if (code !== null && code !== 0) {
        console.error(`[RivETH] Hardhat node exited with code ${code}`);
      }
      hardhatProcess = null;
    });

    await waitForHardhat(hardhatPort);
  })();

  return hardhatReadyPromise;
}

async function ensureCompiled() {
  const compiledContractsDir = path.join(ARTIFACTS_DIR, "contracts");
  if (fs.existsSync(compiledContractsDir)) return;

  if (!compilePromise) {
    compilePromise = new Promise((resolve, reject) => {
      const hardhatCli = getHardhatCliPath();
      const proc = spawn(process.execPath, [hardhatCli, "build"], {
        cwd: ROOT_DIR,
        stdio: "inherit",
      });
      proc.on("exit", (code) => {
        compilePromise = null;
        if (code === 0) resolve();
        else reject(new Error(`Hardhat build exited with code ${code}`));
      });
      proc.on("error", (err) => {
        compilePromise = null;
        reject(err);
      });
    });
  }
  return compilePromise;
}

// JSON-RPC proxy to local Hardhat node
app.post("/rpc", express.raw({ type: "*/*", limit: "10mb" }), async (req, res) => {
  try {
    await startHardhatNode();
    const upstream = await fetch(`http://127.0.0.1:${hardhatPort}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: req.body,
    });
    const text = await upstream.text();
    res.status(upstream.status).type("application/json").send(text);
  } catch (err) {
    console.error("[RivETH] RPC proxy error:", err);
    res.status(502).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: err.message || "Hardhat node unavailable" },
    });
  }
});

// Serve compiled .abi and .bin artifacts (supports both solc-style ./artifacts/<Name>.abi|bin and Hardhat artifacts)
app.get("/artifacts/:filename", async (req, res) => {
  const filename = req.params.filename;
  if (!/^[A-Za-z0-9_.-]+$/.test(filename)) {
    return res.status(400).send("Invalid artifact name");
  }

  const directPath = path.join(ARTIFACTS_DIR, filename);
  if (fs.existsSync(directPath) && fs.statSync(directPath).isFile()) {
    return res.sendFile(directPath);
  }

  const match = filename.match(/^(.+)\.(abi|bin)$/);
  if (!match) {
    return res.status(404).send("Artifact not found");
  }

  const [, contractName, ext] = match;
  try {
    await ensureCompiled();
    const hardhatArtifactPath = path.join(
      ARTIFACTS_DIR,
      "contracts",
      `${contractName}.sol`,
      `${contractName}.json`
    );

    if (!fs.existsSync(hardhatArtifactPath)) {
      return res.status(404).send(`Artifact not found for ${contractName}`);
    }

    const artifact = JSON.parse(fs.readFileSync(hardhatArtifactPath, "utf8"));
    if (ext === "abi") {
      return res.type("application/json").send(JSON.stringify(artifact.abi));
    }
    return res.type("text/plain").send(artifact.bytecode);
  } catch (err) {
    console.error("[RivETH] Artifact load error:", err);
    return res.status(500).send("Failed to load compiled artifact");
  }
});

app.get("/explorer", (req, res) => {
  res.redirect("/explorer/explorer.html");
});

app.use(express.static(ROOT_DIR));

function cleanup() {
  if (hardhatProcess) {
    hardhatProcess.kill("SIGTERM");
    hardhatProcess = null;
  }
}

process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});
process.on("exit", cleanup);

app.listen(PORT, HOST, () => {
  console.log(`[RivETH] Web server listening on http://${HOST}:${PORT}`);
  startHardhatNode().catch((err) => {
    console.error("[RivETH] Failed to start Hardhat node:", err);
  });
  ensureCompiled().catch((err) => {
    console.error("[RivETH] Failed to compile contracts:", err);
  });
});
