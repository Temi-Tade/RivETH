import { ethers, JsonRpcProvider } from "ethers";

if (!localStorage.getItem("RivETHSessionData")) {
    localStorage.setItem("RivETHSessionData", JSON.stringify({
        lastAccount: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        lastDeployedContract: "",
        theme: "light"
    }));
}

// Elements
const CONTRACT_NAME = document.querySelector("#contract-name");
const ACCOUNTS = document.querySelector("#accounts");
const LOAD_BTN = document.querySelector("#load-contract");
const DEPLOY_BTN = document.querySelector("#deploy");
const DEPLOY_PARAMS = document.querySelector("#deploy-params");
const ETHER_INPUT = document.querySelector("#ether");

// RivETH endpoints (resolved dynamically at startup to support both Express proxy /rpc and direct Hardhat :8545)
const RIVETH_URL = `${location.origin}/`;
let RPC_URL = `${location.origin}/rpc`;
let provider = null;

const contractData = {
    name: "",
    abi: undefined,
    bytecode: undefined,
    address: undefined,
    hasConstructor: false,
    constructorParams: 0,
    isConstructorpayable: false,
};

let activeContract = null;

const txData = {
    contractAddress: undefined,
    hash: undefined,
    nonce: undefined,
    type: undefined,
    blockNumber: undefined,
    from: undefined,
    data: undefined,
    value: undefined,
    gasPrice: undefined,
    gasLimit: undefined,
    gasUsed: undefined,
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
};

const txs = [];
const functions = [];
let injectedProvider;

const KEY_BINDINGS = {
    l: LOAD_BTN,
    d: DEPLOY_BTN,
    c: document.querySelector("#eth-converter-btn"),
    t: document.querySelector("#theme-toggler"),
    a: ACCOUNTS,
    m: document.querySelector("#menu-trigger"),
    i: document.querySelector("#injected-provider-btn"),
    w: document.querySelector("#run-a-workflow"),
};

function applySavedTheme() {
    let session = {};
    try {
        session = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}") || {};
    } catch {
        session = {};
    }
    const savedTheme = session.theme;
    const toggle = document.querySelector("#theme-toggler");
    const cssLink = document.querySelector("#csslink");

    if (savedTheme === "dark") {
        if (cssLink) cssLink.href = "./src/darkmode.css";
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

async function fetchContractArtifacts(name) {
    // 1. Try solc-style ./artifacts/<Name>.abi & .bin (and Express server proxy route)
    const [abiRes, binRes] = await Promise.all([
        fetch(`${RIVETH_URL}artifacts/${name}.abi`),
        fetch(`${RIVETH_URL}artifacts/${name}.bin`),
    ]);

    if (abiRes.ok && binRes.ok) {
        const [abiText, binText] = await Promise.all([abiRes.text(), binRes.text()]);
        return { abi: abiText, bytecode: binText.trim() };
    }

    // 2. Fallback for static file servers when artifacts were built with `npx hardhat compile`
    const hardhatRes = await fetch(`${RIVETH_URL}artifacts/contracts/${name}.sol/${name}.json`);
    if (hardhatRes.ok) {
        const artifact = await hardhatRes.json();
        return {
            abi: JSON.stringify(artifact.abi),
            bytecode: artifact.bytecode,
        };
    }

    throw new Error("Compiled contract artifacts not found");
}

function formatShortAddress(addr) {
    return `${addr.slice(0, 7)}....${addr.slice(-5)}`;
}

function formatCompactAddress(addr) {
    return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function getActiveReadProvider() {
    return injectedProvider || provider;
}

function splitParamString(raw) {
    const values = [];
    let current = "";
    let inQuotes = false;
    let quoteChar = "";
    let depth = 0;

    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if ((ch === '"' || ch === "'") && raw[i - 1] !== "\\") {
            if (!inQuotes) {
                inQuotes = true;
                quoteChar = ch;
            } else if (quoteChar === ch) {
                inQuotes = false;
            }
            current += ch;
        } else if (!inQuotes && (ch === "[" || ch === "{")) {
            depth++;
            current += ch;
        } else if (!inQuotes && (ch === "]" || ch === "}")) {
            depth--;
            current += ch;
        } else if (!inQuotes && depth === 0 && ch === ",") {
            values.push(current.trim());
            current = "";
        } else {
            current += ch;
        }
    }
    if (current.trim() !== "") {
        values.push(current.trim());
    }
    return values;
}

function parseConstructorArg(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    try {
        return JSON.parse(trimmed);
    } catch {
        return trimmed;
    }
}

function parseFunctionArg(value, solidityType) {
    const trimmed = value.trim();
    if (solidityType.includes("int") && !solidityType.endsWith("[]")) {
        return BigInt(trimmed);
    }
    if (solidityType.startsWith("byte") || solidityType === "address" || solidityType === "string") {
        if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
            return JSON.parse(trimmed);
        }
        return trimmed;
    }
    return JSON.parse(trimmed);
}

window.addEventListener("DOMContentLoaded", () => {
    applySavedTheme();
});

window.onload = async function () {
    try {
        await resolveProvider();
        await loadData();
    } catch (error) {
        setDisconnectedStatus(error.message);
        CREATE_MODAL(`${error.message || error}. Cannot connect, is the Hardhat node running?`, "error");
    }
};

function setDisconnectedStatus(msg) {
    const providerEl = document.querySelector("#provider");
    if (providerEl) {
        providerEl.innerHTML = `<span class="status-dot status-offline" aria-hidden="true"></span><span class="status-text-error">Disconnected</span>`;
        providerEl.title = msg || "Cannot connect to Hardhat node";
    }
}

CONTRACT_NAME.oninput = function (input) {
    LOAD_BTN.disabled = input.target.value.trim().length === 0;
};

CONTRACT_NAME.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !LOAD_BTN.disabled) {
        LOAD_BTN.click();
    }
});

ACCOUNTS.addEventListener("change", () => {
    let sessionData = {};
    try {
        sessionData = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}") || {};
    } catch {
        sessionData = {};
    }
    localStorage.setItem("RivETHSessionData", JSON.stringify({
        ...sessionData,
        lastAccount: ACCOUNTS.value,
    }));
});

async function loadData() {
    try {
        if (!provider) await resolveProvider();
        const activeRead = getActiveReadProvider();
        const providerEl = document.querySelector("#provider");
        const walletBtn = document.querySelector("#injected-provider-btn");
        const walletDot = document.querySelector("#injected-provider-status");

        const accounts = await activeRead.listAccounts();
        const network = await activeRead.getNetwork();

        if (injectedProvider) {
            providerEl.innerHTML = `<span class="status-dot status-online" aria-hidden="true"></span><span>Wallet · Chain ${network.chainId}</span>`;
            providerEl.title = `Connected to injected wallet (Chain ID ${network.chainId})`;
            if (walletBtn) walletBtn.textContent = "Disconnect";
            if (walletDot) walletDot.classList.add("connected");
        } else {
            const blockNumber = await provider.getBlockNumber();
            const displayUrl = RPC_URL.startsWith("http://127") || RPC_URL.startsWith("http://localhost")
                ? RPC_URL
                : `${RPC_URL.replace(/^https?:\/\//, "").slice(0, 26)}...`;
            providerEl.innerHTML = `<span class="status-dot status-online" aria-hidden="true"></span><span>Hardhat · #${blockNumber}</span>`;
            providerEl.title = `Connected to ${RPC_URL} (${displayUrl})`;
            if (walletBtn) walletBtn.textContent = "Wallet";
            if (walletDot) {
                walletDot.classList.remove("connected");
                walletDot.title = "Injected Provider - Disconnected";
            }
        }

        const balances = await Promise.all(
            accounts.map((account) => activeRead.getBalance(account.address))
        );

        const prevSelection = ACCOUNTS.value;
        ACCOUNTS.innerHTML = "";
        accounts.forEach((account, index) => {
            const ethBalance = Number(ethers.formatEther(balances[index])).toFixed(4).replace(/\.?0+$/, "");
            const option = document.createElement("option");
            option.value = account.address;
            option.textContent = `${formatShortAddress(account.address)} (${ethBalance} ETH)`;
            ACCOUNTS.appendChild(option);
        });

        let session = {};
        try {
            session = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}") || {};
        } catch {
            session = {};
        }
        const preferred = prevSelection && prevSelection !== "---" ? prevSelection : session.lastAccount;
        if (preferred && accounts.some((a) => a.address.toLowerCase() === preferred.toLowerCase())) {
            const matched = accounts.find((a) => a.address.toLowerCase() === preferred.toLowerCase());
            ACCOUNTS.value = matched.address;
        } else if (accounts[0]) {
            ACCOUNTS.value = accounts[0].address;
        }

        if (injectedProvider && accounts[0] && walletDot) {
            const selectedIdx = Math.max(0, ACCOUNTS.selectedIndex);
            const selectedBalance = Number(ethers.formatEther(balances[selectedIdx] || 0n)).toFixed(4);
            walletDot.title = `Injected Provider - Connected (${formatShortAddress(ACCOUNTS.value)} · ${selectedBalance} ETH)`;
        }

        if (contractData.address) {
            await getContractBalance(contractData.address);
        }

        applySavedTheme();
    } catch (error) {
        setDisconnectedStatus(error.message);
        CREATE_MODAL(`${error.message || error}. Cannot connect, is the Hardhat node running?`, "error");
    }
}

async function getContractBalance(contractAddress) {
    const balance = await getActiveReadProvider().getBalance(contractAddress);
    const contractBalance = Number(ethers.formatEther(balance)).toFixed(4).replace(/\.?0+$/, "");
    const el = document.querySelector("#contract-balance");
    el.style.display = "flex";
    el.innerHTML = `<span style='padding: .5rem'><code>${formatCompactAddress(contractAddress)}</code></span><span>Balance: <strong>${contractBalance} ETH</strong></span>`;
}

async function loadContractByName(name, showModalOnError = true) {
    if (!name) return false;
    try {
        contractData.name = name;
        contractData.hasConstructor = false;
        contractData.constructorParams = 0;
        contractData.isConstructorpayable = false;
        DEPLOY_PARAMS.value = "";
        DEPLOY_PARAMS.disabled = true;

        const { abi, bytecode } = await fetchContractArtifacts(name);
        contractData.abi = abi;
        contractData.bytecode = bytecode;

        const parsedAbi = JSON.parse(contractData.abi);
        const ctor = parsedAbi.find((entry) => entry.type === "constructor");

        document.querySelector("#constructor").style.display = "flex";
        document.querySelector("#name-of-compiled-contract").textContent = name;

        if (ctor && ctor.inputs && ctor.inputs.length > 0) {
            contractData.hasConstructor = true;
            contractData.constructorParams = ctor.inputs.length;
            DEPLOY_PARAMS.disabled = false;
            DEPLOY_PARAMS.placeholder = ctor.inputs.map((p) => `${p.type} ${p.name}`).join(", ");
            DEPLOY_BTN.disabled = true;
            contractData.isConstructorpayable = ctor.stateMutability === "payable";
        } else {
            DEPLOY_BTN.disabled = false;
            DEPLOY_PARAMS.disabled = true;
            DEPLOY_PARAMS.placeholder = "No constructor arguments";
            if (ctor && ctor.stateMutability === "payable") {
                contractData.isConstructorpayable = true;
            }
        }
        return true;
    } catch (error) {
        if (showModalOnError) {
            CREATE_MODAL(
                `Error locating compiled contract <code>${name}</code>.<br><br>Run <code>./compile ${name}</code> or <code>npx hardhat compile</code> to build contract artifacts.`,
                "error"
            );
        }
        throw error;
    }
}

LOAD_BTN.onclick = async function () {
    const name = CONTRACT_NAME.value.trim();
    if (!name) return;
    await loadContractByName(name, true).catch(() => {});
};

function createInteractionButtons(entry) {
    const mutability = entry.stateMutability || "nonpayable";
    const labelName = entry.name || entry.type;
    const ul = document.querySelector("#interaction-panel ul");

    const li = document.createElement("li");
    li.innerHTML = `
        <div class="wrap">
            <div class="fn-header">
                <button
                    data-name="${labelName}"
                    data-outputs='${JSON.stringify(entry.outputs || [])}'
                    id="${labelName}"
                    class="${entry.type !== "receive" && entry.type !== "fallback" ? "contract-function" : ""} ${mutability}"
                    title="${labelName} (${mutability})"
                >${labelName}</button>
            </div>
            <p class="fn-inputs"></p>
        </div>
        <output id="result-${labelName}"></output>
    `;
    ul.appendChild(li);
}

function getFunctions() {
    functions.length = 0;
    const contractABIJSON = JSON.parse(contractData.abi);
    const ul = document.querySelector("#interaction-panel ul");
    ul.innerHTML = "";

    contractABIJSON.forEach((entry) => {
        if (
            entry.type === "function" &&
            entry.name &&
            ["view", "pure", "nonpayable", "payable"].includes(entry.stateMutability)
        ) {
            functions.push(entry);
            createInteractionButtons(entry);
        }
    });

    contractABIJSON.forEach((entry) => {
        if (entry.type === "receive" || entry.type === "fallback") {
            createInteractionButtons(entry);
        }
        if (entry.type === "fallback") {
            const fallbackBtn = document.querySelector("#fallback");
            if (fallbackBtn) {
                fallbackBtn.closest(".wrap").querySelector(".fn-inputs").innerHTML =
                    `<input placeholder="Hex or text calldata" id="fallback-message" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"/>`;
            }
        }
    });

    const inputContainers = [...document.querySelectorAll("#interaction-panel ul li .fn-inputs")];
    functions.forEach((func, ind) => {
        if (func.name && func.inputs.length !== 0 && inputContainers[ind]) {
            func.inputs.forEach((f) => {
                inputContainers[ind].innerHTML += `<input placeholder="${f.type} ${f.name}" data-type="${f.type}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"/>`;
            });
        }
    });
}

function renderTxSummaryBar() {
    const wrap = document.querySelector("#tx-details #details-wrap");
    let header = wrap.querySelector(".tx-feed-header");
    if (!header) {
        header = document.createElement("div");
        header.className = "tx-feed-header";
        header.innerHTML = `
            <div>
                <h2>Transaction Inspector</h2>
                <p class="tx-feed-subtitle"><span id="tx-count">0</span> executed transactions in this session</p>
            </div>
            <button type="button" id="clear-tx-btn" class="btn-secondary">Clear Feed</button>
        `;
        wrap.prepend(header);
        header.querySelector("#clear-tx-btn").onclick = () => {
            txs.length = 0;
            wrap.innerHTML = "";
            wrap.style.display = "none";
            document.querySelector("#intro").style.display = "flex";
        };
    }
    const countEl = header.querySelector("#tx-count");
    if (countEl) countEl.textContent = String(txs.length);
}

function getTxData(transactionData, txKind) {
    document.querySelector("#intro").style.display = "none";
    const wrap = document.querySelector("#tx-details #details-wrap");
    wrap.style.display = "block";
    renderTxSummaryBar();

    const kind = txKind || (transactionData.contractAddress ? "Deployment" : "Call");
    const badgeClass = kind === "Deployment" ? "tx-badge-deployment" : "tx-badge-call";

    const table = document.createElement("table");
    table.id = transactionData.hash;
    table.className = "tx-table";

    const caption = document.createElement("caption");
    caption.innerHTML = `<span class="tx-status-badge ${badgeClass}">${kind}</span> <span class="tx-hash-label">${transactionData.hash}</span>`;
    table.appendChild(caption);

    const tbody = document.createElement("tbody");
    const weiKeys = new Set(["value", "gasPrice", "gasLimit", "maxFeePerGas", "maxPriorityFeePerGas", "gasUsed"]);

    for (const key in transactionData) {
        if (transactionData[key] === undefined || transactionData[key] === null) continue;
        const tr = document.createElement("tr");
        const val = weiKeys.has(key)
            ? `${transactionData[key]} wei`
            : String(transactionData[key]);
        const extra = key === "gasUsed" && transactionData.gasLimit
            ? ` <em>(${((Number(transactionData[key]) * 100) / Number(transactionData.gasLimit)).toFixed(2)}%)</em>`
            : "";

        tr.innerHTML = `
            <td>${key}</td>
            <td id="${key}">${val}${extra}</td>
        `;
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    wrap.appendChild(table);
    table.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function handleFallbackAndReceiveTxs(response, receipt) {
    const snapshot = {};
    for (const key in txData) {
        txData[key] = response[key] !== undefined ? response[key] : receipt[key];
        snapshot[key] = txData[key];
    }
    txData.gasUsed = receipt.gasUsed;
    snapshot.gasUsed = receipt.gasUsed;

    const sessionData = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}");
    localStorage.setItem("RivETHSessionData", JSON.stringify({
        ...sessionData,
        lastAccount: ACCOUNTS.value,
    }));

    txs.push(snapshot);
    getTxData(snapshot, "Call");
    await loadData();
}

async function getActiveSigner() {
    if (injectedProvider) {
        return injectedProvider.getSigner(ACCOUNTS.value && ACCOUNTS.value !== "---" ? ACCOUNTS.value : undefined);
    }
    return provider.getSigner(ACCOUNTS.selectedIndex >= 0 ? ACCOUNTS.selectedIndex : 0);
}

function formatCallResult(result) {
    if (typeof result === "bigint") {
        return result.toString();
    }
    if (Array.isArray(result)) {
        return result.map((item) => (typeof item === "bigint" ? item.toString() : String(item))).join(", ");
    }
    if (result === undefined || result === null) {
        return "";
    }
    return typeof result === "string" ? result.trim() : String(result);
}

async function executeFunctionButton(contract, btn, showModalOnError = true) {
    try {
        const inputs = Array.from(btn.closest(".wrap").querySelectorAll(".fn-inputs input"));
        const args = inputs.map((input) => parseFunctionArg(input.value, input.dataset.type || ""));
        const resultElement = btn.closest("li").querySelector("output");
        if (resultElement) resultElement.textContent = "";

        let result;
        if (btn.classList.contains("pure") || btn.classList.contains("view")) {
            result = await contract[btn.dataset.name](...args);
        } else {
            const signer = await getActiveSigner();
            const contractWithSigner = contract.connect(signer);
            const txOptions = {};

            const weiValue = BigInt(ETHER_INPUT.value || "0");
            if (btn.classList.contains("payable") && weiValue !== 0n) {
                txOptions.value = weiValue;
            }

            const contractTxResponse = await contractWithSigner[btn.dataset.name](...args, txOptions);
            const txReceipt = await contractTxResponse.wait();

            const snapshot = {};
            for (const key in txData) {
                txData[key] = contractTxResponse[key] !== undefined ? contractTxResponse[key] : txReceipt[key];
                snapshot[key] = txData[key];
            }
            txData.gasUsed = txReceipt.gasUsed;
            snapshot.gasUsed = txReceipt.gasUsed;

            const sessionData = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}");
            localStorage.setItem("RivETHSessionData", JSON.stringify({
                ...sessionData,
                lastAccount: ACCOUNTS.value,
            }));

            txs.push(snapshot);
            getTxData(snapshot, "Call");
            await loadData();
        }

        const formattedResult = formatCallResult(result);
        if (resultElement) {
            resultElement.textContent = formattedResult;
        }
        return formattedResult;
    } catch (error) {
        if (showModalOnError) {
            CREATE_MODAL(error.shortMessage || error.message || String(error), "error");
        }
        throw error;
    }
}

function bindContractHandlers(contract) {
    const parsedAbi = JSON.parse(contractData.abi);

    parsedAbi.forEach((entry) => {
        if (entry.type === "fallback") {
            const btn = document.querySelector("#fallback");
            if (btn) {
                btn.onclick = async function () {
                    try {
                        const signer = await getActiveSigner();
                        const rawMsg = document.querySelector("#fallback-message").value.trim();
                        const data = rawMsg.startsWith("0x") ? rawMsg : ethers.hexlify(ethers.toUtf8Bytes(rawMsg));
                        const fallbackTx = await signer.sendTransaction({
                            to: await contract.getAddress(),
                            value: BigInt(ETHER_INPUT.value || "0"),
                            data,
                        });
                        const txReceipt = await fallbackTx.wait();
                        await handleFallbackAndReceiveTxs(fallbackTx, txReceipt);
                    } catch (error) {
                        CREATE_MODAL(error.shortMessage || error.message || String(error), "error");
                    }
                };
            }
        }

        if (entry.type === "receive") {
            const btn = document.querySelector("#receive");
            if (btn) {
                btn.onclick = async function () {
                    try {
                        const signer = await getActiveSigner();
                        const receiveTx = await signer.sendTransaction({
                            to: await contract.getAddress(),
                            value: BigInt(ETHER_INPUT.value || "0"),
                        });
                        const txReceipt = await receiveTx.wait();
                        await handleFallbackAndReceiveTxs(receiveTx, txReceipt);
                    } catch (error) {
                        CREATE_MODAL(error.shortMessage || error.message || String(error), "error");
                    }
                };
            }
        }
    });

    [...document.querySelectorAll(".contract-function")].forEach((btn) => {
        btn.onclick = async function () {
            await executeFunctionButton(contract, btn, true).catch(() => {});
        };
    });
}

async function deployLoadedContract(showModalOnError = true) {
    const wrap = document.querySelector("#tx-details #details-wrap");
    try {
        document.querySelector("#intro").style.display = "none";
        wrap.style.display = "block";
        if (txs.length === 0) {
            wrap.innerHTML = `<div class="deploying-banner">Deploying ${CONTRACT_NAME.value.trim()}...</div>`;
        }

        const signer = await getActiveSigner();
        const deploymentOverrides = {};
        let deployParams = [];

        if (contractData.hasConstructor && DEPLOY_PARAMS.value.trim() !== "") {
            deployParams = splitParamString(DEPLOY_PARAMS.value.trim()).map(parseConstructorArg);
        }

        if (contractData.isConstructorpayable) {
            const weiVal = BigInt(ETHER_INPUT.value || "0");
            if (weiVal > 0n) {
                deploymentOverrides.value = weiVal;
            }
        }

        const factory = new ethers.ContractFactory(contractData.abi, contractData.bytecode, signer);
        const contract = contractData.constructorParams >= 1
            ? await factory.deploy(...deployParams, deploymentOverrides)
            : await factory.deploy(deploymentOverrides);

        await contract.waitForDeployment();
        activeContract = contract;

        const txResponse = contract.deploymentTransaction();
        const txReceipt = await txResponse.wait();

        const snapshot = {};
        for (const key in txData) {
            txData[key] = txResponse[key] !== undefined ? txResponse[key] : txReceipt[key];
            snapshot[key] = txData[key];
        }
        txData.gasUsed = txReceipt.gasUsed;
        snapshot.gasUsed = txReceipt.gasUsed;

        const deployedAddr = await contract.getAddress();
        txData.contractAddress = deployedAddr;
        snapshot.contractAddress = deployedAddr;
        contractData.address = deployedAddr;

        const deployingBanner = wrap.querySelector(".deploying-banner");
        if (deployingBanner) deployingBanner.remove();

        txs.push(snapshot);
        getTxData(snapshot, "Deployment");
        getFunctions();
        bindContractHandlers(contract);

        const sessionData = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}");
        localStorage.setItem("RivETHSessionData", JSON.stringify({
            ...sessionData,
            lastAccount: ACCOUNTS.value,
            lastDeployedContract: deployedAddr,
        }));

        await loadData();
        return deployedAddr;
    } catch (error) {
        if (txs.length === 0) {
            wrap.style.display = "none";
            document.querySelector("#intro").style.display = "flex";
        }
        if (showModalOnError) {
            CREATE_MODAL(error.shortMessage || error.message || String(error), "error");
        }
        throw error;
    }
}

DEPLOY_BTN.onclick = async function () {
    await deployLoadedContract(true).catch(() => {});
};

DEPLOY_PARAMS.oninput = function (e) {
    if (contractData.hasConstructor) {
        const parts = splitParamString(e.target.value.trim());
        DEPLOY_BTN.disabled = !(parts.length === contractData.constructorParams && parts[contractData.constructorParams - 1] !== "");
    }
};

document.querySelector("#eth-converter-btn").onclick = function () {
    CREATE_MODAL(`
        <div class="modal-section">
            <h3>ETH Unit Converter</h3>
            <p class="modal-subtitle">Convert between Wei, Gwei, and Ether</p>
            <div class="converter-grid">
                <div class="converter-field">
                    <label for="wei">WEI</label>
                    <input type="number" min="0" value="1000000000000000000" id="wei" autocomplete="off" autofocus>
                </div>
                <div class="converter-field">
                    <label for="gwei">GWEI</label>
                    <input type="text" value="${ethers.formatUnits("1000000000000000000", "gwei")}" id="gwei" autocomplete="off" readonly>
                </div>
                <div class="converter-field">
                    <label for="ethvalue">ETH</label>
                    <input type="text" value="${ethers.formatEther("1000000000000000000")}" id="ethvalue" autocomplete="off" readonly>
                </div>
            </div>
        </div>
    `, "info");

    document.querySelector("#wei").oninput = function (e) {
        const weiValue = e.target.value.trim();
        if (!weiValue || Number(weiValue) < 0) return;
        try {
            document.querySelector("#gwei").value = ethers.formatUnits(weiValue, "gwei");
            document.querySelector("#ethvalue").value = ethers.formatEther(weiValue);
        } catch {
            // ignore partial input
        }
    };
};

document.querySelector("#menu-trigger").onclick = function () {
    CREATE_MODAL(`
        <div class="menu">
            <h3>RivETH Toolkit</h3>
            <p class="modal-subtitle">Keyboard Shortcuts &amp; Navigation</p>
            <div>
                <ul>
                    <li><kbd>T</kbd><span>Toggle theme</span></li>
                    <li><kbd>L</kbd><span>Load contract</span></li>
                    <li><kbd>W</kbd><span>Run workflow</span></li>
                    <li><kbd>M</kbd><span>Open menu</span></li>
                    <li><kbd>A</kbd><span>Switch accounts</span></li>
                    <li><kbd>C</kbd><span>ETH converter</span></li>
                    <li><kbd>I</kbd><span>Inject provider</span></li>
                    <li><kbd>D</kbd><span>Deploy contract</span></li>
                </ul>
                <div class="menu-actions">
                    <a class="launch-explorer-btn" href="./explorer/explorer.html" target="_blank" rel="noopener noreferrer">Launch RivETHScan Explorer</a>
                </div>
            </div>
        </div>
    `, "info");
};

let walletListenersBound = false;

function bindWalletEvents() {
    if (walletListenersBound || !window.ethereum || typeof window.ethereum.on !== "function") return;
    walletListenersBound = true;

    window.ethereum.on("accountsChanged", async (accounts) => {
        if (!injectedProvider) return;
        if (!accounts || accounts.length === 0) {
            injectedProvider = undefined;
            await loadData();
            return;
        }
        injectedProvider = new ethers.BrowserProvider(window.ethereum);
        await loadData();
    });

    window.ethereum.on("chainChanged", async () => {
        if (!injectedProvider) return;
        injectedProvider = new ethers.BrowserProvider(window.ethereum);
        await loadData();
    });
}

document.querySelector("#injected-provider-btn").onclick = async function () {
    try {
        if (!injectedProvider) {
            if (!window.ethereum) {
                CREATE_MODAL("No injected Web3 wallet found (such as MetaMask or Frame). Using local Hardhat accounts.", "error");
                return;
            }
            const browserProvider = new ethers.BrowserProvider(window.ethereum);
            await browserProvider.send("eth_requestAccounts", []);
            injectedProvider = browserProvider;
            bindWalletEvents();
            await loadData();

            const network = await injectedProvider.getNetwork();
            CREATE_MODAL(`Connected to injected wallet on Chain ID <code>${network.chainId}</code> (${formatShortAddress(ACCOUNTS.value)}).`, "info");
        } else {
            injectedProvider = undefined;
            await loadData();
            CREATE_MODAL("Injected wallet disconnected. Switched back to local Hardhat accounts.", "info");
        }
    } catch (error) {
        injectedProvider = undefined;
        await loadData().catch(() => {});
        CREATE_MODAL(error.shortMessage || error.message || String(error), "error");
    }
};

window.onkeydown = function (e) {
    if (
        Object.keys(KEY_BINDINGS).includes(e.key.toLowerCase()) &&
        document.activeElement === document.body &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
    ) {
        if (e.key.toLowerCase() === "a") {
            if (typeof ACCOUNTS.showPicker === "function") ACCOUNTS.showPicker();
            else ACCOUNTS.focus();
            return;
        }
        const target = KEY_BINDINGS[e.key.toLowerCase()];
        if (target) target.click();
    }
};

// Workflow runner (.riveth)
let isWorkflowRunning = false;

function parseWorkFlowContent(rawText) {
    const lines = rawText.split(/\r?\n/);
    const runs = [];
    let currentLabel = "";
    let currentStep = null;

    const flushStep = () => {
        if (currentStep) {
            runs.push(currentStep);
            currentStep = null;
        }
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#") || line.startsWith("//")) continue;

        if (line === "<=") {
            flushStep();
            currentLabel = "";
            continue;
        }

        const runMatch = line.match(/^Run\s+(.+?)(?:\s*=>|\s*:)?$/i);
        if (runMatch) {
            flushStep();
            currentLabel = runMatch[1].trim();
            continue;
        }

        const kvMatch = line.match(/^([a-zA-Z]+)\s*:\s*(.*)$/);
        if (!kvMatch) continue;

        const key = kvMatch[1].toLowerCase();
        const val = kvMatch[2].trim();

        if (key === "function") {
            flushStep();
            currentStep = {
                label: currentLabel,
                functionName: val,
                params: "",
                caller: "",
                value: "",
            };
        } else if (currentStep && (key === "params" || key === "caller" || key === "value")) {
            currentStep[key] = val;
        }
    }

    flushStep();
    return runs;
}

async function parseWorkFlowFile(file, customText = null) {
    if (isWorkflowRunning) {
        logWorkFlow("A workflow is already running. Please wait for it to finish.", "error");
        return;
    }

    try {
        let data = customText;
        if (data === null) {
            const res = await fetch(`${RIVETH_URL}workflows/${file}.riveth`);
            if (!res.ok) {
                throw new Error(`Workflow file workflows/${file}.riveth not found`);
            }
            data = await res.text();
        }

        const runs = parseWorkFlowContent(data);
        if (runs.length === 0) {
            throw new Error(`No executable steps found in ${file}.riveth`);
        }

        await runWorkFlow(file, runs);
    } catch (error) {
        logWorkFlow(error.message || String(error), "error");
    }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runWorkFlow(contractName, runArray) {
    isWorkflowRunning = true;
    try {
        logWorkFlow("<hr/>", "ok");
        logWorkFlow(`Loading ${contractName} contract...`, "ok");

        CONTRACT_NAME.value = contractName;
        LOAD_BTN.disabled = false;
        await loadContractByName(contractName, false);
        await delay(200);

        for (let i = 0; i < runArray.length; i++) {
            const step = runArray[i];
            const phasePrefix = step.label ? `[${step.label}] ` : "";

            if (step.caller) {
                ACCOUNTS.value = step.caller;
                ACCOUNTS.dispatchEvent(new Event("change", { bubbles: true }));
                await delay(150);
            }

            ETHER_INPUT.value = step.value ? step.value : "0";
            ETHER_INPUT.dispatchEvent(new Event("input", { bubbles: true }));

            if (step.functionName === "_") {
                logWorkFlow(`${phasePrefix}Deploying ${contractName}(${step.params || ""})...`, "ok");
                DEPLOY_PARAMS.value = step.params || "";
                DEPLOY_PARAMS.dispatchEvent(new Event("input", { bubbles: true }));
                DEPLOY_BTN.disabled = false;
                await delay(150);

                const deployedAddress = await deployLoadedContract(false);
                logWorkFlow(`${phasePrefix}Deployed ${contractName} at ${deployedAddress}`, "ok");
                continue;
            }

            if (!activeContract) {
                throw new Error(`Cannot call "${step.functionName}" before deploying ${contractName}`);
            }

            const fnBtn = document.querySelector(`#${CSS.escape(step.functionName)}`);
            if (!fnBtn) {
                throw new Error(`Function "${step.functionName}" not found in ${contractName}`);
            }

            const fnInputs = [...fnBtn.closest(".wrap").querySelectorAll(".fn-inputs input")];
            fnInputs.forEach((input) => {
                input.value = "";
            });

            let args = [];
            if (step.params) {
                args = splitParamString(step.params);
                for (let j = 0; j < args.length; j++) {
                    if (fnInputs[j]) {
                        fnInputs[j].value = args[j].trim();
                        fnInputs[j].dispatchEvent(new Event("input", { bubbles: true }));
                    }
                }
                await delay(150);
            }

            logWorkFlow(`${phasePrefix}Calling ${step.functionName}(${args.join(", ")})...`, "ok");
            const result = await executeFunctionButton(activeContract, fnBtn, false);
            logWorkFlow(`${phasePrefix}Executed ${step.functionName}(${args.join(", ")})`, "ok");

            if (result !== "") {
                logWorkFlow(`Return: ${result}`, "ok");
            }
        }

        logWorkFlow(`Workflow "${contractName}" completed (${runArray.length} steps).`, "ok");
    } catch (error) {
        logWorkFlow(`Error: ${error.shortMessage || error.message || error}`, "error");
    } finally {
        isWorkflowRunning = false;
    }
}

function openWorkflowPanel(contractName, customText = null) {
    document.querySelector("#modalbg").style.display = "none";
    document.querySelector("#workflow-logs-wrap").style.display = "flex";
    document.querySelector("#contract-area").classList.add("with-workflow");
    parseWorkFlowFile(contractName, customText);
}

document.querySelector("#run-a-workflow").onclick = function () {
    CREATE_MODAL(`
        <div class="modal-section">
            <h3>Run Automated Workflow</h3>
            <p class="modal-subtitle">Execute a scripted contract deployment and interaction sequence from <code>workflows/*.riveth</code> or load a local <code>.riveth</code> file.</p>
            <div class="workflow-picker">
                <input type="text" id="workflow-name-input" placeholder="Contract Name (e.g. ERC20)" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"/>
                <button id="run-btn" class="btn-primary">Run Workflow</button>
            </div>
            <div class="workflow-quick-list">
                <button type="button" class="quick-wf-btn" data-wf="ERC20">ERC20</button>
                <button type="button" class="quick-wf-btn" data-wf="AppStore">AppStore</button>
                <button type="button" class="quick-wf-btn" data-wf="Raffle">Raffle</button>
                <button type="button" class="quick-wf-btn" data-wf="WrappedETH">WrappedETH</button>
            </div>
            <div style="margin-top: 0.9rem; padding-top: 0.75rem; border-top: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;">
                <label for="workflow-file-input" style="font-size: 0.82rem; color: var(--text-secondary);">Or choose local .riveth file:</label>
                <input type="file" id="workflow-file-input" accept=".riveth,text/plain" style="font-size: 0.8rem; max-width: 240px;"/>
            </div>
        </div>
    `, "info");

    document.querySelector("#run-btn").onclick = function () {
        const name = document.querySelector("#workflow-name-input").value.trim();
        if (name) openWorkflowPanel(name);
    };

    document.querySelectorAll(".quick-wf-btn").forEach((btn) => {
        btn.onclick = () => openWorkflowPanel(btn.dataset.wf);
    });

    const fileInput = document.querySelector("#workflow-file-input");
    if (fileInput) {
        fileInput.onchange = async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const text = await file.text();
            const contractName = file.name.replace(/\.riveth$/i, "");
            openWorkflowPanel(contractName, text);
        };
    }
};

document.querySelectorAll(".intro-wf-btn").forEach((btn) => {
    btn.onclick = () => openWorkflowPanel(btn.dataset.wf);
});

document.querySelector("#close-workflow-panel").onclick = function () {
    document.querySelector("#contract-area").classList.remove("with-workflow");
    document.querySelector("#workflow-logs-wrap").style.display = "none";
};

function logWorkFlow(update, status) {
    const logs = document.querySelector("#workflow-logs");
    if (!logs) return;
    if (update === "<hr/>") {
        logs.innerHTML += "<hr/>";
        return;
    }
    const p = document.createElement("p");
    p.className = status === "ok" ? "log-ok" : "log-error";
    p.textContent = `=> ${update}`;
    logs.appendChild(p);
    p.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
