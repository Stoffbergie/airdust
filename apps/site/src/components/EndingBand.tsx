import { DownloadLink } from "./DownloadLink.tsx";

export function EndingBand() {
  return (
    <section className="end" id="download">
      <div className="wrap">
        <h2>Let the dust settle.</h2>
        <p className="lead">Open one window. See who needs you. Get on with your day.</p>
        <DownloadLink />
      </div>
      <canvas id="horizon" aria-hidden="true" />
    </section>
  );
}
