"use client";

import { usePathname } from "next/navigation";

/** On the home page the nav sits on top of the green hero; elsewhere it sits on the page. */
export default function Nav() {
  const home = usePathname() === "/";
  return (
    <nav className={`nav${home ? " nav--over" : ""}`}>
      <a href="/" className="logo">
        myshopai<span>.</span>
      </a>
      <div className="nav-links">
        <a href="/proof">Proof</a>
        {home ? (
          <a className="btn pill-btn yellow small" href="#start">
            Open a store
          </a>
        ) : (
          <span className="pill">Celo mainnet</span>
        )}
      </div>
    </nav>
  );
}
