import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { brand, falqMarket } from "../packages/config";
import { Button } from "./ui/button";

const standardUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const fractionalUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumSignificantDigits: 4,
});

function MarketBar() {
  const [priceLabel, setPriceLabel] = useState("Loading price…");

  useEffect(() => {
    const subscription = new AbortController();
    const update = async () => {
      if (document.hidden) return;
      try {
        const signal = AbortSignal.any([subscription.signal, AbortSignal.timeout(8000)]);
        const response = await fetch(falqMarket.pricePath, { signal });
        if (!response.ok) throw new Error("Price unavailable");
        const { priceUsd } = await response.json() as { priceUsd: number };
        if (!Number.isFinite(priceUsd) || priceUsd <= 0) throw new Error("Invalid price");
        if (!subscription.signal.aborted) {
          setPriceLabel((priceUsd < 1 ? fractionalUsd : standardUsd).format(priceUsd));
        }
      } catch {
        if (!subscription.signal.aborted) setPriceLabel("Price unavailable");
      }
    };

    void update();
    const timer = window.setInterval(update, falqMarket.refreshSeconds * 1000);
    return () => {
      window.clearInterval(timer);
      subscription.abort();
    };
  }, []);

  // Two slides that rotate every 5 s: the staking announcement first, then the live price. Rotation pauses while the bar
  // is hovered or focused; hidden slides are removed from the tab order.
  const [slide, setSlide] = useState(0);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const timer = window.setInterval(() => setSlide((value) => (value + 1) % 2), 5000);
    return () => window.clearInterval(timer);
  }, [held]);
  const hidden = (index: number) => (slide === index ? {} : { "aria-hidden": true, tabIndex: -1 });

  return <div className="market-bar" data-slide={slide} role="region" aria-label="Falqon updates"
    onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <div className="market-track">
      <a className="market-slide" href="https://stake.falqonwallet.com" {...hidden(0)}>
        <strong>FALQ Staking is live</strong>
        <span className="market-chart">Stake now <ArrowUpRight size={14} aria-hidden="true" /></span>
      </a>
      <a className="market-slide" href={falqMarket.chartUrl} target="_blank" rel="noreferrer" {...hidden(1)}>
        <strong>{falqMarket.ticker}</strong>
        <span className="market-price">{priceLabel}</span>
        <span className="market-chart">View chart <ArrowUpRight size={14} aria-hidden="true" /></span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  </div>;
}

export function SiteHeader({ path }: { path: string }) {
  return <header className="site-head">
    <MarketBar />
    <div className="shell head-inner">
      <a className="wordmark" href="/" aria-label="Falqon home"><img src={brand.wordmark} alt="" width="123" height="30" /></a>
      <nav aria-label="Main navigation">
        <a href="/#technology">Technology</a>
        <a href="/docs" aria-current={path === "/docs" ? "page" : undefined}>Docs</a>
        <a className="nav-stake" href="https://stake.falqonwallet.com">Stake</a>
      </nav>
      <Button asChild variant="outline"><a href="/wallet" aria-current={path === "/wallet" ? "page" : undefined}><span><span className="hide-sm">Launch </span>Wallet</span></a></Button>
    </div>
  </header>;
}

export function SiteFooter() {
  return <footer className="site-footer">
    <div className="shell foot-inner">
      <div><a className="wordmark" href="/" aria-label="Falqon home"><img src={brand.wordmark} alt="" width="116" height="28" /></a><p>{brand.tagline}</p></div>
      <nav aria-label="Footer navigation"><a href="/#technology">Technology</a><a href="/docs">Documentation</a><a href="/wallet">Wallet</a><a href="https://stake.falqonwallet.com">Stake</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a></nav>
      <div className="foot-meta">
        <ul className="social" aria-label="Falqon elsewhere">
          <li><SocialLink href={brand.social.github} label="Falqon on GitHub"><GitHubMark /></SocialLink></li>
          <li><SocialLink href={brand.social.x} label="Falqon on X"><XMark /></SocialLink></li>
        </ul>
      </div>
    </div>
  </footer>;
}

/** Renders a plain icon until the profile URL is configured in packages/config.ts. */
function SocialLink({ href, label, children }: { href: string | null; label: string; children: React.ReactNode }) {
  return href
    ? <a href={href} target="_blank" rel="noreferrer" aria-label={label}>{children}</a>
    : <span aria-hidden="true">{children}</span>;
}

// Brand marks from Simple Icons (CC0). Lucide no longer ships brand icons.
function GitHubMark() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>;
}

function XMark() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" /></svg>;
}

export function Status({ children }: { children: React.ReactNode }) {
  return <span className="status"><i />{children}</span>;
}
