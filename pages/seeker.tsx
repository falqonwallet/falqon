import Head from "next/head";
import { Button } from "../components/ui/button";
import { seekerStore } from "../packages/config";

export default function Seeker() {
  return <article className="shell section article">
    <Head>
      <title>Falqon Wallet for Seeker | Falqon</title>
      <meta name="description" content="Find Falqon Wallet in the Solana dApp Store for Seeker." />
    </Head>
    <h1>Falqon Wallet for Seeker</h1>
    <p>Falqon Wallet is available in the Solana dApp Store. Open this page on your Seeker, or search for <strong>Falqon Wallet</strong> in the store.</p>
    <Button asChild><a href={seekerStore.deepLink}>Open Solana dApp Store</a></Button>
    <p>On another device? <a href="/wallet">Open the browser wallet.</a></p>
  </article>;
}
