import { Address, Bytes, crypto, ethereum } from "@graphprotocol/graph-ts";
import {
  MultiSig,
  ApprovalAdded,
  SignerAdded,
  SignerRemoved,
  ThresholdUpdated,
  TransactionApproved,
  TransactionCanceled,
  TransactionExecuted,
  TransactionProposed,
} from "../generated/MultiSig/MultiSig";
import {
  MultiSigApproval,
  MultiSigSigner,
  MultiSigTransaction,
  MultiSigWallet,
} from "../generated/schema";
import {
  STATUS_APPROVED,
  STATUS_CANCELED,
  STATUS_EXECUTED,
  STATUS_PROPOSED,
  ZERO,
} from "./util/constants";

function getWalletId(address: Address): string {
  return address.toHexString();
}

function getSignerId(walletAddress: Address, signer: Address): string {
  return getWalletId(walletAddress) + "-" + signer.toHexString();
}

// executeTransaction(bytes32,address[])
const EXECUTE_SELECTOR = Bytes.fromUint8Array(
  crypto
    .keccak256(Bytes.fromUTF8("executeTransaction(bytes32,address[])"))
    .subarray(0, 4),
);

// Offset word that lets ethereum.decode read calldata holding a dynamic type as a tuple.
const TUPLE_OFFSET = Bytes.fromHexString(
  "0x0000000000000000000000000000000000000000000000000000000000000020",
);

// The `_approvers` a direct executeTransaction call on the wallet submitted
// for `txHash`, or null when the wallet was reached through another contract.
function decodeExecutionSigners(
  event: ethereum.Event,
  txHash: Bytes,
): Array<Bytes> | null {
  let to = event.transaction.to;
  if (to === null || !to.equals(event.address)) return null;

  let input = event.transaction.input;
  if (input.length < 4) return null;
  if (!Bytes.fromUint8Array(input.subarray(0, 4)).equals(EXECUTE_SELECTOR)) {
    return null;
  }

  let args = TUPLE_OFFSET.concat(Bytes.fromUint8Array(input.subarray(4)));
  let decoded = ethereum.decode("(bytes32,address[])", args);
  if (decoded === null) return null;

  let tuple = decoded.toTuple();
  if (!tuple[0].toBytes().equals(txHash)) return null;

  let addresses = tuple[1].toAddressArray();
  let signers = new Array<Bytes>();
  for (let i = 0; i < addresses.length; i++) {
    signers.push(addresses[i]);
  }
  return signers;
}

function getApprovalId(txHash: Bytes, approver: Address): string {
  return txHash.toHexString() + "-" + approver.toHexString();
}

function syncWalletState(wallet: MultiSigWallet, contract: MultiSig): void {
  let thresholdResult = contract.try_getThreshold();
  if (!thresholdResult.reverted) {
    wallet.threshold = thresholdResult.value;
  }

  let signerCountResult = contract.try_getSignerCount();
  if (!signerCountResult.reverted) {
    wallet.signerCount = signerCountResult.value;
  }

  let nonceResult = contract.try_getNonce();
  if (!nonceResult.reverted) {
    wallet.transactionCount = nonceResult.value;
  }
}

function getOrCreateWallet(address: Address): MultiSigWallet {
  let walletId = getWalletId(address);
  let wallet = MultiSigWallet.load(walletId);
  if (wallet == null) {
    wallet = new MultiSigWallet(walletId);
    wallet.threshold = ZERO;
    wallet.signerCount = ZERO;
    wallet.transactionCount = ZERO;
  }

  syncWalletState(wallet, MultiSig.bind(address));
  return wallet;
}

export function handleSignerAdded(event: SignerAdded): void {
  let wallet = getOrCreateWallet(event.address);

  let signerId = getSignerId(event.address, event.params.signer);
  let signer = MultiSigSigner.load(signerId);
  if (signer == null) {
    signer = new MultiSigSigner(signerId);
    signer.wallet = wallet.id;
    signer.address = event.params.signer;
  }
  signer.addedAt = event.block.timestamp;
  signer.active = true;
  signer.removedAt = null;
  signer.save();

  wallet.save();
}

export function handleSignerRemoved(event: SignerRemoved): void {
  let wallet = getOrCreateWallet(event.address);

  let signerId = getSignerId(event.address, event.params.signer);
  let signer = MultiSigSigner.load(signerId);
  if (signer != null) {
    signer.active = false;
    signer.removedAt = event.block.timestamp;
    signer.save();
  }

  wallet.save();
}

export function handleThresholdUpdated(event: ThresholdUpdated): void {
  let wallet = getOrCreateWallet(event.address);
  wallet.threshold = event.params.newThreshold;
  wallet.save();
}

export function handleTransactionProposed(event: TransactionProposed): void {
  let wallet = getOrCreateWallet(event.address);

  let tx = MultiSigTransaction.load(event.params.txHash);
  if (tx == null) {
    tx = new MultiSigTransaction(event.params.txHash);
    tx.proposedAt = event.block.timestamp;
  }
  tx.wallet = wallet.id;
  tx.target = event.params.target;
  tx.data = event.params.data;
  tx.nonce = event.params.nonce;
  tx.proposer = event.params.proposer;
  tx.status = STATUS_PROPOSED;
  tx.approvalCount = ZERO;
  tx.approvers = new Array<Bytes>();

  let contract = MultiSig.bind(event.address);
  let onChainTransaction = contract.try_getTransaction(event.params.txHash);
  if (!onChainTransaction.reverted) {
    tx.target = onChainTransaction.value.target;
    tx.data = onChainTransaction.value.data;
    tx.nonce = onChainTransaction.value.nonce;
    tx.approvalCount = onChainTransaction.value.approvalCount;
  }

  tx.save();
  wallet.save();
}

export function handleApprovalAdded(event: ApprovalAdded): void {
  let tx = MultiSigTransaction.load(event.params.txHash);
  if (tx == null) return;

  tx.approvalCount = event.params.approvalCount;
  let approvers = tx.approvers;
  let alreadyListed = false;
  for (let i = 0; i < approvers.length; i++) {
    if (approvers[i].equals(event.params.approver)) {
      alreadyListed = true;
      break;
    }
  }
  if (!alreadyListed) {
    approvers.push(event.params.approver);
    tx.approvers = approvers;
  }
  tx.save();

  let approvalId = getApprovalId(event.params.txHash, event.params.approver);
  let approval = MultiSigApproval.load(approvalId);
  if (approval == null) {
    approval = new MultiSigApproval(approvalId);
    approval.transaction = tx.id;
    approval.approver = event.params.approver;
    approval.approvedAt = event.block.timestamp;
  }

  let signer = MultiSigSigner.load(
    getSignerId(event.address, event.params.approver),
  );
  approval.signer = signer != null ? signer.id : null;
  approval.approvalCount = event.params.approvalCount;
  approval.save();
}

export function handleTransactionApproved(event: TransactionApproved): void {
  let tx = MultiSigTransaction.load(event.params.txHash);
  if (tx == null) return;
  tx.status = STATUS_APPROVED;
  tx.save();
}

export function handleTransactionExecuted(event: TransactionExecuted): void {
  let tx = MultiSigTransaction.load(event.params.txHash);
  if (tx == null) return;

  let contract = MultiSig.bind(event.address);
  let onChainTransaction = contract.try_getTransaction(event.params.txHash);
  if (!onChainTransaction.reverted) {
    tx.approvalCount = onChainTransaction.value.approvalCount;
  }

  let signers = decodeExecutionSigners(event, event.params.txHash);
  if (signers !== null) {
    tx.signers = signers;
  }

  tx.status = STATUS_EXECUTED;
  tx.executor = event.params.executor;
  tx.executedAt = event.block.timestamp;
  tx.save();
}

export function handleTransactionCanceled(event: TransactionCanceled): void {
  let tx = MultiSigTransaction.load(event.params.txHash);
  if (tx == null) return;

  tx.status = STATUS_CANCELED;
  tx.save();
}
