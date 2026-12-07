import { falqToken } from "./config";

const sol = { symbol: "SOL", mint: "So11111111111111111111111111111111111111112", decimals: 9, icon: "/tokens/sol.svg" };

export const swapPairs = {
  "sol-falq": { input: sol, output: falqToken },
  "falq-sol": { input: falqToken, output: sol },
} as const;
export type SwapDirection = keyof typeof swapPairs;
export const swapSlippageOptions = [50, 100, 300] as const;
export type SwapSlippage = (typeof swapSlippageOptions)[number];
export type SwapQuote = {
  outAmount: string;
  minOut: string;
};
