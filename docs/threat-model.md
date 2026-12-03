# Threat model

## Custody and signing

The browser keeps Falcon private keys and the isolated fee-payer seed. It persists an encrypted, versioned failure-closed envelope and requires a recovery check. Falcon key data never forms part of an RPC request. The browser uses Web Crypto randomness. The WASM adapter clears its exposed scratch buffers after operations and the UI clears owned key arrays on lock and after five minutes of idle time. JavaScript, WASM stack and heap allocations, browsers, libraries and OS paging can retain copies.

Backup v1 concatenates the 897-byte Falcon public key, 1,281-byte Falcon secret key and 32-byte fee-payer seed, then authenticates and encrypts them with AES-256-GCM. Each export envelope has a random 16-byte salt and 12-byte IV, with PBKDF2-SHA256 at 600,000 iterations. The CSP allows the same-origin signing code and WASM, image data for local QR codes, and the pinned RPC origin. An encrypted backup does not protect an unlocked signing session from malware, XSS, browser extensions, a compromised dependency or a malicious update. Local unlock uses non-extractable Web Crypto AES keys and does not store the password.

## Program boundaries

- Only initialized, program-owned PDAs with authenticated vault metadata hold spendable SOL. Initialization binds the wire public key to the address; the fee payer can pay to initialize that exact key. The wallet verifies local possession before surfacing a receive address. Keep the rent reserve in the account.
- The on-chain verifier binds the intent to the deployment, program, vault, instruction, asset, recipient, amount, nonce and expiry. The program rejects altered, expired and consumed intents. Atomic account locks and rollback keep the nonce and transfer consistent across concurrent submissions.
- The fee payer has no vault privilege. A broadcast observer can submit the same unexpired, valid intent with a different fee payer, but the signed destination, amount or minimum close proceeds, and nonce remain binding.
- A malicious RPC can lie about state, availability, fees or confirmation. The client checks the pinned genesis and reads the deterministic vault address, its account owner and stored metadata. Browser verification is not consensus verification. Inspect release evidence through an independent RPC or Explorer.
- An upgrade authority can replace the verifier or change withdrawal rules. A devnet release must publish its program ID, authority and deployment revision. Consider reviewed immutability or a transparent, delayed multisig upgrade policy before real-fund use. Ed25519-controlled governance remains within the trust assumptions until a reviewed migration removes that dependence.
- Native SOL is the only supported asset. A deposit to an uninitialized wallet or a token account controlled by an unsupported PDA can become irrecoverable. The program has a Falcon-authorized vault close that returns the rent reserve and all SOL to the signed recipient. An initializer can recreate the address for the same key binding, but old signatures cannot authorize the recreated vault. There is no admin withdrawal or recovery instruction. The user needs the valid key or an encrypted backup plus its password.

## Release gates

Run real browser WASM signing against SBF, verify strict parsing and independent vectors, measure runtime and heap/stack limits, and execute SOL balance/replay tests. Review the Falcon sampler’s side-channel exposure on browser WASM, release provenance, independent reproducibility, browser CSP and recovery. Reevaluate any network-native post-quantum functionality using dated sources. A post-quantum application signature alone leaves fee payment, upgrades, consensus and browser delivery outside its protection.
