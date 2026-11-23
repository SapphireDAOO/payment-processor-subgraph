import {
  Address,
  BigInt,
  ByteArray,
  Bytes,
  crypto,
  ethereum,
} from "@graphprotocol/graph-ts";
import { assert, describe, test } from "matchstick-as/assembly/index";
import { escrowFromReceipt } from "../src/util/escrow";

const ESCROW = "0x00000000000000000000000000000000000000e1";
const OTHER_ESCROW = "0x00000000000000000000000000000000000000e2";
const TOKEN = "0x00000000000000000000000000000000000000c1";
const INVOICE = 7;

const DEPOSITED = Bytes.fromByteArray(
  crypto.keccak256(ByteArray.fromUTF8("Deposited(uint216,uint256)")),
);
const TRANSFER = Bytes.fromByteArray(
  crypto.keccak256(ByteArray.fromUTF8("Transfer(address,address,uint256)")),
);

function uintTopic(value: i32): Bytes {
  return ethereum.encode(
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(value)),
  )!;
}

function log(address: string, topic0: Bytes, invoiceId: i32): ethereum.Log {
  const topics = new Array<Bytes>();
  topics.push(topic0);
  topics.push(uintTopic(invoiceId));
  topics.push(uintTopic(1000));
  return new ethereum.Log(
    Address.fromString(address),
    topics,
    Bytes.empty(),
    Bytes.empty(),
    Bytes.empty(),
    Bytes.empty(),
    BigInt.zero(),
    BigInt.zero(),
    BigInt.zero(),
    "",
    null,
  );
}

function receipt(logs: ethereum.Log[]): ethereum.TransactionReceipt {
  return new ethereum.TransactionReceipt(
    Bytes.empty(),
    BigInt.zero(),
    Bytes.empty(),
    BigInt.zero(),
    BigInt.zero(),
    BigInt.zero(),
    Address.zero(),
    logs,
    BigInt.fromI32(1),
    Bytes.empty(),
    Bytes.empty(),
  );
}

describe("simple invoice escrow", () => {
  test("is the address of the Deposited log for this invoice", () => {
    const logs = new Array<ethereum.Log>();
    logs.push(log(TOKEN, TRANSFER, INVOICE));
    logs.push(log(OTHER_ESCROW, DEPOSITED, INVOICE + 1));
    logs.push(log(ESCROW, DEPOSITED, INVOICE));

    const escrow = escrowFromReceipt(receipt(logs), BigInt.fromI32(INVOICE));
    assert.booleanEquals(true, escrow !== null);
    assert.stringEquals(ESCROW, escrow!.toHexString());
  });

  test("is null without a receipt", () => {
    const escrow = escrowFromReceipt(null, BigInt.fromI32(INVOICE));
    assert.booleanEquals(true, escrow === null);
  });

  test("is null when no Deposited log names the invoice", () => {
    const logs = new Array<ethereum.Log>();
    logs.push(log(OTHER_ESCROW, DEPOSITED, INVOICE + 1));
    const escrow = escrowFromReceipt(receipt(logs), BigInt.fromI32(INVOICE));
    assert.booleanEquals(true, escrow === null);
  });
});
