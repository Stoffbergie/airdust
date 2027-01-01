const SHAREPOINT_HOST = /^[a-z0-9-]+\.sharepoint\.com$/;
const FILE_PATH = /^\/_api\/v2\.0\/shares\/u![\w-]+\/driveItem\//;

/** Whether this is a host of SharePoint itself, where one company keeps its files. */
export function isSharePointHost(host: string): boolean {
  return SHAREPOINT_HOST.test(host);
}

/** Where SharePoint hands out the file behind a link in a message, and a picture or PDF of it. */
export function toSharePointPlaces(
  webUrl: string,
): { readonly whole: string; readonly picture: string; readonly pdf: string } | undefined {
  const link = URL.parse(webUrl);
  if (link?.protocol !== "https:" || !isSharePointHost(link.host)) return undefined;
  const share = `u!${Buffer.from(link.href).toString("base64url")}`;
  const file = `https://${link.host}/_api/v2.0/shares/${share}/driveItem`;
  return {
    whole: `${file}/content`,
    picture: `${file}/thumbnails/0/c960x960/content`,
    pdf: `${file}/content?format=pdf`,
  };
}

/** Whether this is an address `toSharePointPlaces` made. */
export function isSharePointFile(url: string): boolean {
  const { protocol, host = "", pathname = "" } = URL.parse(url) ?? {};
  return protocol === "https:" && isSharePointHost(host) && FILE_PATH.test(pathname);
}
