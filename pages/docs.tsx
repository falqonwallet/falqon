import Head from "next/head";
import { Button } from "../components/ui/button";
import { ByteMap, INTENT, Meter, VAULT, WITHDRAW } from "../components/technology/parts";
import { brand } from "../packages/config";

const CONTENTS = [
  ["setup", "Set up your wallet"],
  ["send", "Receive and send SOL"],
  ["recovery", "Backup and recovery"],
  ["limits", "Supported assets"],
  ["protocol", "Protocol specification"],
  ["vault", "Vault account"],
  ["intent", "Signed intent"],
  ["withdraw", "Withdraw instruction"],
  ["defenses", "Attacks and defenses"],
  ["budget", "Transaction budget"],
  ["custody", "Key custody"],
  ["trust", "Trust model"],
  ["sources", "Sources"],
] as const;

export default function Docs() {
  return <article className="shell section article docs">
    <Head>
      <title>Documentation | Falqon</title>
      <meta name="description" content="How to use Falqon Wallet, and the full Falqon vault protocol specification." />
    </Head>
    <p className="eyebrow"><span></span> DOCUMENTATION</p><h1>Use Falqon Wallet.</h1>
    <p className="hero-description">Create a wallet, back it up and move SOL from a vault that only your Falcon key can unlock. The second half of this page specifies the protocol byte by byte.</p>

    <nav className="docs-toc" aria-label="On this page">
      <ol>{CONTENTS.map(([id, title]) => <li key={id}><a href={`#${id}`}>{title}</a></li>)}</ol>
    </nav>

    <h2 id="setup">Set up your wallet</h2>
    <ol><li>Create a wallet with a strong password, or restore one from an encrypted backup.</li><li>Download your encrypted backup and verify it with your password.</li><li>Send SOL to your wallet address. Your vault activates automatically once it holds the small rent minimum.</li></ol>

    <h2 id="send">Receive and send SOL</h2>
    <p>Copy your vault address to receive SOL. Send only SOL on the Solana network shown in your wallet. To send, check the network, recipient, amount and fee. Your browser signs the withdrawal, the Falqon relayer submits it and pays the network fee, and your vault repays a fixed 0.00001 SOL that you approve in the signature.</p>
    <p>If a withdrawal expires or times out, check the transaction and your vault balance before you try again. Each signed withdrawal is valid for one nonce and a limited slot range.</p>

    <h2 id="recovery">Backup and recovery</h2>
    <p>Keep your encrypted backup somewhere other than this browser. To recover, import it in the wallet and enter the original password. If you lose both the key and the backup, the vault is locked for good. Lock the wallet when you step away.</p>

    <h2 id="limits">Supported assets</h2>
    <p>Falqon Wallet supports native SOL. SPL tokens, Token-2022, NFTs, swaps and dApp connections are outside its scope. Never send tokens to a vault address.</p>

    <h2 id="protocol" className="docs-part">Protocol specification</h2>
    <p>Falqon is a smart account. A Solana program owns each vault and moves funds only after verifying a Falcon-512 signature over a canonical withdrawal intent. An Ed25519 fee payer signs the transaction envelope and has no authority over the vault.</p>

    <h3 id="vault">Vault account</h3>
    <p>Each vault is a program-derived address with no private key. The address commits to the hash of the Falcon public key:</p>
    <pre className="tech-code" aria-label="Vault address derivation"><code>{`vault = find_program_address(
  ["falqon-v1", SHA-256(falcon_pubkey)],
  falqon_program_id
)`}</code></pre>
    <p>Initialization supplies the full 897-byte public key. The program hashes it, re-derives the address, rejects any mismatch and stores the key in prepared form. Initialization is permissionless because a different key always yields a different address. New vaults use version 2 and the same account size. The program supports a Falcon-authorized exit and has no rotate, delegate or admin withdrawal instruction.</p>
    <ByteMap fields={VAULT} label="Vault account layout" />

    <h3 id="intent">Signed intent</h3>
    <p>The Falcon key signs exactly 178 bytes: fixed-width fields, no length prefixes, one encoding for each authorized action. The program rebuilds this message from the instruction data, its own program ID, the vault and recipient accounts, and its compiled deployment domain. It never trusts a client-supplied message.</p>
    <ByteMap fields={INTENT} label="Signed intent layout" />

    <h3 id="withdraw">Withdraw instruction</h3>
    <p>The instruction carries only what the program can’t derive. The program validates the vault’s owner, magic, domain and PDA derivation. It checks that the nonce matches and that expiry is at most 450 slots ahead. Then it verifies the signature, increments the nonce, debits the vault and credits a writable, non-executable recipient, all in one instruction. Withdrawals can’t dip below the vault’s rent reserve.</p>
    <ByteMap fields={WITHDRAW} label="Withdraw instruction data layout" />

    <h3 id="close-vault">Close vault</h3>
    <p>Close sends all SOL in the vault, including its rent reserve, to the address authorized by your Falcon key. The signed amount is the minimum the recipient receives. Only the vault owner’s Falcon key authorizes the exit. Stop using the address for deposits after closing it.</p>
    <p>A recreated vault starts a fresh nonce generation and prior signatures cannot move its funds.</p>

    <h3 id="defenses">Attacks and defenses</h3>
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Attacks and defenses">
      <table className="spec-table">
        <thead><tr><th scope="col">Attack</th><th scope="col">Defense</th></tr></thead>
        <tbody>
          <tr><th scope="row">Replay on the same vault</th><td>The signed nonce must match the stored nonce and increments with the transfer.</td></tr>
          <tr><th scope="row">Replay on another vault</th><td>The vault address is signed.</td></tr>
          <tr><th scope="row">Replay on another network or deployment</th><td>A 32-byte deployment domain is compiled into each program and checked against the vault. The program ID is signed, and the client pins the genesis hash.</td></tr>
          <tr><th scope="row">Stale signature</th><td>A last-valid slot, at most 450 slots ahead.</td></tr>
          <tr><th scope="row">Changed recipient or amount</th><td>Both are signed.</td></tr>
          <tr><th scope="row">Instruction or asset confusion</th><td>The version, instruction byte and asset type are signed. A future token instruction uses its own discriminant and binds the full mint.</td></tr>
          <tr><th scope="row">Account substitution</th><td>The program re-derives the PDA from the stored fingerprint and checks owner, magic and domain.</td></tr>
          <tr><th scope="row">Key substitution</th><td>The vault address commits to SHA-256 of the public key.</td></tr>
          <tr><th scope="row">Malicious fee payer</th><td>No vault authority. It can only rebroadcast an intent you already signed.</td></tr>
          <tr><th scope="row">Overflow and drain</th><td>Checked arithmetic, and the rent reserve stays in place.</td></tr>
          <tr><th scope="row">Encoding ambiguity</th><td>Fixed-width fields and a fixed 666-byte signature representation.</td></tr>
        </tbody>
      </table>
    </div>

    <h3 id="budget">Transaction budget</h3>
    <p>Legacy Solana transactions are capped at 1,232 bytes, including signatures, account keys, the blockhash and instruction data. Address lookup tables compress account keys, not signature bytes.</p>
    <div className="meters">
      <Meter label="Initialize vault" used={1175} limit={1232} note="Carries the full 897-byte public key once." />
      <Meter label="Withdraw SOL" used={967} limit={1232} note="Carries the 666-byte signature plus amount, nonce and expiry." />
    </div>
    <p className="tech-caption">Serialized, signed legacy transactions with a 400,000 compute-unit budget request. Both fit in one transaction, so no staging accounts are needed.</p>

    <h3 id="custody">Key custody</h3>
    <p>Keys are generated on your device from a cryptographically secure random source. The Falcon signer is compiled to WebAssembly from a reference C implementation and runs locally.</p>
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Backup format">
      <table className="spec-table">
        <tbody>
          <tr><th scope="row">Plaintext</th><td>Falcon public key 897 B, private key 1,281 B, fee-payer seed 32 B (2,210 B)</td></tr>
          <tr><th scope="row">Cipher</th><td>AES-256-GCM with a versioned header as associated data</td></tr>
          <tr><th scope="row">Key derivation</th><td>PBKDF2-SHA256, 600,000 iterations</td></tr>
          <tr><th scope="row">Salt and IV</th><td>Random 16 B salt and 12 B IV for every backup</td></tr>
          <tr><th scope="row">Failure mode</th><td>A wrong password or any modified byte fails closed</td></tr>
          <tr><th scope="row">Unlocked session</th><td>Non-extractable crypto keys. Buffers are cleared on lock and after 5 minutes idle.</td></tr>
        </tbody>
      </table>
    </div>

    <h3 id="trust">Trust model</h3>
    <ul className="tech-list">
      <li><strong>Program upgrade authority.</strong> Whoever controls it can replace the verifier or change withdrawal rules. Check the authority for the program ID on Solana Explorer.</li>
      <li><strong>Transaction envelope.</strong> Fees, the fee payer and Solana consensus still use Ed25519. A broken fee-payer key can delay or censor, but it can’t move vault funds.</li>
      <li><strong>Your device.</strong> Encryption protects keys at rest. Malware or a malicious extension can read keys while the wallet is unlocked.</li>
      <li><strong>RPC honesty.</strong> An RPC node can misreport balances or confirmations, but it can’t forge a withdrawal. Cross-check on an independent explorer.</li>
      <li><strong>Standards.</strong> FN-DSA (FIPS 206) is still being finalized. Version 1 has no key rotation, so moving to a new key means withdrawing to a new vault.</li>
    </ul>

    <h3 id="sources">Sources</h3>
    <ul className="tech-sources">
      <li><a className="text-link" href={brand.falcon} target="_blank" rel="noreferrer">Falcon specification and parameters</a></li>
      <li><a className="text-link" href={brand.nist} target="_blank" rel="noreferrer">NIST post-quantum standardization</a></li>
      <li><a className="text-link" href="https://solana.com/developers/docs/core/transactions/transaction-structure" target="_blank" rel="noreferrer">Solana transaction structure and size limit</a></li>
      <li><a className="text-link" href="https://solana.com/developers/docs/core/pda" target="_blank" rel="noreferrer">Solana program-derived addresses</a></li>
      <li><a className="text-link" href="https://github.com/blueshift-gg/solana-falcon512" target="_blank" rel="noreferrer">solana-falcon512 on-chain verifier</a></li>
    </ul>
    <Button asChild><a href="/wallet">Launch Wallet</a></Button>
  </article>;
}
