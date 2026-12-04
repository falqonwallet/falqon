import { ArrowUpRight, ChevronDown } from "lucide-react";
import { ArchitectureVisual } from "../components/hero/architecture-visual";
import { WalletShowcase } from "../components/showcase";
import { FalconPipeline, LatticeDiagram, SystemDiagram } from "../components/technology/diagrams";
import { Button } from "../components/ui/button";
import { brand, deployment, programUrl } from "../packages/config";

const comparison = [
  ["Fund control", "Ed25519 private key", "PDA vault with Falcon authorization"],
  ["Signature", "Ed25519 elliptic curve", "Falcon-512 lattice-based"],
  ["Quantum risk", "Vulnerable at sufficient quantum scale", "Designed to resist known quantum attacks"],
  ["Address", "Ed25519 public key", "PDA with Falcon public key bound on-chain"],
  ["Signature size", "64 bytes", "Around 666 bytes, encoding dependent"],
  ["Verification", "Native Solana verification", "On-chain program verification"],
  ["Fees", "Usually paid by the same wallet", "Paid by a relayer, repaid with a signed 0.00001 SOL"],
  ["Replay protection", "Recent blockhash or durable nonce", "Program nonce and transaction-level protection"],
  ["Setup", "Generate a keypair", "Create a vault and deposit assets"],
  ["Recovery", "Typically a seed phrase", "Encrypted Falcon key backup"],
  ["App support", "Phantom, Solflare and others", "Dedicated web wallet"],
  ["Maturity", "Established", "Experimental"],
];

const faqs = [
  ["What is Falcon?", "Falcon is a digital signature scheme based on NTRU lattices. A private key signs a message and the corresponding public key verifies it."],
  ["Can quantum computers steal SOL today?", "No quantum computer today can do this. A large fault-tolerant quantum computer running Shor’s algorithm could one day recover elliptic-curve private keys. That is a long-term risk, not evidence that wallets are compromised now."],
  ["Do I need Phantom?", "No. Falqon creates its own Falcon key in your browser. You get one address to receive SOL, and network fees are handled for you."],
  ["How does backup work?", "Your browser encrypts the keys with your password. Download the backup file and check that it restores before you deposit."],
  ["What happens if I lose my key?", "Without the key, or a backup file and its password, nobody can unlock the vault. That includes the Falqon team. Keep more than one copy of your backup."],
];

export default function Landing() {
  return <>
    <section className="hero">
      <div className="shell hero-inner">
        <div>
          <h1>A wallet for the post-quantum era.</h1>
          <p className="hero-description">Secure your Solana assets with a smart wallet powered by Falcon-512 post-quantum signatures. Your keys stay with you. Your vault verifies every authorized withdrawal on-chain.</p>
          <div className="actions"><Button asChild><a href="/wallet">Launch Wallet</a></Button><Button asChild variant="outline"><a href="#technology">Explore Technology</a></Button></div>
        </div>
        <ArchitectureVisual />
      </div>
    </section>
    <WalletShowcase />
    <section className="shell section two-col" id="technology" aria-labelledby="threat-title">
      <div><p className="tech-index">01</p><h2 id="threat-title">The quantum problem</h2></div>
      <div>
        <div className="tech-prose">
          <p>A standard Solana account is an Ed25519 public key. Its security rests on the elliptic-curve discrete logarithm problem, which classical computers can’t solve in practice.</p>
          <p>Shor’s algorithm solves it efficiently on a large, fault-tolerant quantum computer. Every Solana address <em>is</em> its public key, so the key is public from the first deposit. If such a machine exists, an attacker could derive the private key and sign anything that account can sign.</p>
          <p>No quantum computer today can do this. But assets often outlive the cryptography that protects them, and moving keys takes years. Falqon puts withdrawals behind a signature scheme with no known efficient quantum attack.</p>
        </div>
        <div className="tech-compare">
          <div><p className="tech-label">Conventional account</p><p>The Ed25519 key <strong>is</strong> the account. Break the key and you own the funds.</p></div>
          <div><p className="tech-label">Falqon vault</p><p>A program owns the funds. They move only when a valid Falcon-512 signature authorizes that exact withdrawal.</p></div>
        </div>
      </div>
    </section>
    <section className="section inset-section" aria-labelledby="falcon-title">
      <div className="shell">
        <div className="two-col">
          <div><p className="tech-index">02</p><h2 id="falcon-title">Falcon-512</h2></div>
          <div className="tech-prose">
            <p>Falcon is a hash-and-sign signature scheme over NTRU lattices. Its security rests on finding short vectors in a structured lattice, which has no known efficient attack by classical or quantum computers. Falqon implements round-three Falcon-512 with SHAKE256.</p>
            <p>The public key describes the lattice with a long, skewed basis anyone can see. The private key is a short basis for the <em>same</em> lattice. With the short basis, finding a lattice point close to any target is easy. With only the long one, it’s computationally infeasible.</p>
            <p>NIST selected Falcon for standardization as FN-DSA. FIPS 206 is in development.</p>
            <a className="text-link source-link" href={brand.nist} target="_blank" rel="noreferrer">
              View NIST standardization status <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </div>
        </div>
        <div className="tech-figures">
          <figure>
            <div className="figure-scroll"><LatticeDiagram /></div>
            <figcaption className="tech-caption">Signing hashes the salted message to a target point c, then uses the short private basis to find a nearby lattice point. The small difference is the signature.</figcaption>
          </figure>
          <figure>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Falcon-512 parameters">
              <table className="spec-table">
                <thead><tr><th scope="col">Parameter</th><th scope="col">Falcon-512</th><th scope="col">Ed25519</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Hard problem</th><td>Short NTRU-lattice vectors</td><td>Elliptic-curve discrete log</td></tr>
                  <tr><th scope="row">Quantum attack</th><td>None known efficient</td><td>Shor’s algorithm</td></tr>
                  <tr><th scope="row">Ring</th><td>Z<sub>q</sub>[x]/(x<sup>512</sup> + 1), q = 12289</td><td>Curve25519</td></tr>
                  <tr><th scope="row">NIST category</th><td>I</td><td>n/a</td></tr>
                  <tr><th scope="row">Public key</th><td>897 B</td><td>32 B</td></tr>
                  <tr><th scope="row">Private key</th><td>1,281 B</td><td>32 B seed</td></tr>
                  <tr><th scope="row">Signature</th><td>666 B</td><td>64 B</td></tr>
                  <tr><th scope="row">Hashing</th><td>SHAKE256, 40 B salt</td><td>SHA-512</td></tr>
                </tbody>
              </table>
            </div>
          </figure>
        </div>
        <div className="figure-scroll tech-wide"><FalconPipeline /></div>
      </div>
    </section>
    <section className="shell section">
      <h2>Compare wallet models</h2>
      <p className="prose narrow">Phantom and Solflare appear here as examples of conventional Ed25519 Solana accounts. Neither is affiliated with Falqon.</p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Wallet authorization comparison">
        <table>
          <thead>
            <tr>
              <th scope="col">Aspect</th>
              <th scope="col">
                <span className="comparison-brand">
                  <img src="/brand/wallets/phantom.svg" width="24" height="24" alt="" />
                  Phantom
                </span>
                <span className="comparison-brand">
                  <img src="/brand/wallets/solflare.svg" width="24" height="24" alt="" />
                  Solflare
                </span>
                <span className="comparison-model">Conventional Ed25519</span>
              </th>
              <th scope="col">
                <span className="comparison-brand">
                  <img src={brand.mark} width="27" height="26" alt="" />
                  Falqon
                </span>
                <span className="comparison-model">Falcon-512 smart wallet</span>
              </th>
            </tr>
          </thead>
          <tbody>{comparison.map(([aspect, classic, falqon]) => <tr key={aspect}><th scope="row">{aspect}</th><td>{classic}</td><td>{falqon}</td></tr>)}</tbody>
        </table>
      </div>
    </section>
    <section className="section inset-section" aria-labelledby="system-title">
      <div className="shell">
        <div className="two-col">
          <div><p className="tech-index">03</p><h2 id="system-title">System architecture</h2></div>
          <div className="tech-prose">
            <p>Falqon is a smart account. Solana still requires an Ed25519 signature on every transaction, so Falqon splits two roles. The <strong>fee payer</strong> signs the transaction envelope and pays fees. The <strong>Falcon key</strong> authorizes the withdrawal, and the program verifies it on-chain. The fee payer has no authority over the vault, so breaking its key gains nothing.</p>
          </div>
        </div>
        <div className="figure-scroll tech-wide"><SystemDiagram /></div>
        <ol className="tech-steps">
          <li><h3>Build</h3><p>The wallet reads the vault’s nonce, confirms the network’s genesis hash and builds a 178-byte intent for the exact recipient, amount and expiry.</p></li>
          <li><h3>Sign locally</h3><p>Your Falcon-512 key signs the intent on your device. The wallet checks its own signature before anything leaves the device.</p></li>
          <li><h3>Wrap</h3><p>The instruction carries the amount, nonce, expiry and the 666-byte signature. The Ed25519 fee payer signs the transaction envelope.</p></li>
          <li><h3>Validate</h3><p>The program checks the vault’s owner, PDA derivation and deployment domain, the nonce, and an expiry no more than 450 slots ahead.</p></li>
          <li><h3>Verify</h3><p>The program rebuilds the intent itself and runs Falcon-512 verification against the public key stored in the vault.</p></li>
          <li><h3>Settle</h3><p>The nonce increments, the vault is debited and the recipient is credited in one atomic instruction. Any failure reverts it all.</p></li>
        </ol>
      </div>
    </section>
    <section className="shell section" aria-labelledby="security-title">
      <div className="two-col">
        <div><p className="tech-index">04</p><h2 id="security-title">Security by construction</h2></div>
        <div className="tech-prose">
          <p>Every withdrawal signature covers the deployment, program, vault, recipient, amount, nonce and expiry. A signature works once, for one vault, on one network, for one exact transfer.</p>
        </div>
      </div>
      <div className="tech-grid tech-grid-4">
        <div><p className="tech-label">No replay</p><p>The nonce must match the vault and increments atomically with the transfer.</p></div>
        <div><p className="tech-label">No cross-network reuse</p><p>Each deployment compiles in a 32-byte domain. The client pins the genesis hash.</p></div>
        <div><p className="tech-label">No key substitution</p><p>The vault address commits to SHA-256 of your Falcon public key.</p></div>
        <div><p className="tech-label">No fee-payer authority</p><p>The fee payer can only rebroadcast an intent you already signed.</p></div>
        <div><p className="tech-label">Local keys</p><p>Keys are generated and used on your device. No server ever receives key material.</p></div>
        <div><p className="tech-label">Encrypted backup</p><p>AES-256-GCM with PBKDF2-SHA256 at 600,000 iterations and a fresh salt and IV.</p></div>
        <div><p className="tech-label">Auto-lock</p><p>Key buffers are cleared on lock and after 5 minutes idle.</p></div>
        <div><p className="tech-label">Fits one transaction</p><p>A withdrawal is 967 of 1,232 bytes, so it needs no staging accounts.</p></div>
      </div>
      <a className="text-link tech-more" href="/docs#protocol">Read the full protocol specification</a>
    </section>
    <section className="shell section two-col" id="proof">
      <div><h2>Don't trust. Verify.</h2>
        <p className="prose">Read the source, check the program on-chain and inspect every transaction yourself. Open source is not an audit.</p>
        <Button asChild variant="outline"><a href="/wallet">Open wallet</a></Button>
      </div>
      <div className="proof-block"><h3 className="proof-title">Release evidence</h3>
        {deployment.program
          ? <dl><dt>Network</dt><dd>{deployment.cluster}</dd><dt>Program</dt><dd><a className="text-link" href={programUrl(deployment.program)} target="_blank" rel="noreferrer">{deployment.program.slice(0, 4)}…{deployment.program.slice(-4)}</a></dd>
            {brand.repository && <><dt>Source code</dt><dd><a className="text-link" href={brand.repository} target="_blank" rel="noreferrer">GitHub</a></dd></>}
            {brand.repository && deployment.cluster === "Mainnet" && <><dt>Verified build</dt><dd><a className="text-link" href={`https://verify.osec.io/status/${deployment.program}`} target="_blank" rel="noreferrer">OtterSec verified</a></dd></>}</dl>
          : <ul className="proof-list"><li>Program address on Solana Explorer</li><li>Confirmed withdrawal transactions</li><li>Reproducible program build</li><li>Measured verification compute</li></ul>}
      </div>
    </section>
    <section className="shell section two-col">
      <h2>Frequently asked questions</h2>
      <div className="faq">{faqs.map(([question, answer]) => <details key={question}><summary>{question}<ChevronDown size={16} aria-hidden="true" /></summary><p>{answer}</p></details>)}</div>
    </section>
  </>;
}
