import { SiteLayout } from "../components/SiteLayout.tsx";

export function NotFoundPage() {
  return (
    <SiteLayout
      title="Not found · Airdust"
      description="This page could not be found on airdust.stoff.dev."
    >
      <main className="shell">
        <a className="wordmark" href="/">
          <img src="/images/logo.svg" alt="" width={32} height={32} />
          Airdust
        </a>
        <h1>
          This page
          <br />
          is dust.
        </h1>
        <p>There is nothing at this address. The rest is still here.</p>
        <a className="back-home" href="/">
          Back to Airdust
        </a>
      </main>
    </SiteLayout>
  );
}
