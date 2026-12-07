import Head from "next/head";
import { brand } from "../packages/config";

export default function Privacy() {
  return <article className="shell section article">
    <Head><title>Privacy Policy | Falqon</title></Head>
    <h1>Privacy Policy</h1>
    <p>This policy covers Falqon Wallet on falqonwallet.com and in the Solana dApp Store.</p>
    <h2>Keys and backups</h2>
    <p>Your Falcon private key and backup password are used on your device. The wallet saves an encrypted copy in browser storage and lets you download an encrypted backup. Falqon does not receive your private key, password, or backup file. On Android, the app uses browser storage for falqonwallet.com.</p>
    <h2>Network requests</h2>
    <p>The website and its hosting provider process connection information, such as IP addresses, to serve pages and limit abuse. The wallet sends public addresses and transaction details to Solana RPC services. The relayer receives signed withdrawal intents and the transaction details needed to submit them. Confirmed transaction details are public on Solana.</p>
    <h2>Managing your data</h2>
    <p>Back up your wallet and verify the file before clearing site or browser data. Clearing local data removes the encrypted copy on your device. Public blockchain records remain available on-chain.</p>
    <h2>Contact</h2>
    <p>For privacy questions, contact the Falqon team through its official <a href={brand.social.x ?? "/"}>Falqon profile</a>.</p>
  </article>;
}
