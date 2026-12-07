import type { AppProps } from "next/app";
import Head from "next/head";
import { useEffect } from "react";
import { SiteFooter, SiteHeader } from "../components/site";
import { brand } from "../packages/config";
import "../styles/global.css";

export default function App({ Component, pageProps, router }: AppProps) {
  useEffect(() => {
    if (router.pathname !== "/wallet" || import.meta.env.DEV || !("serviceWorker" in navigator)) return;
    // Installation is optional. A registration failure must not prevent wallet access.
    void navigator.serviceWorker.register("/wallet-sw.js", { scope: "/wallet" }).catch(() => {});
  }, [router.pathname]);

  return <>
    <Head>
      <title>{brand.name} | {brand.tagline}</title>
      <meta name="description" content="A Solana smart wallet designed around Falcon-512 withdrawal authorization." />
      <meta name="theme-color" content="#090909" />
      <link rel="preload" href="/fonts/manrope-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="manifest" href="/manifest.webmanifest" />
    </Head>
    {/* The wallet runs as a standalone app: no marketing header, ticker or footer. */}
    {router.pathname !== "/wallet" && <><a className="skip" href="#content">Skip to content</a><SiteHeader path={router.pathname} /></>}
    <main id="content"><Component {...pageProps} /></main>
    {router.pathname !== "/wallet" && <SiteFooter />}
  </>;
}
