import { IDL } from "@dfinity/candid";
import { toIcrc2ApproveRawRequest } from "@dfinity/ledger-icp/src/canisters/ledger/ledger.request.converts";
import { MAINNET_LEDGER_CANISTER_ID } from "@dfinity/ledger-icp/src/constants/canister_ids";
import { Icrc2ApproveRequest } from "@dfinity/ledger-icp/src/types/ledger_converters";
import { E8S_PER_TOKEN } from "@dfinity/nns/src/constants/constants";
import { Principal } from "@dfinity/principal";
import supportedTokens from "./20250205-supported-tokens.json";
import {
  arrayOfNumberToUint8Array,
  fromNullable,
  numberToUint8Array,
  uint8ArrayToBigInt,
  nonNullish,
} from "@dfinity/utils";
import { ICRC2ApproveTransferFn } from "./ledger.idl";
import {
  createBlob,
  defaultCaller,
  splitAccount,
  splitPrincipal,
  splitTransactionType,
  writeToJson,
  formatTokenUlps
} from "./utils";

/**
 * Issue: https://github.com/Zondax/ledger-icp/issues/252
 */

/**
 * Specific business logic.
 *
 * - When is ICP and when not.
 * - Convert memo to bigint.
 * - Default fee for ICP.
 * - Textual representation of accounts.
 * - How to create the "source" account.
 * - When to show "ICP" and when "Tokens".
 */

interface Params extends Icrc2ApproveRequest {
  canisterId: Principal;
  owner: Principal;
  index: number;
}

// Fee is optional, if not provided, it will be set to 10000 which is the ICP fee
const ICP_DEFAULT_FEE_E8S = 10_000;

const createTestVector = (params: Params) => {
  const rawRequestBody = toIcrc2ApproveRawRequest(params);
  const isICP =
    params.canisterId.toText() === MAINNET_LEDGER_CANISTER_ID.toText();

  const txTypeText = isICP
    ? "Allow another account to withdraw ICP"
    : "Allow another account to withdraw tokens";

  const outputTxType = splitTransactionType(txTypeText, "Transaction type");


  const canisterIdOutputs = splitPrincipal(params.canisterId).map(
    (data, i, elements) =>
      elements.length === 1
        ? `Canister Id : ${data}`
        : `Canister Id [${i + 1}/${elements.length}] : ${data}`,
  );

  const fromOutputs = splitAccount(
    {
      owner: params.owner,
      subaccount: params.fromSubAccount,
    },
    "From account",
  );
  const toOutputs = splitAccount(
    {
      owner: params.spender.owner,
      subaccount: fromNullable(params.spender.subaccount),
    },
    "Allowed Spender",
  );

  const token = supportedTokens.find(
    (token: any) => token.ledgerCanisterId === params.canisterId.toText(),
  );

  const amountToken = nonNullish(token)
      ? formatTokenUlps({
          value: BigInt(params.amount),
          tokenDecimals: Number(token.decimals),
          defaultDisplayedDecimals: 4,
          maxDisplayedDecimals: 8,
          detailed: true,
        })
      : BigInt(params.amount);
  const paymentOutput = nonNullish(token)
      ? `Amount (${token.tokenSymbol}) : ${amountToken}`
      : `Amount (Tokens) : ${amountToken}`;

  let expectedAllowanceOutput: string[] = [];
  if (params.expected_allowance !== undefined) {
    const expectedAllowanceToken = nonNullish(token)
      ? formatTokenUlps({
          value: BigInt(params.expected_allowance),
          tokenDecimals: Number(token.decimals),
          defaultDisplayedDecimals: 4,
          maxDisplayedDecimals: 8,
          detailed: true,
        })
      : BigInt(params.expected_allowance);
    expectedAllowanceOutput =
    expectedAllowanceToken !== undefined
      ? isICP
        ? [`Allowance (${token.tokenSymbol}) : ${expectedAllowanceToken}`]
        : [`Allowance (Tokens) : ${expectedAllowanceToken}`]
      : [];
  }

  // Do not show fee if it's not present in the request body.
  // Except if it's ICP, in which case we always show the fee.
  let feeOutput: string | undefined;
  if (isICP || params.fee !== undefined) {
    const feeToken = nonNullish(token)
      ? formatTokenUlps({
          value: BigInt(params.fee ?? ICP_DEFAULT_FEE_E8S),
          tokenDecimals: Number(token.decimals),
          defaultDisplayedDecimals: 4,
          maxDisplayedDecimals: 8,
          detailed: true,
        })
      : BigInt(params.fee ?? 0);
    feeOutput = nonNullish(token)
      ? `Max fee (${token.tokenSymbol}) : ${feeToken}`
      : `Max fee (Tokens) : ${feeToken}`; 
  }

  const memoOutput =
    params.icrc1Memo !== undefined
      ? `Memo : ${uint8ArrayToBigInt(params.icrc1Memo).toString()}`
      : "Memo : 0";

  const output = [
    ...outputTxType,
    ...(isICP ? [] : canisterIdOutputs),
    ...fromOutputs,
    ...toOutputs,
    paymentOutput,
    ...expectedAllowanceOutput,
    ...(feeOutput !== undefined ? [feeOutput] : []),
    memoOutput,
  ];

  // Assign line numbers correctly for multi-line fields
  let lineNumber = -1;
  const numberedOutput: string[] = [];

  for (const element of output) {
    // Check if element already has numbering (e.g., "[1/2]" or "[2/2]")
    const match = element.match(/\[(\d+)\/\d+\]/);
    if (match) {
      // This is part of a multi-line field
      const partNumber = parseInt(match[1]);
      if (partNumber === 1) {
        // First part of a multi-line field, increment line number
        lineNumber++;
      }
      // Use current line number for all parts of the same field
      numberedOutput.push(`${lineNumber} | ${element}`);
    } else {
      // Single-line field
      lineNumber++;
      numberedOutput.push(`${lineNumber} | ${element}`);
    }
  }

  return {
    blob: createBlob({
      arg: IDL.encode(ICRC2ApproveTransferFn.argTypes, [rawRequestBody]),
      methodName: "icrc2_approve",
      canisterId: params.canisterId,
      caller: params.owner,
    }),
    output: numberedOutput,
    isICP,
    name: `ICRC2 Transfer ${params.index}`,
    canisterId: params.canisterId.toText(),
    caller: params.owner.toText() ?? defaultCaller.toText(),
    candid_request: rawRequestBody,
  };
};

const main = () => {
  try {
    const subaccount1 = arrayOfNumberToUint8Array([
      215, 232, 81, 101, 44, 208, 50, 186, 94, 215, 107, 23, 246, 38, 170, 71,
      130, 159, 6, 229, 35, 90, 13, 88, 14, 150, 211, 114, 119, 41, 234, 36,
    ]);
    const subaccount2 = arrayOfNumberToUint8Array([
      163, 110, 20, 60, 134, 231, 228, 113, 231, 199, 25, 80, 100, 135, 207,
      122, 108, 244, 13, 167, 99, 97, 174, 175, 238, 81, 51, 225, 217, 172, 234,
      61,
    ]);
    const principal1 = Principal.fromText(
      "krpzt-buecq-u3umg-7kb7r-j5jpx-twqwa-3ykc4-y3cnk-7kwvw-5bq6z-mae",
    );
    const principal2 = Principal.fromText(
      "2dfd6-abjpf-eihu7-pwv6m-qnlbt-oszmg-kb26q-rvqms-onmuh-mwiq3-uqe",
    );
    const canisterId1 = Principal.fromText("ppmzm-3aaaa-aaaaa-aacpq-cai");
    const canisterId2 = Principal.fromText("s24we-diaaa-aaaaa-aaaka-cai");
    const vectors = [
      createTestVector({
        owner: principal1,
        spender: {
          owner: principal2,
          subaccount: [],
        },
        amount: BigInt(100_000_000),
        canisterId: canisterId1,
        index: 1,
      }),
      createTestVector({
        owner: principal1,
        spender: {
          owner: principal2,
          subaccount: [],
        },
        amount: BigInt(100_000_000),
        fromSubAccount: subaccount1,
        fee: BigInt(10_000),
        canisterId: canisterId1,
        createdAt: BigInt(1629200000000000000),
        index: 2,
      }),
      createTestVector({
        owner: principal1,
        spender: {
          owner: principal2,
          subaccount: [subaccount2],
        },
        amount: BigInt(330_000_000),
        fromSubAccount: subaccount1,
        fee: BigInt(10_000),
        canisterId: canisterId1,
        createdAt: BigInt(1629200000000000000),
        index: 3,
      }),
      createTestVector({
        owner: principal1,
        spender: {
          owner: principal2,
          subaccount: [subaccount2],
        },
        amount: BigInt(330_000_000),
        icrc1Memo: numberToUint8Array(11223312),
        fee: BigInt(30_000),
        canisterId: canisterId2,
        createdAt: BigInt(1675249266635000000),
        index: 4,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [],
        },
        amount: BigInt(314_000_000),
        icrc1Memo: numberToUint8Array(11223312),
        canisterId: canisterId1,
        createdAt: BigInt(1675249266635000000),
        index: 5,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(1331_400_000),
        icrc1Memo: numberToUint8Array(11223312),
        fromSubAccount: subaccount2,
        fee: BigInt(20_000),
        canisterId: canisterId1,
        createdAt: BigInt(1675249266635000000),
        index: 6,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(1331_400_000),
        expected_allowance: BigInt(100_000_000),
        icrc1Memo: numberToUint8Array(11223312),
        fromSubAccount: subaccount2,
        fee: BigInt(20_000),
        canisterId: canisterId1,
        createdAt: BigInt(1675249266635000000),
        index: 7,
      }),
      createTestVector({
        owner: principal1,
        spender: {
          owner: principal2,
          subaccount: [],
        },
        amount: BigInt(100_000_000),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        index: 8,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(31_400_000),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        index: 9,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(31_400_000),
        fromSubAccount: subaccount2,
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1675249266635000000),
        index: 10,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(31_400_000),
        icrc1Memo: numberToUint8Array(11223312),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1675249266635000000),
        index: 11,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(31_400_000),
        fee: BigInt(100_000),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1629200000000000000),
        index: 12,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(131_400_000),
        fee: BigInt(30_000),
        fromSubAccount: subaccount2,
        icrc1Memo: numberToUint8Array(11223312),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1629200000000000000),
        index: 13,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(131_400_000),
        fee: BigInt(30_000),
        fromSubAccount: subaccount2,
        icrc1Memo: numberToUint8Array(11223312),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1675249266635000000),
        index: 14,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(200_000_000),
        expected_allowance: BigInt(100_000_000),
        fee: BigInt(30_000),
        fromSubAccount: subaccount2,
        icrc1Memo: numberToUint8Array(11223312),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1675249266635000000),
        index: 15,
      }),
      createTestVector({
        owner: principal2,
        spender: {
          owner: principal1,
          subaccount: [subaccount1],
        },
        amount: BigInt(200_000_000),
        expected_allowance: BigInt(0),
        fee: BigInt(30_000),
        fromSubAccount: subaccount2,
        icrc1Memo: numberToUint8Array(11223312),
        canisterId: MAINNET_LEDGER_CANISTER_ID,
        createdAt: BigInt(1675249266635000000),
        index: 16,
      }),
    ];

    writeToJson({
      data: vectors,
      fileName: "icrc-2.json",
    });
    console.log("File created successfully");
  } catch (error) {
    console.log("There was an error");
    console.log(error);
  }
};

main();
