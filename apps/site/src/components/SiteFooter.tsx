import { ISSUES_URL, RELEASES_URL, REPO_URL } from "../data/links.ts";

export function SiteFooter() {
  return (
    <footer className="wrap foot">
      <span>Airdust, for Mac</span>
      <nav aria-label="More">
        <a href="#privacy">Privacy</a>
        <a href={ISSUES_URL}>Help on GitHub</a>
        <a href={RELEASES_URL}>Releases</a>
        <a href={REPO_URL}>Code</a>
      </nav>
    </footer>
  );
}
