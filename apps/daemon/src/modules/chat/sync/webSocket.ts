/** Node also sends headers with a socket, which the types of a browser leave out. */
export function openWebSocket(url: string, headers: Readonly<Record<string, string>>): WebSocket {
  return Reflect.construct(WebSocket, [url, { headers }]);
}
