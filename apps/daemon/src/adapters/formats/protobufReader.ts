/** One field of a protobuf message. `bytes` is empty for numbers and `value` is 0 for bytes. */
export interface ProtobufField {
  readonly field: number;
  readonly value: number;
  readonly bytes: Uint8Array;
}

const EMPTY_BYTES = new Uint8Array(0);
const MAX_VARINT_BYTES = 10;

function readVarint(
  buf: Uint8Array,
  start: number,
): { readonly value: number; readonly next: number } {
  let value = 0;
  for (let i = 0; i < MAX_VARINT_BYTES; i += 1) {
    const byte = buf[start + i];
    if (byte === undefined) return { value, next: buf.length };
    value += (byte & 0x7f) * 2 ** (7 * i);
    if ((byte & 0x80) === 0) return { value, next: start + i + 1 };
  }
  return { value, next: start + MAX_VARINT_BYTES };
}

/** Splits a protobuf message into its fields, stopping at the first one it cannot read. */
export function readProtobufFields(buf: Uint8Array): Array<ProtobufField> {
  const fields: Array<ProtobufField> = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    const field = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;
    if (wireType === 0) {
      const number = readVarint(buf, tag.next);
      fields.push({ field, value: number.value, bytes: EMPTY_BYTES });
      pos = number.next;
    } else if (wireType === 2) {
      const length = readVarint(buf, tag.next);
      const bytes = buf.subarray(length.next, length.next + length.value);
      fields.push({ field, value: 0, bytes });
      pos = length.next + length.value;
    } else if (wireType === 1 || wireType === 5) {
      pos = tag.next + (wireType === 1 ? 8 : 4);
    } else {
      return fields;
    }
  }
  return fields;
}

/** Returns the first nested message at a path of field numbers, or an empty one. */
export function readNestedMessage(buf: Uint8Array, ...path: ReadonlyArray<number>): Uint8Array {
  let current = buf;
  for (const step of path) {
    current =
      readProtobufFields(current).find((entry) => entry.field === step)?.bytes ?? EMPTY_BYTES;
  }
  return current;
}

/** Decodes a protobuf string field. */
export function decodeProtobufText(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
}
