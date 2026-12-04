#!/usr/bin/env bash
# Deploys Lapse on testnets and installs it on the demo wallet.
#
#   1. LapseAccount (the EIP-7702 delegate) on Base Sepolia and Unichain Sepolia
#   2. LapseReactive on Reactive Lasna, funded with lREACT
#   3. A little ETH to the wallet on both chains
#   4. One EIP-7702 transaction per chain from the wallet: delegate to LapseAccount and
#      configure it with the LapseReactive address, in the same transaction
#
# Usage: script/deploy.sh            (from contracts/, with .env filled in)
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
source .env
set +a

: "${DEPLOYER_KEY:?set DEPLOYER_KEY in contracts/.env}"
: "${WALLET_KEY:?set WALLET_KEY in contracts/.env}"

LASNA_FAUCET_BASE=0x2afaFD298b23b62760711756088F75B7409f5967 # 1 ETH -> 100 lREACT
DEPLOYER=$(cast wallet address --private-key "$DEPLOYER_KEY")
WALLET=$(cast wallet address --private-key "$WALLET_KEY")
mkdir -p deployments

echo "deployer $DEPLOYER"
echo "wallet   $WALLET"

wei() { cast to-wei "$1"; }
lt() { python3 -I -c "import sys; sys.exit(0 if int('$1') < int('$2') else 1)"; }

# --- lREACT for the deployer -----------------------------------------------------------------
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
echo "deployer lREACT $(cast from-wei "$(cast balance "$DEPLOYER" --rpc-url "$LASNA_RPC")")"

# --- 1. LapseAccount on both destination chains ----------------------------------------------
for chain in base_sepolia unichain_sepolia; do
  forge script script/DeployAccount.s.sol --rpc-url "$chain" --broadcast --slow -q
done
ACCOUNT_BASE=$(jq -r .LapseAccount deployments/84532.json)
ACCOUNT_UNI=$(jq -r .LapseAccount deployments/1301.json)

# --- 2. LapseReactive on Lasna ---------------------------------------------------------------
forge script script/DeployReactive.s.sol --rpc-url lasna --broadcast --slow -q
REACTIVE=$(jq -r .LapseReactive deployments/5318007.json)
REACTIVE_FROM=$(jq -r .fromBlock deployments/5318007.json)

# --- 3 and 4. Fund and install on each chain -------------------------------------------------
install() {
  local rpc=$1 account=$2
  local bal
  bal=$(cast balance "$WALLET" --rpc-url "$rpc")
  if lt "$bal" "$(python3 -I -c "print($(wei "$WALLET_FUNDING") // 2)")"; then
    cast send "$WALLET" --value "$(wei "$WALLET_FUNDING")" \
      --private-key "$DEPLOYER_KEY" --rpc-url "$rpc" >/dev/null
  fi
  # Self-sponsored EIP-7702: the wallet authorizes LapseAccount and, in the same transaction,
  # calls configure() on itself, so nobody can configure it in between.
  cast send "$WALLET" "configure(address,uint96)" "$REACTIVE" "$FEE_CAP_WEI" \
    --auth "$account" --private-key "$WALLET_KEY" --rpc-url "$rpc" >/dev/null
  local code
  code=$(cast code "$WALLET" --rpc-url "$rpc")
  local expected
  expected="0xef0100$(echo "${account#0x}" | tr '[:upper:]' '[:lower:]')"
  [ "$(echo "$code" | tr '[:upper:]' '[:lower:]')" = "$expected" ] || { echo "delegation not set on $rpc"; exit 1; }
  echo "installed on $rpc: $(cast call "$WALLET" "config()(address,uint96,bool)" --rpc-url "$rpc" | tr '\n' ' ')"
}
install "$BASE_SEPOLIA_RPC" "$ACCOUNT_BASE"
install "$UNICHAIN_SEPOLIA_RPC" "$ACCOUNT_UNI"

jq -n --arg wallet "$WALLET" --arg reactive "$REACTIVE" --argjson from "$REACTIVE_FROM" \
  --arg base "$ACCOUNT_BASE" --arg uni "$ACCOUNT_UNI" '{
    wallet: $wallet,
    lasna: { chainId: 5318007, LapseReactive: $reactive, fromBlock: $from },
    baseSepolia: { chainId: 84532, LapseAccount: $base, callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585" },
    unichainSepolia: { chainId: 1301, LapseAccount: $uni, callbackProxy: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1" }
  }' > deployments/testnet.json
echo "wrote deployments/testnet.json"
cat deployments/testnet.json
