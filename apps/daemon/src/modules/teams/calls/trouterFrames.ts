// @effect-diagnostics nodeBuiltinImport:off
import * as NodeZlib from "node:zlib";

import { asRecord, asString } from "../../../formats/jsonValue.ts";

/** Something Teams sends over the open connection, as if it posted it to one of our addresses. */
export interface TrouterRequest {
  readonly id: number;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}

function unzip(text: string): string {
  return NodeZlib.gunzipSync(Buffer.from(text, "base64")).toString("utf8");
}

function readBody(text: string, isZipped: boolean): Record<string, unknown> {
  if (text === "") return {};
  const body = asRecord(JSON.parse(isZipped ? unzip(text) : text));
  const zipped = asString(body["cp"]);
  const packed = asString(body["gp"]);
  if (zipped !== "") return asRecord(JSON.parse(unzip(zipped)));
  if (packed !== "") return asRecord(JSON.parse(Buffer.from(packed, "base64").toString("utf8")));
  return body;
}

function parseRequest(frame: string): TrouterRequest {
  const parsed = asRecord(JSON.parse(frame.replace(/^3:[^:]*:[^:]*:/, "")));
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(asRecord(parsed["headers"]))) {
    headers[name.toLowerCase()] = asString(value);
  }
  const isZipped = headers["x-microsoft-skype-content-encoding"]?.toLowerCase() === "gzip";
  return {
    id: Number(parsed["id"]),
    url: asString(parsed["url"]),
    headers,
    body: readBody(asString(parsed["body"]), isZipped),
  };
}

/**
 * Reads one `3:::` frame, or nothing when it is not about a call. The headers come back with small
 * letters.
 */
export function readTrouterRequest(frame: string): TrouterRequest | undefined {
  try {
    return parseRequest(frame);
  } catch {
    return undefined;
  }
}

/** Says a request arrived, without which Teams sends it again. */
export function writeTrouterReceipt({ id, headers }: TrouterRequest): string {
  const { "ms-cv": trace = "", "trouter-request": request = "" } = headers;
  return `3:::${JSON.stringify({
    id,
    status: 200,
    headers: {
      ...(trace === "" ? {} : { "MS-CV": `${trace}.0` }),
      ...(request === "" ? {} : { "trouter-request": request }),
      "trouter-client": JSON.stringify({ cd: 0 }),
    },
    body: "",
  })}`;
}
