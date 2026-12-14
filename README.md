# RivETH

A local, browser-based Ethereum smart contract development toolkit featuring an ABI workbench, scripted `.riveth` workflows, native Hardhat testing, and the **RivETHScan** local block explorer. Designed to install once and run completely offline.

<p align="center">
  <img src="https://img.shields.io/badge/Latest%20Release-v1.7.4-18181b?style=for-the-badge&logo=github&logoColor=white" alt="Latest Release" />
  <a href="https://www.alchemy.com/dapps/riveth">
    <img src="https://img.shields.io/badge/Alchemy-Listed-1d4ed8?style=for-the-badge&logo=alchemy&logoColor=white" alt="Listed in Alchemy" />
  </a>
</p>

---

## Features

- **Contract Workbench:** Load compiled contracts, inspect constructors, send ETH in wei, deploy to a local Hardhat node, and call `view`, `pure`, `nonpayable`, `payable`, `receive`, and `fallback` functions with live return values and transaction details.
- **RivETHScan Block Explorer:** Inspect mined blocks, transactions, gas usage, revert statuses, and decode calldata against compiled ABIs in `/explorer/explorer.html`.
- **Automated Workflows (`workflows/*.riveth`):** Replay multi-account deployment and interaction sequences directly in the browser, or load local `.riveth` files from disk.
- **Native Hardhat Tests (`test/`):** Write and run standard Mocha/Chai/Ethers unit tests against your Solidity contracts.
- **Injected Wallet Support:** Switch seamlessly between local Hardhat accounts and an injected Web3 wallet such as MetaMask or Frame.
- **ETH Unit Converter & Shortcuts:** Built-in Wei / Gwei / Ether converter and keyboard shortcuts for rapid iteration.

---

## Prerequisites

- **[Node.js](https://nodejs.org/)** (LTS recommended) and `npm`
- **curl** or **wget** (used by `setup.sh` to fetch the standalone `solc` binary)
- *Optional:* VS Code with **Solidity** (*Nomic Foundation*) if editing contracts in VS Code

---

## Quick Start

### 1. Download and Setup

Open a terminal (Linux, macOS, or Git Bash / MSYS2 on Windows) and run:

```bash
curl -fsSL https://raw.githubusercontent.com/Temi-Tade/RivETH/main/setup.sh | bash
```

Or download `setup.sh` first and execute it locally:

```bash
curl -fsSL https://raw.githubusercontent.com/Temi-Tade/RivETH/main/setup.sh -o setup.sh
chmod +x setup.sh
./setup.sh
```

`setup.sh` downloads the repository archive via `curl` (avoiding local `.git` tracking), detects your OS, installs standalone `solc` v0.9.0 from `argotorg/solidity` (`solc-static-linux`, `solc-macos`, or `solc-windows.exe`, falling back to Hardhat's managed compiler if unavailable), installs Node.js dependencies via `npm install`, and compiles the contracts.

### 2. Start RivETH

Run the local Hardhat JSON-RPC node and static web server together with:

```bash
./init
```

By default, `./init` serves the workbench on `http://127.0.0.1:5500/` and the Hardhat RPC node on `http://127.0.0.1:8545/`. You can also pass custom ports:

```bash
./init 5500 8545
```

Alternatively, start the integrated Express server (which serves the UI and proxies `/rpc` to Hardhat on port `3000`):

```bash
npm start
```

Open **RivETHScan** anytime via the **Explorer** button in the top bar or at `/explorer/explorer.html`.

---

## Project Structure

```text
RivETH/
├── contracts/       # Sample & user Solidity smart contracts (.sol)
├── interfaces/      # Solidity receiver/spender interfaces
├── workflows/       # Browser-executable .riveth automation scripts
├── test/            # Native Hardhat JavaScript test suites
├── explorer/        # RivETHScan local block explorer UI
├── src/             # Frontend JS modules and stylesheets (app.js, ui.js, explorer.js)
├── artifacts/       # Generated ABI, bytecode, and Hardhat build artifacts
├── setup.sh         # Cross-OS dependency, solc binary, and compile setup
├── init             # Launches local Hardhat node + static file server
├── compile          # Compiles a single contract with solc (or Hardhat fallback)
├── UpdateRivETH     # Updates toolkit files while preserving contracts/ and workflows/
└── hardhat.config.js
```

---

## Compiling Contracts

Compile a specific contract into `./artifacts/` using `./compile` or `make` (omit the `.sol` extension):

```bash
./compile ERC20
# or
make ERC20
```

Or compile the entire project with Hardhat:

```bash
npx hardhat compile
```

After updating and recompiling a contract, click **Load** in the RivETH sidebar to pull the latest ABI and bytecode before redeploying.

> **Notes:**
> - Keep filenames aligned with contract names (for example, `contracts/MyToken.sol` containing `contract MyToken`).
> - Do not manually edit files inside `artifacts/`.
> - Sample contracts in `contracts/` are for local learning and testing only. In `ERC20.sol`, only the token owner can authorize minters via `whiteListMinter` (required for `AppStore` or `TokenShop` minting), and token holders can only burn their own tokens.

---

## Automated Workflows (`workflows/*.riveth`)

Place `.riveth` scripts inside `workflows/` (or load any local `.riveth` file through the **Run a Workflow** dialog). Use `function: _` to deploy the contract, and specify `params:`, `caller:`, and `value:` (in wei) per step:

```text
RivETH =>
workflow
<=

Run deploy =>
function: _
params: "My Token", "MTK"
<=

Run Mint =>
function: mintTokens
params: 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266, 200
caller:
value:
<=
```

Bundled examples in `workflows/`: `ERC20.riveth`, `AppStore.riveth`, `Raffle.riveth`, and `WrappedETH.riveth`.

---

## Running Hardhat Tests (`test/`)

Run native JavaScript/Hardhat tests stored in `test/`:

```bash
npm test
# or
npx hardhat test
```

---

## Keyboard Shortcuts

When no input field is focused:

| Key | Action |
| --- | --- |
| `L` | Load contract |
| `D` | Deploy loaded contract |
| `W` | Open workflow runner |
| `A` | Open account selector |
| `C` | Open ETH unit converter |
| `I` | Toggle injected wallet provider |
| `T` | Toggle light / dark theme |
| `M` | Open toolkit shortcuts menu |

---

## Updating RivETH

To pull the latest toolkit release while preserving your `contracts/`, `workflows/`, `artifacts/`, and `node_modules/` directories:

```bash
./UpdateRivETH
# or
make update
```

---

## Contributing

1. Fork the repository and create a feature branch.
2. Open an issue or describe your changes clearly.
3. Submit a pull request for review.

Additional documentation: [Official RivETH Docs](https://temi-tade.github.io/RivETHDocs)
