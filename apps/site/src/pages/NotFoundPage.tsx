import { SiteLayout } from "../components/SiteLayout.tsx";

export function NotFoundPage() {
  return (
    <SiteLayout
      title="Not found · Airdust"
      description="This page could not be found on airdust.stoff.dev."
    >
      <main className="shell">
        <header className="top">
          <a className="wordmark" href="/">
            Airdust
          </a>
        </header>
        <section>
          <h1>Page not found.</h1>
          <p className="lead">
            <a href="/">Return to airdust.stoff.dev</a>
          </p>
        </section>
      </main>
    </SiteLayout>
  );
}
