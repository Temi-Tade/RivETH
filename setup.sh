#!/usr/bin/env bash
set -euo pipefail

REPO="Temi-Tade/RivETH"
BRANCH="main"
REPO_TARBALL_URL="https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz"
REPO_ZIP_URL="https://github.com/${REPO}/archive/refs/heads/${BRANCH}.zip"

SOLC_VERSION="0.9.0"
SOLC_RELEASE_BASE="https://github.com/argotorg/solidity/releases/download/v${SOLC_VERSION}"
OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
export HARDHAT_DISABLE_TELEMETRY_PROMPT=true

TEMP_PATHS=()
cleanup_temps() {
    local p
    for p in "${TEMP_PATHS[@]:-}"; do
        if [ -n "$p" ] && [ -e "$p" ]; then
            rm -rf "$p"
        fi
    done
}
trap cleanup_temps EXIT INT TERM

echo "==> Detecting operating system: ${OS_NAME} (${ARCH_NAME})"

if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
    echo "Error: curl is required. Please install curl and try again."
    exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "Error: Node.js and npm are required. Please install Node.js LTS from https://nodejs.org/"
    exit 1
fi

download_file() {
    local url="$1"
    local dest="$2"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$url" -o "$dest"
    elif command -v wget >/dev/null 2>&1; then
        wget -qO "$dest" "$url"
    else
        echo "Error: Neither curl nor wget is installed."
        return 1
    fi
}

STARTED_IN_REPO=false

download_repo() {
    if [ -f "package.json" ] && [ -f "hardhat.config.js" ] && [ -d "contracts" ]; then
        STARTED_IN_REPO=true
        echo "==> RivETH repository already present in ${PWD}."
        return 0
    fi

    local target_dir="$PWD"
    if [ "$(basename "$PWD")" != "RivETH" ]; then
        target_dir="${PWD}/RivETH"
        mkdir -p "$target_dir"
    fi

    if [ -f "${target_dir}/package.json" ] && [ -f "${target_dir}/hardhat.config.js" ] && [ -d "${target_dir}/contracts" ]; then
        echo "==> RivETH repository already present in ${target_dir}."
        cd "$target_dir"
        return 0
    fi

    local tmp_dir
    tmp_dir="$(mktemp -d)"
    TEMP_PATHS+=("$tmp_dir")

    echo "==> Downloading RivETH repository archive via curl (no git tracking)..."
    if command -v tar >/dev/null 2>&1 && download_file "$REPO_TARBALL_URL" "${tmp_dir}/riveth.tar.gz"; then
        echo "==> Extracting RivETH into ${target_dir}..."
        tar -xzf "${tmp_dir}/riveth.tar.gz" -C "$target_dir" --strip-components=1
    elif command -v unzip >/dev/null 2>&1 && download_file "$REPO_ZIP_URL" "${tmp_dir}/riveth.zip"; then
        echo "==> Extracting RivETH zip into ${target_dir}..."
        unzip -q "${tmp_dir}/riveth.zip" -d "${tmp_dir}/unzipped"
        local extracted_root
        extracted_root="$(find "${tmp_dir}/unzipped" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
        if [ -z "$extracted_root" ]; then
            echo "Error: Failed to locate extracted RivETH directory."
            exit 1
        fi
        cp -R "${extracted_root}/." "$target_dir/"
    else
        echo "Error: Failed to download or extract RivETH (requires curl and tar or unzip)."
        exit 1
    fi

    cd "$target_dir"

    local script_file
    for script_file in setup.sh init compile UpdateRivETH; do
        if [ -f "$script_file" ]; then
            chmod +x "$script_file"
        fi
    done
}

install_unix_binary() {
    local tmp_bin="$1"
    local target_dir="/usr/local/bin"
    local target_path="${target_dir}/solc"

    chmod +x "$tmp_bin"
    if [ -w "$target_dir" ]; then
        mv "$tmp_bin" "$target_path"
    elif command -v sudo >/dev/null 2>&1; then
        sudo mkdir -p "$target_dir"
        sudo mv "$tmp_bin" "$target_path"
        sudo chmod +x "$target_path"
    else
        target_dir="${HOME}/.local/bin"
        target_path="${target_dir}/solc"
        mkdir -p "$target_dir"
        mv "$tmp_bin" "$target_path"
        echo "Installed solc to ${target_path}. Ensure ${target_dir} is in your PATH."
    fi
}

install_solc() {
    if command -v solc >/dev/null 2>&1; then
        if solc --version 2>/dev/null | grep -q "${SOLC_VERSION}"; then
            echo "==> solc ${SOLC_VERSION} is already installed."
            return 0
        fi
    fi

    local tmp_file
    tmp_file="$(mktemp)"
    TEMP_PATHS+=("$tmp_file")

    case "$OS_NAME" in
        Linux*)
            echo "==> Installing solc v${SOLC_VERSION} for Linux..."
            local linux_url="${SOLC_RELEASE_BASE}/solc-static-linux"
            if [ "$ARCH_NAME" = "aarch64" ] || [ "$ARCH_NAME" = "arm64" ]; then
                echo "Note: Official solc-static-linux builds target x86_64. Falling back to Hardhat/solc-js if native binary cannot execute."
            fi
            if download_file "$linux_url" "$tmp_file"; then
                install_unix_binary "$tmp_file"
            else
                echo "Warning: Could not download solc binary; Hardhat will manage Solidity compilation automatically."
            fi
            ;;
        Darwin*)
            echo "==> Installing solc v${SOLC_VERSION} for macOS..."
            local mac_url="${SOLC_RELEASE_BASE}/solc-macos"
            if download_file "$mac_url" "$tmp_file"; then
                install_unix_binary "$tmp_file"
            elif command -v brew >/dev/null 2>&1; then
                echo "Warning: Direct download failed; trying Homebrew..."
                brew tap ethereum/ethereum >/dev/null 2>&1 || true
                brew install solidity || true
            else
                echo "Warning: Could not download solc-macos; Hardhat will manage Solidity compilation automatically."
            fi
            ;;
        MINGW*|MSYS*|CYGWIN*)
            echo "==> Installing solc v${SOLC_VERSION} for Windows (Git Bash / MSYS2)..."
            local win_dir="${HOME}/bin"
            local win_bin="${win_dir}/solc.exe"
            local win_url="${SOLC_RELEASE_BASE}/solc-windows.exe"
            mkdir -p "$win_dir"
            if download_file "$win_url" "$win_bin"; then
                chmod +x "$win_bin"
                echo "Installed solc.exe to ${win_bin}. Add ${win_dir} to your PATH if needed."
            else
                echo "Warning: Could not download solc-windows.exe; Hardhat will manage Solidity compilation automatically."
            fi
            ;;
        *)
            echo "Warning: Unsupported OS '${OS_NAME}' for standalone solc binary. Using Hardhat / solc-js instead."
            ;;
    esac
}

download_repo
install_solc

if command -v solc >/dev/null 2>&1; then
    solc --version || true
fi

rm -f bun.lock

if [ -d "node_modules/@nomicfoundation/hardhat-toolbox" ]; then
    echo "==> Removing legacy Hardhat v2 node_modules to avoid dependency conflicts..."
    rm -rf node_modules cache
fi

if [ -f "package-lock.json" ] && grep -q '"node_modules/@nomicfoundation/hardhat-toolbox"' package-lock.json 2>/dev/null; then
    echo "==> Removing stale Hardhat v2 package-lock.json..."
    rm -f package-lock.json
fi

echo "==> Installing Node.js dependencies..."
npm install

echo "==> Compiling Solidity contracts..."
npx hardhat build

echo ""
if [ "$STARTED_IN_REPO" = true ]; then
    echo "Setup complete! Run './init' to start the local Hardhat node and RivETH web server."
else
    echo "Setup complete! Run 'cd RivETH && ./init' (or './init' if already inside RivETH) to start the local Hardhat node and RivETH web server."
fi
