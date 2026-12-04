#!/usr/bin/env bash
# Deploys Lapse on testnets and installs it on the demo wallet.
#
#   1. LapseReactive on Reactive Lasna, funded with lREACT
#   2. On Base Sepolia and Unichain Sepolia: LapseAccount (the EIP-7702 delegate), a little ETH for
#      the wallet, then one EIP-7702 transaction from the wallet that delegates to LapseAccount and
#      configures it with the LapseReactive address in the same transaction
#   3. Source verification on Basescan and Uniscan, when ETHERSCAN_KEY is set
#
# Safe to re-run: finished steps are skipped, and a chain the deployer can't pay on is skipped
# with a message, so funding it and running again picks up from there.
#
# Usage: script/deploy.sh   (from contracts/, with .env filled in)
# Variables already in the environment win over .env, e.g. REACTIVE_FUNDING=2 script/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

while IFS= read -r line || [ -n "$line" ]; do
  [[ $line =~ ^([A-Z_][A-Z0-9_]*)=(.*)$ ]] || continue
  name=${BASH_REMATCH[1]}
  [ -n "${!name:-}" ] || export "$name=${BASH_REMATCH[2]}"
done < .env

# PRIVATE_KEY is accepted as the deployer key.
export DEPLOYER_KEY=${DEPLOYER_KEY:-${PRIVATE_KEY:-}}
: "${DEPLOYER_KEY:?set DEPLOYER_KEY (or PRIVATE_KEY) in contracts/.env}"
: "${WALLET_KEY:?set WALLET_KEY in contracts/.env (cast wallet new)}"

LASNA_FAUCET_BASE=0x2afaFD298b23b62760711756088F75B7409f5967 # 1 ETH -> 100 lREACT
DEPLOYER=$(cast wallet address --private-key "$DEPLOYER_KEY")
WALLET=$(cast wallet address --private-key "$WALLET_KEY")
mkdir -p deployments

echo "deployer $DEPLOYER"
echo "wallet   $WALLET"

wei() { cast to-wei "$1"; }
lt() { python3 -I -c "import sys; sys.exit(0 if int('$1') < int('$2') else 1)"; }
lower() { tr '[:upper:]' '[:lower:]'; }
has_code() { [ "$(cast code "$1" --rpc-url "$2")" != "0x" ]; }
# Enough for a contract deployment plus the wallet's funding, at testnet gas prices.
MIN_DEPLOYER_WEI=$(python3 -I -c "print($(wei "$WALLET_FUNDING") + 10**15)")

# --- 1. LapseReactive on Lasna -------------------------------------------------------------------
REACTIVE_JSON=deployments/5318007.json
if [ -f "$REACTIVE_JSON" ] && [ "$(jq -r .wallet "$REACTIVE_JSON" | lower)" = "$(echo "$WALLET" | lower)" ] \
  && has_code "$(jq -r .LapseReactive "$REACTIVE_JSON")" "$LASNA_RPC"; then
  echo "LapseReactive already deployed"
else
  need=$(python3 -I -c "print($(wei "$REACTIVE_FUNDING") + 10**18)")
  have=$(cast balance "$DEPLOYER" --rpc-url "$LASNA_RPC")
  if lt "$have" "$need"; then
    short=$(python3 -I -c "print($need - $have)")
    eth=$(python3 -I -c "print(min(($short + 99) // 100 + 10**15, 5 * 10**18))")
    echo "buying lREACT: sending $(cast from-wei "$eth") Base Sepolia ETH to the Lasna faucet"
    cast send "$LASNA_FAUCET_BASE" "request(address)" "$DEPLOYER" --value "$eth" \
      --private-key "$DEPLOYER_KEY" --rpc-url "$BASE_SEPOLIA_RPC" >/dev/null
    for _ in $(seq 1 60); do
      have=$(cast balance "$DEPLOYER" --rpc-url "$LASNA_RPC")
      lt "$have" "$need" || break
      sleep 3
    done
    lt "$have" "$need" && { echo "lREACT did not arrive in time"; exit 1; }
  fi
  forge script script/DeployReactive.s.sol --rpc-url "$LASNA_RPC" --broadcast --slow -q
fi
REACTIVE=$(jq -r .LapseReactive "$REACTIVE_JSON")
REACTIVE_FROM=$(jq -r .fromBlock "$REACTIVE_JSON")
echo "LapseReactive $REACTIVE (from block $REACTIVE_FROM), deployer lREACT $(cast from-wei "$(cast balance "$DEPLOYER" --rpc-url "$LASNA_RPC")")"

# --- 2 and 3. Each destination chain -------------------------------------------------------------
# Prints the LapseAccount address on success; returns 1 if the deployer can't pay on this chain.
destination() {
  local name=$1 rpc=$2 id=$3 file="deployments/$3.json" account bal
  bal=$(cast balance "$DEPLOYER" --rpc-url "$rpc")

  if [ -f "$file" ] && has_code "$(jq -r .LapseAccount "$file")" "$rpc"; then
    account=$(jq -r .LapseAccount "$file")
  else
    if lt "$bal" "$MIN_DEPLOYER_WEI"; then
      echo "$name: deployer has $(cast from-wei "$bal") ETH, needs about $(cast from-wei "$MIN_DEPLOYER_WEI"). Fund $DEPLOYER and run again." >&2
      return 1
    fi
    forge script script/DeployAccount.s.sol --rpc-url "$rpc" --broadcast --slow -q >&2 || return 1
    account=$(jq -r .LapseAccount "$file") || return 1
  fi

  local wbal half
  wbal=$(cast balance "$WALLET" --rpc-url "$rpc")
  half=$(python3 -I -c "print($(wei "$WALLET_FUNDING") // 2)")
  if lt "$wbal" "$half"; then
    cast send "$WALLET" --value "$(wei "$WALLET_FUNDING")" --private-key "$DEPLOYER_KEY" --rpc-url "$rpc" >/dev/null || return 1
  fi

  local expected code configured
  expected="0xef0100$(echo "${account#0x}" | lower)"
  code=$(cast code "$WALLET" --rpc-url "$rpc" | lower)
  configured=$(cast call "$WALLET" "config()(address,uint96,bool)" --rpc-url "$rpc" 2>/dev/null | head -1 | lower || true)
  if [ "$code" = "$expected" ] && [ "$configured" = "$(echo "$REACTIVE" | lower)" ]; then
    echo "$name: already installed" >&2
  else
    # Self-sponsored EIP-7702: the wallet authorizes LapseAccount and, in the same transaction,
    # calls configure() on itself, so nobody can configure it in between.
    cast send "$WALLET" "configure(address,uint96)" "$REACTIVE" "$FEE_CAP_WEI" \
      --auth "$account" --private-key "$WALLET_KEY" --rpc-url "$rpc" >/dev/null || return 1
    # Public RPCs are load-balanced and can lag a block behind the receipt.
    for _ in $(seq 1 10); do
      code=$(cast code "$WALLET" --rpc-url "$rpc" | lower)
      [ "$code" = "$expected" ] && break
      sleep 2
    done
    [ "$code" = "$expected" ] || { echo "$name: delegation not set" >&2; return 1; }
    echo "$name: installed, config $(cast call "$WALLET" "config()(address,uint96,bool)" --rpc-url "$rpc" | tr '\n' ' ')" >&2
  fi

  if [ -n "${ETHERSCAN_KEY:-}" ]; then
    forge verify-contract "$account" src/LapseAccount.sol:LapseAccount --chain "$id" \
      --etherscan-api-key "$ETHERSCAN_KEY" --watch \
      --constructor-args "$(cast abi-encode "constructor(address)" "$(jq -r .callbackProxy "$file")")" >&2 \
      || echo "$name: source verification failed (deployment is fine)" >&2
  fi
  echo "$account"
}

ok=1
ACCOUNT_BASE=$(destination "Base Sepolia" "$BASE_SEPOLIA_RPC" 84532) || ok=0
ACCOUNT_UNI=$(destination "Unichain Sepolia" "$UNICHAIN_SEPOLIA_RPC" 1301) || ok=0
[ "$ok" = 1 ] || { echo "Not finished: fund the chain named above and run script/deploy.sh again."; exit 1; }

jq -n --arg wallet "$WALLET" --arg reactive "$REACTIVE" --argjson from "$REACTIVE_FROM" \
  --arg base "$ACCOUNT_BASE" --arg uni "$ACCOUNT_UNI" '{
    wallet: $wallet,
    lasna: { chainId: 5318007, LapseReactive: $reactive, fromBlock: $from },
    baseSepolia: { chainId: 84532, LapseAccount: $base, callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585" },
    unichainSepolia: { chainId: 1301, LapseAccount: $uni, callbackProxy: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1" }
  }' > deployments/testnet.json
echo "wrote deployments/testnet.json"
cat deployments/testnet.json
