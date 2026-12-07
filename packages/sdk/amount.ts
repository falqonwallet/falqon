import { formatSol, MAX_U64 } from "./protocol";

export function formatUnits(value: bigint, decimals: number) {
  if (decimals === 9) return formatSol(value);
  const base = 10n ** BigInt(decimals);
  const fraction = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${(value / base).toLocaleString("en-US")}${fraction ? `.${fraction}` : ""}`;
}

export function parseUnits(value: string, decimals: number) {
  const fractionPattern = decimals > 0 ? `(\\.\\d{1,${decimals}})?` : "";
  if (!new RegExp(`^\\d{1,20}${fractionPattern}$`).test(value)) throw new Error(`Enter an amount with up to ${decimals} decimal places.`);
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (amount === 0n) throw new Error("Enter an amount greater than zero.");
  if (amount > MAX_U64) throw new Error("Amount is outside the valid token range.");
  return amount;
}
