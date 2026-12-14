import { ethers, JsonRpcProvider } from "ethers";

let RPC_URL = `${location.origin}/rpc`;
let provider = null;
const indexedTxs = [];
const indexedTxHashes = new Set();
const renderedBlocks = new Set();
let activeFilter = "all";
let searchQuery = "";

function applyExplorerTheme() {
    let session = {};
    try {
        session = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}") || {};
    } catch {
        session = {};
    }
    const cssLink = document.querySelector("#csslink");
    const toggle = document.querySelector("#theme-toggler");

    if (session.theme === "dark") {
        if (cssLink) cssLink.href = "../src/darkmode.css";
        document.documentElement.setAttribute("data-theme", "dark");
        if (toggle) toggle.checked = true;
    } else {
        if (cssLink) cssLink.href = "";
        document.documentElement.setAttribute("data-theme", "light");
        if (toggle) toggle.checked = false;
    }
}

async function resolveProvider() {
    const candidates = [
        `${location.origin}/rpc`,
        `http://${location.hostname}:8545`,
        "http://127.0.0.1:8545",
    ];

    for (const url of candidates) {
        try {
            const res = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
            });
            if (res.ok) {
                const payload = await res.json();
                if (payload && payload.result !== undefined) {
                    RPC_URL = url;
                    provider = new JsonRpcProvider(RPC_URL);
                    return provider;
                }
            }
        } catch {
            // Try next candidate
        }
    }

    RPC_URL = candidates[0];
    provider = new JsonRpcProvider(RPC_URL);
    return provider;
}

async function fetchAbi(contractName) {
    const directRes = await fetch(`${location.origin}/artifacts/${contractName}.abi`);
    if (directRes.ok) {
        return directRes.json();
    }

    const hardhatRes = await fetch(`${location.origin}/artifacts/contracts/${contractName}.sol/${contractName}.json`);
    if (hardhatRes.ok) {
        const artifact = await hardhatRes.json();
        return artifact.abi;
    }

    throw new Error(`ABI not found for ${contractName}`);
}

function shortHex(hex, head = 8, tail = 6) {
    if (!hex) return "-";
    if (hex.length <= head + tail + 3) return hex;
    return `${hex.slice(0, head)}...${hex.slice(-tail)}`;
}

function formatEthValue(wei) {
    try {
        const eth = Number(ethers.formatEther(wei || 0n));
        if (eth === 0) return "0 ETH";
        return `${eth.toFixed(4).replace(/\.?0+$/, "")} ETH`;
    } catch {
        return "0 ETH";
    }
}

function updateStats(latestBlockNumber) {
    const blockEl = document.querySelector("#explorer-block-height");
    const txEl = document.querySelector("#explorer-tx-count");
    if (blockEl && latestBlockNumber !== undefined) blockEl.textContent = `#${latestBlockNumber}`;
    if (txEl) txEl.textContent = String(indexedTxs.length);
}

function getFilteredTxs() {
    const q = searchQuery.trim().toLowerCase();
    return indexedTxs.filter((item) => {
        if (activeFilter !== "all" && item.kind !== activeFilter) {
            return false;
        }
        if (!q) return true;
        const normalizedQ = q.replace(/^#/, "");
        return (
            String(item.block.number) === normalizedQ ||
            item.tx.hash.toLowerCase().includes(q) ||
            (item.tx.from && item.tx.from.toLowerCase().includes(q)) ||
            (item.tx.to && item.tx.to.toLowerCase().includes(q)) ||
            (item.receipt?.contractAddress && item.receipt.contractAddress.toLowerCase().includes(q)) ||
            item.block.hash.toLowerCase().includes(q)
        );
    });
}

function openTransactionModal(entry) {
    const { block, tx, receipt, kind } = entry;
    const txData = Object.assign({}, tx, receipt);
    const kindLabel = kind === "deployment" ? "Deployment" : "Call";
    const statusLabel = receipt?.status === 0 ? "Reverted" : "Success";

    const fieldsHtml = Object.keys(txData).map((key) => {
        const value = txData[key];
        if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint" && typeof value !== "boolean") {
            return "";
        }
        let formatted = String(value);
        if (key.toLowerCase().includes("gas") || key === "value") {
            formatted = `${value} wei`;
        }
        if (key !== "data") {
            return `<p><span>${key}</span><span class="mono">${formatted}</span></p>`;
        }
        return `
            <p>
                <span>${key}</span>
                <span class="mono">
                    <span>${formatted}</span>
                    ${!txData.contractAddress && tx.data && tx.data !== "0x" ? `
                        <span id="decode-wrap">
                            <input id="decode-contract-name" placeholder="Contract Name (e.g. ERC20)" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"/>
                            <button id="decode-btn" type="button">Decode Calldata</button>
                            <span id="decode-output"></span>
                        </span>
                    ` : ""}
                </span>
            </p>
        `;
    }).join("");

    CREATE_MODAL(`
        <div class="tx">
            <div class="tx-modal-head">
                <span class="tx-type-text ${kind === "deployment" ? "tx-type-deployment" : "tx-type-call"}">${kindLabel}</span>
                <span>·</span>
                <span class="${receipt?.status === 0 ? "tx-type-reverted" : ""}">${statusLabel}</span>
                <span>·</span>
                <span class="mono">Block #${block.number}</span>
            </div>
            <h3>${txData.hash}</h3>
            ${fieldsHtml}
        </div>
    `, "info");

    const decodeBtn = document.querySelector("#decode-btn");
    if (decodeBtn) {
        decodeBtn.onclick = async function () {
            const contractName = document.querySelector("#decode-contract-name").value.trim();
            const outputEl = document.querySelector("#decode-output");
            if (!contractName) return;
            try {
                const abi = await fetchAbi(contractName);
                const iface = new ethers.Interface(abi);
                const decoded = iface.parseTransaction({ data: tx.data });
                if (!decoded) {
                    outputEl.innerHTML = `<small>Method signature not found in ${contractName} ABI.</small>`;
                    return;
                }
                outputEl.innerHTML = `
                    <small><em>Name</em> <em>${decoded.name}</em></small>
                    <small><em>Selector</em> <em>${decoded.selector}</em></small>
                    <small><em>Signature</em> <em>${decoded.signature}</em></small>
                    <small><em>Arguments</em> <em class="decode-args">${decoded.args.map((arg, ind) => `<em>[${ind}] ${arg}</em>`).join("")}</em></small>
                `;
            } catch (err) {
                outputEl.innerHTML = `<small style="color: var(--danger);">${err.message || "Unable to decode calldata"}</small>`;
            }
        };
    }
}

function renderTable() {
    const tbody = document.querySelector("tbody");
    const rows = getFilteredTxs();
    tbody.innerHTML = "";

    if (rows.length === 0) {
        const msg = indexedTxs.length === 0
            ? "Waiting for mined transactions..."
            : "No matching transactions found.";
        const sub = indexedTxs.length === 0
            ? "Deploy a contract or send a transaction in RivETH to inspect blocks here."
            : "Try clearing your search filter or switching tabs.";
        tbody.innerHTML = `<tr class="empty-row"><td colspan="7" class="no-data">${msg}<small>${sub}</small></td></tr>`;
        return;
    }

    for (const entry of rows) {
        const { block, tx, receipt, kind } = entry;
        const tr = document.createElement("tr");
        tr.className = "tx-row";
        const target = receipt?.contractAddress || tx.to || "-";
        const isReverted = receipt?.status === 0;
        const typeText = isReverted
            ? `${kind === "deployment" ? "Deployment" : "Call"} (Reverted)`
            : kind === "deployment"
                ? "Deployment"
                : "Call";
        const typeClass = isReverted
            ? "tx-type-reverted"
            : kind === "deployment"
                ? "tx-type-deployment"
                : "tx-type-call";

        tr.innerHTML = `
            <td class="mono">#${block.number}</td>
            <td class="tx-type-text ${typeClass}">${typeText}</td>
            <td class="mono"><button type="button" class="hash-btn" title="${tx.hash}">${shortHex(tx.hash, 10, 6)}</button></td>
            <td class="mono" title="${tx.from} -> ${target}">${shortHex(tx.from, 6, 4)} &rarr; ${shortHex(target, 6, 4)}</td>
            <td class="mono num-col">${formatEthValue(tx.value)}</td>
            <td class="mono num-col">${receipt?.gasUsed !== undefined ? receipt.gasUsed.toString() : "-"}</td>
            <td class="mono num-col">${new Date(block.timestamp * 1000).toLocaleTimeString()}</td>
        `;
        tr.onclick = () => openTransactionModal(entry);
        tbody.appendChild(tr);
    }
}

async function indexBlock(block) {
    if (!block || renderedBlocks.has(block.number)) return;
    renderedBlocks.add(block.number);

    if (!block.transactions || block.transactions.length === 0) return;

    for (const txHash of block.transactions) {
        if (indexedTxHashes.has(txHash)) continue;
        indexedTxHashes.add(txHash);

        const [tx, receipt] = await Promise.all([
            provider.getTransaction(txHash),
            provider.getTransactionReceipt(txHash),
        ]);
        if (!tx) continue;

        const kind = !tx.to || receipt?.contractAddress ? "deployment" : "call";
        indexedTxs.unshift({ block, tx, receipt, kind });
    }

    indexedTxs.sort((a, b) => b.block.number - a.block.number);
    updateStats(block.number);
    renderTable();
}

async function syncRecentBlocks() {
    const latestBlock = await provider.getBlockNumber();
    updateStats(latestBlock);

    const start = Math.max(0, latestBlock - 100);
    for (let b = start; b <= latestBlock; b++) {
        if (renderedBlocks.has(b)) continue;
        const block = await provider.getBlock(b, false);
        await indexBlock(block);
    }
    renderTable();
}

function bindControls() {
    const searchEl = document.querySelector("#explorer-search");
    if (searchEl) {
        searchEl.oninput = (e) => {
            searchQuery = e.target.value;
            renderTable();
        };
    }

    document.querySelectorAll(".filter-tab").forEach((tab) => {
        tab.onclick = () => {
            document.querySelectorAll(".filter-tab").forEach((t) => t.classList.remove("active"));
            tab.classList.add("active");
            activeFilter = tab.dataset.filter || "all";
            renderTable();
        };
    });

    const refreshBtn = document.querySelector("#explorer-refresh-btn");
    if (refreshBtn) {
        refreshBtn.onclick = async () => {
            try {
                await syncRecentBlocks();
            } catch (error) {
                CREATE_MODAL(`${error.message || error}. Unable to refresh blocks.`, "error");
            }
        };
    }
}

async function init() {
    applyExplorerTheme();
    bindControls();
    renderTable();

    try {
        await resolveProvider();
        await syncRecentBlocks();

        provider.on("block", async (blockNumber) => {
            updateStats(blockNumber);
            const block = await provider.getBlock(blockNumber, false);
            await indexBlock(block);
        });
    } catch (error) {
        CREATE_MODAL(`${error.message || error}. Cannot connect, is the Hardhat node running?`, "error");
    }
}

init();
