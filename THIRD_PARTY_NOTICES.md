# Third-party notices

Falqon's original code and original brand assets use the root MIT license. Third-party packages keep their own licenses and notices.

- [Vinext](https://github.com/cloudflare/vinext) (MIT), [Vite](https://github.com/vitejs/vite) (MIT), [React](https://github.com/facebook/react) (MIT) and [Next.js](https://github.com/vercel/next.js) (MIT).
- [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) (MIT), [shadcn/ui](https://github.com/shadcn-ui/ui) (MIT), [Radix Primitives](https://github.com/radix-ui/primitives) (MIT), [Class Variance Authority](https://github.com/joe-bell/cva) (Apache-2.0), [Lucide](https://github.com/lucide-icons/lucide) (ISC, with Feather notices) and [node-qrcode](https://github.com/soldair/node-qrcode) (MIT).
- [Solana web3.js](https://github.com/solana-foundation/solana-web3.js) (MIT), [Agave](https://github.com/anza-xyz/agave) (Apache-2.0) and [Blueshift solana-falcon512](https://github.com/blueshift-gg/solana-falcon512) (MIT).
- Browser signer sources come from [pqcrypto-falcon 0.4.1](https://docs.rs/crate/pqcrypto-falcon/0.4.1/source/). The Falqon bridge uses its packaged PQClean Falcon-512 clean implementation and FIPS 202 files. Preserve the upstream implementation's LICENSE and the common-file notices when redistributing built WASM.
- [Cloudflare Wrangler and Vite integration](https://github.com/cloudflare/workers-sdk) are distributed under the Workers SDK terms. See the package license metadata and upstream repository for complete notices.

The pnpm lockfile pins the web dependency graph. Use the original notice files from resolved packages when redistributing third-party binaries.

The comparison table uses the Phantom [ghost mark](https://thesvg.org/icon/phantom) and the Solflare [app icon from Solana Wallet Adapter](https://github.com/anza-xyz/wallet-adapter/blob/master/packages/wallets/solflare/src/adapter.ts) in monochrome for identification. The marks belong to their respective owners.
