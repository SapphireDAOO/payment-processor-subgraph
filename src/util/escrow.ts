import {
  Address,
  BigInt,
  ByteArray,
  crypto,
  ethereum,
} from "@graphprotocol/graph-ts";

// Emitted by the escrow's constructor, so the log's address is the escrow.
const ESCROW_DEPOSITED = crypto.keccak256(
  ByteArray.fromUTF8("Deposited(uint216,uint256)"),
);

/** The escrow created for `invoiceId` in this transaction, if any. */
export function escrowFromReceipt(
  receipt: ethereum.TransactionReceipt | null,
  invoiceId: BigInt,
): Address | null {
  if (!receipt) return null;
  const invoiceTopic = ethereum.encode(
    ethereum.Value.fromUnsignedBigInt(invoiceId),
  )!;
  for (let i = 0; i < receipt.logs.length; i++) {
    const log = receipt.logs[i];
    if (
      log.topics.length > 1 &&
      log.topics[0].equals(ESCROW_DEPOSITED) &&
      log.topics[1].equals(invoiceTopic)
    ) {
      return log.address;
    }
  }
  return null;
}
