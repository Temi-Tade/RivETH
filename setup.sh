#!/usr/bin/env bash
set -euo pipefail

SOLC_VERSION="0.9.0"
SOLC_RELEASE_BASE="https://github.com/argotorg/solidity/releases/download/v${SOLC_VERSION}"
OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
export HARDHAT_DISABLE_TELEMETRY_PROMPT=true

echo "==> Detecting operating system: ${OS_NAME} (${ARCH_NAME})"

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
    trap 'rm -f "$tmp_file"' RETURN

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

install_solc

if command -v solc >/dev/null 2>&1; then
    solc --version || true
fi

echo "==> Installing Node.js dependencies..."
npm install

echo "==> Compiling Solidity contracts..."
npx hardhat compile

echo ""
echo "Setup complete! Run './init' to start the local Hardhat node and RivETH web server."
