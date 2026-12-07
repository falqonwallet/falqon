import { useEffect, useRef } from "react";
import { Globe, Smartphone } from "lucide-react";
import { Button } from "./ui/button";
import { seekerStore } from "../packages/config";

// Screens are real captures of the wallet (scripts/capture-showcase.mjs → public/showcase/*.png).
const PHONES = [
  { src: "/showcase/send.png", alt: "Falqon Wallet send confirmation screen", position: "left" },
  { src: "/showcase/portfolio.png", alt: "Falqon Wallet portfolio with SOL balance and recent activity", position: "center" },
  { src: "/showcase/security.png", alt: "Falqon Wallet security settings and advanced details", position: "right" },
] as const;

// Platform marks from Simple Icons (CC0), rendered monochrome.
function GooglePlayMark() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594zM1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924zm12.207 10.065l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973zm0 2.067l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z" /></svg>;
}

function AppleMark() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" /></svg>;
}

export function WalletShowcase() {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) entry.target.classList.add("is-in");
    }, { threshold: 0.2 });
    element.querySelectorAll(".reveal").forEach((node) => observer.observe(node));
    if (reduced) return () => observer.disconnect();
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = element.getBoundingClientRect();
      const progress = Math.max(-1, Math.min(1, (box.top + box.height / 2 - window.innerHeight / 2) / window.innerHeight));
      element.style.setProperty("--parallax", progress.toFixed(3));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, []);

  return <section ref={root} id="wallet-preview" className="showcase section" aria-labelledby="showcase-title">
    <div className="shell showcase-inner">
      <div className="showcase-copy reveal">
        <h2 id="showcase-title">Advanced security. Familiar experience.</h2>
        <p className="prose">One address, your real balance, and Send and Receive a tap away. Post-quantum signing happens on your device, and the technical details stay out of your way until you want them.</p>
        <ul className="showcase-points">
          <li>Create a wallet in seconds, with an encrypted backup you control</li>
          <li>Vault activates automatically on your first deposit</li>
          <li>Network fees handled for you</li>
        </ul>
        <Button asChild><a href="/wallet">Launch Wallet</a></Button>
        <div className="platforms" aria-label="Available on">
          <p>Available on</p>
          <ul>
            <li><a href="/wallet"><Globe size={18} aria-hidden="true" /><span><strong>Browser</strong><small>Available now</small></span></a></li>
            <li><a href={seekerStore.path} onClick={(event) => {
              if (!/Android/i.test(navigator.userAgent) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              window.location.href = seekerStore.deepLink;
            }}><Smartphone size={18} aria-hidden="true" /><span><strong>Solana dApp Store</strong><small>Available on Seeker</small></span></a></li>
            <li aria-disabled="true"><span className="platform-off"><GooglePlayMark /><span><strong>Google Play</strong><small>Coming soon</small></span></span></li>
            <li aria-disabled="true"><span className="platform-off"><AppleMark /><span><strong>App Store</strong><small>Coming soon</small></span></span></li>
          </ul>
        </div>
      </div>
      <div className="showcase-stage" aria-label="Falqon Wallet screens">
        {PHONES.map((phone) => <figure key={phone.src} className={`phone phone-${phone.position} reveal`}>
          <div className="phone-float">
            <div className="phone-frame">
              <span className="phone-island" aria-hidden="true" />
              <img src={phone.src} width={1170} height={2532} alt={phone.alt} loading="lazy" decoding="async" />
            </div>
          </div>
        </figure>)}
      </div>
    </div>
  </section>;
}
