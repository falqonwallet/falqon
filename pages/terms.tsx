import Head from "next/head";
import { brand } from "../packages/config";

export default function Terms() {
  return <article className="shell section article">
    <Head><title>Terms of Service | Falqon</title></Head>
    <h1>Terms of Service</h1>
    <p>These terms apply to Falqon Wallet on falqonwallet.com and in the Solana dApp Store.</p>
    <h2>Wallet access</h2>
    <p>You control your wallet key and are responsible for keeping your encrypted backup file and its password. You need both to restore access. Falqon cannot reset your backup password or recover lost keys.</p>
    <h2>Transactions</h2>
    <p>Check the network, asset, amount, recipient, and fees before signing. Confirmed Solana transactions are irreversible. Depositing unsupported assets can leave them inaccessible.</p>
    <h2>Availability and risk</h2>
    <p>Falqon Wallet depends on browser storage, the Solana network, and services that submit and read transactions. Availability may vary. The vault program is upgradeable and has yet to undergo an independent security audit. The software is provided as available and you use it at your own risk.</p>
    <h2>Contact</h2>
    <p>For questions, contact the team through its official <a href={brand.social.x ?? "/"}>Falqon profile</a>.</p>
  </article>;
}
