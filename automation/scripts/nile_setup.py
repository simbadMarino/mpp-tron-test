#!/usr/bin/env python3
"""Create and maintain the Nile test accounts that SIT preconditions need (TC-SIT-023, TC-SIT-024, TC-SIT-025).

A funder wallet (NILE_FUNDER_PRIVATE_KEY in automation/.env) pays for everything. The script generates
each account's keys once, stores them in automation/.nile-accounts.json (git-ignored, mode 600), and on
every run brings each account to its desired state: TRX for fees, test USDT, Permit2 allowance and
account permissions. Only what differs is changed, so it is safe to run before every SIT run.

Usage (from automation/):
  .venv/bin/python scripts/nile_setup.py selftest          # offline checks, no network, no tronpy needed
  .venv/bin/python scripts/nile_setup.py plan [--tc ID]    # read-only: what apply would do and cost
  .venv/bin/python scripts/nile_setup.py apply [--tc ID]   # writes on Nile (asks for confirmation)
  .venv/bin/python scripts/nile_setup.py show [--tc ID]    # addresses and on-chain state

Private keys are never printed. Nile only: the script refuses any other endpoint.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
DEFAULT_STATE = ROOT / ".nile-accounts.json"
PERMIT2_NILE = "TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs"  # SYS-014
DEFAULT_USDT = "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf"
USDT_DECIMALS = 6
SUN = 1_000_000
FEE_LIMIT = 100 * SUN
TRX_MARGIN = 5  # TRX kept above the computed need (Bandwidth, rounding)
# Bandwidth draining (account P0, TC-SIT-025 D). A TRX transfer takes about 267 bytes of Bandwidth and a signed
# TRC-20 transfer about 345; free daily Bandwidth is 600 and recovers over 24 hours.
TRX_TX_BYTES = 280  # room one TRX transfer needs, with margin
TRC20_TX_BYTES = 340  # P0 must be left with less free Bandwidth than one TRC-20 transfer needs
CALL_TRX = 20  # TRX budgeted for the Energy of one approve or transfer the account signs during setup

# Contract types used in permission operations (TRON protocol numbering).
TRANSFER_CONTRACT = 1
TRIGGER_SMART_CONTRACT = 31

TRC20_ABI = [
    {"type": "function", "name": "balanceOf", "stateMutability": "view",
     "inputs": [{"name": "owner", "type": "address"}], "outputs": [{"name": "", "type": "uint256"}]},
    {"type": "function", "name": "allowance", "stateMutability": "view",
     "inputs": [{"name": "owner", "type": "address"}, {"name": "spender", "type": "address"}],
     "outputs": [{"name": "", "type": "uint256"}]},
    {"type": "function", "name": "transfer", "stateMutability": "nonpayable",
     "inputs": [{"name": "to", "type": "address"}, {"name": "value", "type": "uint256"}],
     "outputs": [{"name": "", "type": "bool"}]},
    {"type": "function", "name": "approve", "stateMutability": "nonpayable",
     "inputs": [{"name": "spender", "type": "address"}, {"name": "value", "type": "uint256"}],
     "outputs": [{"name": "", "type": "bool"}]},
]


def operations(*contract_types: int) -> str:
    """Permission operations bitmask: bit n%8 of byte n//8 allows contract type n (32 bytes, hex)."""
    mask = bytearray(32)
    for t in contract_types:
        mask[t // 8] |= 1 << (t % 8)
    return mask.hex()


OPS_WITH_TRIGGER = operations(TRANSFER_CONTRACT, TRIGGER_SMART_CONTRACT)
OPS_WITHOUT_TRIGGER = operations(TRANSFER_CONTRACT)


@dataclass
class Permission:
    keys: list[str]  # key labels of the account, weight 1 each
    threshold: int = 1
    ops: str | None = None  # active permissions only


@dataclass
class AccountSpec:
    name: str
    purpose: str
    tcs: list[str]
    keys: list[str]  # first label is the account's original key (its address)
    trx: int  # TRX to keep for the account's own fees, after setup
    usdt: Decimal
    usdt_exact: bool = False  # True: excess USDT is returned to the funder
    allowance: Decimal | None = None  # Permit2 allowance for USDT, set exactly
    owner: Permission | None = None  # None: permissions are left as created
    actives: list[Permission] = field(default_factory=list)  # ids 2, 3, ... in this order
    drain_bandwidth: bool = False  # True: keep 0 TRX and less free Bandwidth than one TRC-20 transfer (trx is ignored)


# Desired state per account. Balances cover one full run of every TC that uses the account, so a
# control variant that spends cannot make a later rejection variant fail for lack of funds.
ACCOUNTS = [
    AccountSpec("M", "2-of-3 multi-signature (owner and active)", ["TC-SIT-023", "TC-SIT-024"],
                ["K1", "K2", "K3"], trx=60, usdt=Decimal("3.0"), allowance=Decimal("1.5"),
                owner=Permission(["K1", "K2", "K3"], 2),
                actives=[Permission(["K1", "K2", "K3"], 2, OPS_WITH_TRIGGER)]),
    AccountSpec("Z", "owner key rotated: original key Ko removed, new key Kn", ["TC-SIT-023", "TC-SIT-024", "TC-SIT-025"],
                ["Ko", "Kn"], trx=60, usdt=Decimal("3.0"), allowance=Decimal("1.5"),
                owner=Permission(["Kn"]), actives=[Permission(["Kn"], 1, OPS_WITH_TRIGGER)]),
    AccountSpec("Y", "active permission 2 without TriggerSmartContract (Ka2), 3 with it (Ka3)", ["TC-SIT-023"],
                ["Ky", "Ka2", "Ka3"], trx=60, usdt=Decimal("3.0"),
                owner=Permission(["Ky"]),
                actives=[Permission(["Ka2"], 1, OPS_WITHOUT_TRIGGER), Permission(["Ka3"], 1, OPS_WITH_TRIGGER)]),
    AccountSpec("W", "owner given to Kx; original key Kw in active permission 2 with TriggerSmartContract", ["TC-SIT-024"],
                ["Kw", "Kx"], trx=40, usdt=Decimal("1.5"), allowance=Decimal("1.5"),
                owner=Permission(["Kx"]), actives=[Permission(["Kw"], 1, OPS_WITH_TRIGGER)]),
    AccountSpec("V", "owner given to Kx; original key Kv in active permission 2 without TriggerSmartContract", ["TC-SIT-024"],
                ["Kv", "Kx"], trx=40, usdt=Decimal("1.5"), allowance=Decimal("1.5"),
                owner=Permission(["Kx"]), actives=[Permission(["Kv"], 1, OPS_WITHOUT_TRIGGER)]),
    AccountSpec("F1", "unmodified; balance 1.0 below the 1.5 total; allowance 1.5", ["TC-SIT-024"],
                ["K"], trx=30, usdt=Decimal("1.0"), usdt_exact=True, allowance=Decimal("1.5")),
    AccountSpec("F2", "unmodified; balance 1.5; allowance 1.0 below the total", ["TC-SIT-024"],
                ["K"], trx=30, usdt=Decimal("1.5"), allowance=Decimal("1.0")),
    AccountSpec("P0", "no resources: 1.5 USDT, 0 TRX, free Bandwidth below one TRC-20 transfer (run apply just before the run)",
                ["TC-SIT-025"], ["K"], trx=0, usdt=Decimal("1.5"), drain_bandwidth=True),
]


class SetupError(Exception):
    pass


def load_env() -> dict[str, str]:
    values: dict[str, str] = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return {**values, **os.environ}


def to_units(amount: Decimal) -> int:
    return int(amount * 10**USDT_DECIMALS)


def from_units(units: int) -> Decimal:
    return Decimal(units) / 10**USDT_DECIMALS


# ---------------------------------------------------------------------------------------------------
# State file: generated keys. Written before any funds are sent, so a key is never lost.

def load_state(path: Path) -> dict:
    if not path.exists():
        return {"network": "nile", "accounts": {}}
    state = json.loads(path.read_text())
    if state.get("network") != "nile":
        raise SetupError(f"{path} is not a Nile accounts file.")
    return state


def save_state(path: Path, state: dict) -> None:
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".nile-accounts.", suffix=".tmp")
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(state, f, indent=2)
            f.write("\n")
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


# ---------------------------------------------------------------------------------------------------
# Chain access (tronpy, imported lazily so selftest runs without it).

class Nile:
    def __init__(self, env: dict[str, str]):
        try:
            from tronpy import Tron
            from tronpy.providers import HTTPProvider
        except ImportError as e:
            raise SetupError("tronpy is not installed. Run: python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt") from e
        host = env.get("NILE_FULL_HOST") or "https://nile.trongrid.io"
        if "nile" not in host:
            raise SetupError(f"NILE_FULL_HOST must be a Nile endpoint (got {host}).")
        api_key = env.get("TRON_PRO_API_KEY") or None
        self.client = Tron(provider=HTTPProvider(host, api_key=api_key) if api_key else HTTPProvider(host), network="nile")
        self.usdt_address = env.get("NILE_USDT") or DEFAULT_USDT
        self.usdt = self.client.get_contract(self.usdt_address)
        self.usdt.abi = TRC20_ABI
        try:  # Permit2 is deployed at this address on Nile only: a cheap guard against a wrong network
            self.client.get_contract(PERMIT2_NILE)
        except Exception as e:
            raise SetupError(f"No contract at the Nile Permit2 address {PERMIT2_NILE}: is {host} Nile?") from e
        params = {p["key"]: p.get("value", 0) for p in self.client.get_chain_parameters()}
        self.permission_fee = int(params.get("getUpdateAccountPermissionFee", 100 * SUN)) // SUN
        self.multisig_fee = int(params.get("getMultiSignFee", 1 * SUN)) // SUN

    def account(self, address: str) -> dict | None:
        from tronpy.exceptions import AddressNotFound
        try:
            return self.client.get_account(address)
        except AddressNotFound:
            return None

    def trx(self, address: str) -> Decimal:
        acct = self.account(address)
        return Decimal(acct.get("balance", 0)) / SUN if acct else Decimal(0)

    def usdt_balance(self, address: str) -> int:
        return self.usdt.functions.balanceOf(address)

    def allowance(self, address: str) -> int:
        return self.usdt.functions.allowance(address, PERMIT2_NILE)

    def private_key(self, hex_key: str):
        from tronpy.keys import PrivateKey
        return PrivateKey(bytes.fromhex(hex_key))


def new_key() -> dict:
    from tronpy.keys import PrivateKey
    key = PrivateKey.random()
    return {"address": key.public_key.to_base58check_address(), "private_key": key.hex()}


def base58(address: str) -> str:
    from tronpy import keys
    return keys.to_base58check_address(address)


# ---------------------------------------------------------------------------------------------------
# Desired vs on-chain permissions.

def desired_permissions(spec: AccountSpec, entry: dict) -> dict | None:
    if spec.owner is None:
        return None
    addr = lambda label: entry["keys"][label]["address"]

    def perm(p: Permission, kind: int, name: str) -> dict:
        out = {"type": kind, "permission_name": name, "threshold": p.threshold,
               "keys": [{"address": addr(k), "weight": 1} for k in p.keys]}
        if p.ops is not None:
            out["operations"] = p.ops
        return out

    return {"owner": perm(spec.owner, 0, "owner"),
            "actives": [perm(p, 2, f"active{i}") for i, p in enumerate(spec.actives)]}


def permission_summary(p: dict) -> tuple:
    keys = tuple(sorted((base58(k["address"]), int(k.get("weight", 1))) for k in p.get("keys", [])))
    return (int(p.get("threshold", 1)), keys, (p.get("operations") or "").lower() or None)


def permissions_match(account: dict | None, desired: dict) -> bool:
    if not account:
        return False
    owner = account.get("owner_permission")
    actives = account.get("active_permission") or []
    if not owner or len(actives) != len(desired["actives"]):
        return False
    if permission_summary(owner)[:2] != permission_summary(desired["owner"])[:2]:
        return False
    for i, (have, want) in enumerate(zip(actives, desired["actives"])):
        if int(have.get("id", i + 2)) != i + 2 or permission_summary(have) != permission_summary(want):
            return False
    return True


# ---------------------------------------------------------------------------------------------------
# Plan and apply.

@dataclass
class Step:
    kind: str  # generate | trx | usdt | return | approve | permissions | drain
    description: str
    trx_from_funder: Decimal = Decimal(0)
    usdt_from_funder: Decimal = Decimal(0)


def selected(tcs: list[str] | None) -> list[AccountSpec]:
    if not tcs:
        return ACCOUNTS
    wanted = {t.upper() for t in tcs}
    unknown = wanted - {t for s in ACCOUNTS for t in s.tcs}
    if unknown:
        raise SetupError(f"No accounts defined for {', '.join(sorted(unknown))}.")
    return [s for s in ACCOUNTS if wanted & set(s.tcs)]


def owner_is_multisig(account: dict | None) -> bool:
    """True when the account's current owner permission needs more than one signature."""
    return bool(account) and int((account.get("owner_permission") or {}).get("threshold", 1)) > 1


def plan_account(nile: Nile, spec: AccountSpec, entry: dict | None) -> list[Step]:
    steps: list[Step] = []
    if entry is None:
        steps.append(Step("generate", f"generate keys {', '.join(spec.keys)}"))
    address = entry["address"] if entry else None
    account = nile.account(address) if address else None
    desired = desired_permissions(spec, entry) if entry else None
    update = spec.owner is not None and (desired is None or not permissions_match(account, desired))
    usdt_have = from_units(nile.usdt_balance(address)) if account else Decimal(0)
    allowance_have = from_units(nile.allowance(address)) if account else Decimal(0)
    approve = spec.allowance is not None and allowance_have != spec.allowance
    give_back = spec.usdt_exact and usdt_have > spec.usdt

    if spec.drain_bandwidth:
        return steps + plan_drain(nile, spec, address, account, usdt_have)

    # TRX the account itself spends during setup: Energy for its calls, the permission fee, and the
    # multi-signature fee on each transaction it signs while multi-signature.
    own_calls = int(approve) + int(give_back)
    own_txs = own_calls + int(update)
    multisig = owner_is_multisig(account)
    need = Decimal(spec.trx + TRX_MARGIN + CALL_TRX * own_calls + (nile.permission_fee if update else 0)
                   + (nile.multisig_fee * own_txs if multisig else 0))
    have = nile.trx(address) if account else Decimal(0)
    if have < need:
        steps.append(Step("trx", f"send {need - have} TRX (have {have}, need {need})", trx_from_funder=need - have))
    if usdt_have < spec.usdt:
        steps.append(Step("usdt", f"send {spec.usdt - usdt_have} USDT (have {usdt_have}, need {spec.usdt})",
                          usdt_from_funder=spec.usdt - usdt_have))
    if give_back:
        steps.append(Step("return", f"return {usdt_have - spec.usdt} USDT to the funder (have {usdt_have}, need exactly {spec.usdt})"))
    # Approve before the permission update, so the original key signs while it still can.
    if approve:
        steps.append(Step("approve", f"approve Permit2 for {spec.allowance} USDT (have {allowance_have})"))
    if update:
        steps.append(Step("permissions", "update account permissions"))
    return steps


def free_bandwidth(nile: Nile, address: str) -> int:
    res = nile.client.get_account_resource(address)
    return max(0, int(res.get("freeNetLimit", 0)) - int(res.get("freeNetUsed", 0)))


def plan_drain(nile: Nile, spec: AccountSpec, address: str | None, account: dict | None, usdt_have: Decimal) -> list[Step]:
    """P0: activated with 1 TRX if new, USDT from the funder, then its own TRX transfers use up its free Bandwidth."""
    steps: list[Step] = []
    balance = nile.trx(address) if account else Decimal(0)
    free = free_bandwidth(nile, address) if account else 600
    if not account or (balance == 0 and free >= TRC20_TX_BYTES):
        steps.append(Step("trx", "send 1 TRX (activation, and the TRX the draining transfers move back)", trx_from_funder=Decimal(1)))
        balance += 1
    if usdt_have < spec.usdt:
        steps.append(Step("usdt", f"send {spec.usdt - usdt_have} USDT (have {usdt_have}, need {spec.usdt})",
                          usdt_from_funder=spec.usdt - usdt_have))
    if balance > 0 or free >= TRC20_TX_BYTES:
        steps.append(Step("drain", f"use up free Bandwidth ({free} left) and return its {balance} TRX to the funder"))
    return steps


def drain(nile: Nile, address: str, private_key: str, funder: str) -> str:
    """Send TRX back to the funder until the free Bandwidth is below one TRC-20 transfer and the balance is 0.
    Every transfer is paid from free Bandwidth; the last one moves the whole balance."""
    key = nile.private_key(private_key)
    last = ""
    for _ in range(5):
        free = free_bandwidth(nile, address)
        sun = int(nile.trx(address) * SUN)
        if sun == 0 and free < TRC20_TX_BYTES:
            return last
        if free < TRX_TX_BYTES:
            raise SetupError(f"P0 {address} holds {sun} sun but only {free} free Bandwidth: wait for it to recover and run apply again.")
        if sun == 0:
            raise SetupError(f"P0 {address} has no TRX to send but {free} free Bandwidth left; run apply again.")
        amount = 1 if free >= 2 * TRX_TX_BYTES else sun
        last = send(nile.client.trx.transfer(address, funder, amount).build().sign(key), False)
    raise SetupError(f"P0 {address}: Bandwidth not drained after 5 transfers.")


def sign_as_owner(nile: Nile, txn, address: str, keyring: dict[str, str]):
    """Sign with the account's current owner-permission keys until their weight reaches the threshold."""
    account = nile.account(address) or {}
    owner = account.get("owner_permission") or {"threshold": 1, "keys": [{"address": address, "weight": 1}]}
    weight = 0
    for k in owner["keys"]:
        hex_key = keyring.get(base58(k["address"]))
        if hex_key:
            txn = txn.sign(nile.private_key(hex_key))
            weight += int(k.get("weight", 1))
            if weight >= int(owner["threshold"]):
                return txn
    raise SetupError(f"The stored keys do not meet the owner permission threshold of {address}.")


def send(txn, contract_call: bool) -> str:
    result = txn.broadcast()
    info = result.wait()
    if contract_call and info.get("receipt", {}).get("result") != "SUCCESS":
        raise SetupError(f"Transaction {result.txid} failed: {info.get('receipt', {}).get('result')}")
    return result.txid


def apply_account(nile: Nile, spec: AccountSpec, entry: dict, funder: str, funder_key) -> None:
    address = entry["address"]
    keyring = {k["address"]: k["private_key"] for k in entry["keys"].values()}
    for step in plan_account(nile, spec, entry):
        if step.kind == "trx":
            sun = int((step.trx_from_funder * SUN).to_integral_value())
            txid = send(nile.client.trx.transfer(funder, address, sun).build().sign(funder_key), False)
        elif step.kind == "usdt":
            txn = nile.usdt.functions.transfer(address, to_units(step.usdt_from_funder)).with_owner(funder).fee_limit(FEE_LIMIT).build()
            txid = send(txn.sign(funder_key), True)
        elif step.kind == "return":
            excess = nile.usdt_balance(address) - to_units(spec.usdt)
            txn = nile.usdt.functions.transfer(funder, excess).with_owner(address).fee_limit(FEE_LIMIT).build()
            txid = send(sign_as_owner(nile, txn, address, keyring), True)
        elif step.kind == "approve":
            txn = nile.usdt.functions.approve(PERMIT2_NILE, to_units(spec.allowance)).with_owner(address).fee_limit(FEE_LIMIT).build()
            txid = send(sign_as_owner(nile, txn, address, keyring), True)
        elif step.kind == "drain":
            txid = drain(nile, address, entry["keys"][spec.keys[0]]["private_key"], funder)
            print(f"  {spec.name}: now {nile.trx(address)} TRX, {free_bandwidth(nile, address)} free Bandwidth")
        elif step.kind == "permissions":
            perm = desired_permissions(spec, entry)
            txn = nile.client.trx.account_permission_update(address, perm).build()
            txid = send(sign_as_owner(nile, txn, address, keyring), False)
            if not permissions_match(nile.account(address), perm):
                raise SetupError(f"{spec.name}: permissions on chain do not match after the update ({txid}).")
        else:
            continue
        print(f"  {spec.name}: {step.description} -> {txid}")


# ---------------------------------------------------------------------------------------------------
# Commands.

def funder_from_env(env: dict[str, str], nile: Nile):
    hex_key = (env.get("NILE_FUNDER_PRIVATE_KEY") or "").removeprefix("0x")
    if not hex_key:
        raise SetupError("NILE_FUNDER_PRIVATE_KEY is not set in automation/.env.")
    key = nile.private_key(hex_key)
    return key.public_key.to_base58check_address(), key


def cmd_plan(args, env, state) -> int:
    nile = Nile(env)
    funder = None
    if env.get("NILE_FUNDER_PRIVATE_KEY"):
        funder, _ = funder_from_env(env, nile)
    total_trx, total_usdt = Decimal(0), Decimal(0)
    for spec in selected(args.tc):
        entry = state["accounts"].get(spec.name)
        steps = plan_account(nile, spec, entry)
        label = entry["address"] if entry else "(new)"
        print(f"{spec.name} {label}: {spec.purpose} [{', '.join(spec.tcs)}]")
        for s in steps or [Step("none", "up to date")]:
            print(f"  - {s.description}")
            total_trx += s.trx_from_funder
            total_usdt += s.usdt_from_funder
    print(f"\nFunder pays about {total_trx} TRX in top-ups and {total_usdt} USDT, plus its own fees "
          f"(about 1 TRX per new account and up to {FEE_LIMIT // SUN} TRX fee limit per USDT transfer).")
    print(f"Chain fees read from Nile: account permission update {nile.permission_fee} TRX, multi-signature {nile.multisig_fee} TRX.")
    if funder:
        print(f"Funder {funder}: {nile.trx(funder)} TRX, {from_units(nile.usdt_balance(funder))} USDT.")
    else:
        print("NILE_FUNDER_PRIVATE_KEY is not set: funder balance not checked.")
    return 0


def cmd_apply(args, env, state, state_path: Path) -> int:
    nile = Nile(env)
    funder, funder_key = funder_from_env(env, nile)
    specs = selected(args.tc)
    for spec in specs:
        if spec.name not in state["accounts"]:
            keys = {label: new_key() for label in spec.keys}
            state["accounts"][spec.name] = {"address": keys[spec.keys[0]]["address"], "purpose": spec.purpose,
                                            "tcs": spec.tcs, "keys": keys}
    save_state(state_path, state)
    if not args.yes:
        cmd_plan(args, env, state)
        if input(f"\nApply these changes on Nile, paid by {funder}? Type yes: ").strip().lower() != "yes":
            print("Nothing sent.")
            return 1
    plans = [plan_account(nile, spec, state["accounts"][spec.name]) for spec in specs]
    usdt_transfers = sum(1 for p in plans for st in p if st.kind == "usdt")
    # Top-ups, plus about 2 TRX per new account (creation fee) and Energy for each USDT transfer.
    need_trx = sum((st.trx_from_funder for p in plans for st in p), Decimal(0)) + 2 * len(specs) + CALL_TRX * usdt_transfers
    need_usdt = sum((st.usdt_from_funder for p in plans for st in p), Decimal(0))
    have_trx, have_usdt = nile.trx(funder), from_units(nile.usdt_balance(funder))
    if have_trx < need_trx or have_usdt < need_usdt:
        raise SetupError(f"Funder {funder} has {have_trx} TRX and {have_usdt} USDT; this run needs about "
                         f"{need_trx} TRX and {need_usdt} USDT. Nothing was sent.")
    for spec in specs:
        apply_account(nile, spec, state["accounts"][spec.name], funder, funder_key)
    print("Done. Accounts file:", state_path)
    return 0


def cmd_show(args, env, state) -> int:
    nile = Nile(env)
    for spec in selected(args.tc):
        entry = state["accounts"].get(spec.name)
        if not entry:
            print(f"{spec.name}: not created yet")
            continue
        address = entry["address"]
        account = nile.account(address)
        desired = desired_permissions(spec, entry)
        perms = "n/a" if desired is None else ("as desired" if permissions_match(account, desired) else "DIFFERENT")
        print(f"{spec.name} {address}: {nile.trx(address)} TRX, {from_units(nile.usdt_balance(address))} USDT, "
              f"allowance {from_units(nile.allowance(address))}, permissions {perms}")
        for label, key in entry["keys"].items():
            print(f"    {label}: {key['address']}")
    return 0


def cmd_selftest() -> int:
    """Offline checks of the account definitions: no network, no tronpy."""
    errors = []
    # The SDK reads byte 3 of operations and tests bit 0x80 for TriggerSmartContract (src/tronweb/Transport.ts:56).
    if not int(OPS_WITH_TRIGGER[6:8], 16) & 128:
        errors.append("OPS_WITH_TRIGGER does not allow TriggerSmartContract as the SDK reads it")
    if int(OPS_WITHOUT_TRIGGER[6:8], 16) & 128:
        errors.append("OPS_WITHOUT_TRIGGER allows TriggerSmartContract")
    if not int(OPS_WITH_TRIGGER[0:2], 16) & 2:
        errors.append("operations do not allow TransferContract")
    names = [s.name for s in ACCOUNTS]
    if len(set(names)) != len(names):
        errors.append("duplicate account names")
    for s in ACCOUNTS:
        perms = ([s.owner] if s.owner else []) + s.actives
        for p in perms:
            if any(k not in s.keys for k in p.keys):
                errors.append(f"{s.name}: permission uses an unknown key label")
            if not 1 <= p.threshold <= len(p.keys):
                errors.append(f"{s.name}: threshold out of range")
            if len(p.keys) > 5:
                errors.append(f"{s.name}: more than 5 keys in a permission")
        if s.actives and s.owner is None:
            errors.append(f"{s.name}: actives without owner")
        if len(s.actives) > 8:
            errors.append(f"{s.name}: more than 8 active permissions")
        if s.owner and s.keys[0] in s.owner.keys and s.owner.threshold == 1 and len(s.owner.keys) == 1 and not s.actives:
            errors.append(f"{s.name}: permission update changes nothing")
    # The original key must be gone from every permission where a TC relies on it being removed.
    z = next(s for s in ACCOUNTS if s.name == "Z")
    if any("Ko" in p.keys for p in [z.owner, *z.actives]):
        errors.append("Z: original key Ko is still in a permission")
    m = next(s for s in ACCOUNTS if s.name == "M")
    if any(p.threshold < 2 for p in [m.owner, *m.actives]):
        errors.append("M: a permission lets one key sign alone")
    f1 = next(s for s in ACCOUNTS if s.name == "F1")
    f2 = next(s for s in ACCOUNTS if s.name == "F2")
    if not (f1.usdt < Decimal("1.5") <= f1.allowance and f2.allowance < Decimal("1.5") <= f2.usdt):
        errors.append("F1/F2 do not isolate balance and allowance")
    p0 = next(s for s in ACCOUNTS if s.name == "P0")
    if not (p0.drain_bandwidth and p0.usdt >= Decimal("1.5") and p0.allowance is None and p0.owner is None):
        errors.append("P0 must hold 1.5 USDT, no allowance, unmodified permissions, and be drained")
    if not (TRX_TX_BYTES < TRC20_TX_BYTES and 2 * TRX_TX_BYTES - 267 < TRC20_TX_BYTES):
        errors.append("draining thresholds can leave enough Bandwidth for a TRC-20 transfer")
    for e in errors:
        print("FAIL", e)
    print("selftest:", "ok" if not errors else f"{len(errors)} problem(s)")
    return 1 if errors else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["selftest", "plan", "apply", "show"])
    parser.add_argument("--tc", action="append", help="only the accounts of this test case (repeatable)")
    parser.add_argument("--yes", action="store_true", help="apply without the confirmation prompt")
    parser.add_argument("--state", type=Path, default=None, help=f"accounts file (default {DEFAULT_STATE.name})")
    args = parser.parse_args()
    if args.command == "selftest":
        return cmd_selftest()
    env = load_env()
    state_path = args.state or Path(env.get("NILE_ACCOUNTS_FILE") or DEFAULT_STATE)
    if not state_path.is_absolute():
        state_path = ROOT / state_path
    try:
        state = load_state(state_path)
        if args.command == "plan":
            return cmd_plan(args, env, state)
        if args.command == "apply":
            return cmd_apply(args, env, state, state_path)
        return cmd_show(args, env, state)
    except SetupError as e:
        print("error:", e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
