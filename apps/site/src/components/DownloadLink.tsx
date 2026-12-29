import { DOWNLOAD_URL } from "../data/links.ts";

export function DownloadLink() {
  return (
    <>
      <a className="btn get" href={DOWNLOAD_URL}>
        <span className="on-mac">Download for Mac</span>
        <span className="on-phone">Send myself the link</span>
      </a>
      <small className="note">Public code. For Macs with M1 or newer.</small>
    </>
  );
}
