import type { ReactNode } from "react";
import { Icon } from "../../components/Icon";

// The company site the header and footer point to. Privacy and Legal notice are
// its pages, not the hub's: the hub has no legal text of its own.
const COMPANY = "https://www.scheidt-bachmann.de/en/";
const PRIVACY = "https://www.scheidt-bachmann.de/en/data-privacy";
const LEGAL = "https://www.scheidt-bachmann.de/en/imprint";

/** The header and footer every signed-out page shares (sign-in, activation). */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="auth-root">
      <header className="auth-header">
        <img src="/sb-logo.svg" alt="Scheidt &amp; Bachmann" className="brand-wordmark auth-header-logo" />
        <a href={COMPANY} target="_blank" rel="noopener noreferrer" className="auth-header-link">
          Company website <Icon name="externalLink" size={14} />
        </a>
      </header>
      {children}
      <footer className="auth-footer">
        {/* The year is read when the page is drawn, so it turns over on its own. */}
        <span>© {new Date().getFullYear()} Scheidt &amp; Bachmann</span>
        <nav aria-label="Legal" className="auth-footer-links">
          <a href={PRIVACY} target="_blank" rel="noopener noreferrer">Privacy</a>
          <a href={LEGAL} target="_blank" rel="noopener noreferrer">Legal notice</a>
        </nav>
      </footer>
    </div>
  );
}
