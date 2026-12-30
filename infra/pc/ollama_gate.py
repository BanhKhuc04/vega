"""Ollama gate (docs/security.md §10d): Ollama keeps listening on 127.0.0.1 only; this lets only the allowed
Tailscale peers (the Pi 4) through to it. Ollama has no password, so every other peer is closed at once.

    pythonw ollama_gate.py <PC tailscale IP> <allowed IP> [<allowed IP> ...]

Each connection carries one HTTP request (security review L6): only chat and a few read-only calls (ROUTES, never pull,
delete, create, push, copy), a body up to MAX_BODY, and, when gate.token sits beside this file, `Authorization: Bearer
<token>` (the brain's LLM_<NAME>_API_KEY). The token is not passed on; Ollama gets `Connection: close`, so a second request on
the same connection never reaches it unchecked.

Stdlib only. Runs as the Scheduled Task "VEGA Ollama gate" (install-ollama-gate.ps1: at sign-in, restarted when it dies), no
admin: the Tailscale-In firewall rule already lets the tailnet in.
"""
import asyncio
import errno
import hmac
import logging
import logging.handlers
import os
import sys

PORT = 11434
UPSTREAM = ("127.0.0.1", PORT)
RETRY_S = 10
IN_USE = {errno.EADDRINUSE, 10048}  # 10048: WSAEADDRINUSE, a second copy is already running
TOKEN_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gate.token")
ROUTES = {
    ("POST", "/api/chat"),
    ("POST", "/v1/chat/completions"),
    ("GET", "/api/ps"),
    ("GET", "/api/tags"),
    ("GET", "/api/version"),
    ("GET", "/v1/models"),  # the brain's "is the PC's AI up" probe (llm.ts Reachability): refused = no private answers at all
}
MAX_HEAD = 16 * 1024
MAX_BODY = 8 * 1024 * 1024  # a chat with a few camera photos in base64
HEAD_TIMEOUT_S = 10
BODY_TIMEOUT_S = 60
DROP = {"connection", "keep-alive", "proxy-connection", "authorization"}
REASON = {400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 413: "Content Too Large"}
log = logging.getLogger("ollama-gate")


def allowed(peer, allow):
    return bool(peer) and peer[0] in allow


def load_token(path=TOKEN_FILE):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip() or None
    except OSError:
        return None


def vet(head, token):
    """One request head (bytes up to and with the blank line) -> (refusal status or None, body length, head for Ollama)."""
    try:
        lines = head.decode("latin-1").split("\r\n")
        method, target, version = lines[0].split(" ")
    except ValueError:
        return 400, 0, b""
    if (method, target) not in ROUTES or not version.startswith("HTTP/1."):
        return 403, 0, b""
    headers = []
    for line in lines[1:]:
        if not line:
            continue
        name, sep, value = line.partition(":")
        if not sep or name != name.strip():
            return 400, 0, b""
        headers.append((name.lower(), value.strip(), line))
    if any(n == "transfer-encoding" for n, _, _ in headers):
        return 400, 0, b""  # a chunked body has no length to check, and two framings is how requests get smuggled
    lengths = {v for n, v, _ in headers if n == "content-length"}
    if len(lengths) > 1 or not all(v.isdigit() for v in lengths):
        return 400, 0, b""
    size = int(next(iter(lengths), "0"))
    if size > MAX_BODY:
        return 413, 0, b""
    if token is not None:
        auth = [v for n, v, _ in headers if n == "authorization"]
        if len(auth) != 1 or not hmac.compare_digest(auth[0].encode(), f"Bearer {token}".encode()):
            return 401, 0, b""
    kept = [line for n, _, line in headers if n not in DROP]
    return None, size, "\r\n".join([lines[0], *kept, "Connection: close", "", ""]).encode("latin-1")


async def refuse(writer, status):
    writer.write(f"HTTP/1.1 {status} {REASON[status]}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".encode())
    try:
        await writer.drain()
    except OSError:
        pass
    writer.close()


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
        if writer.can_write_eof():
            writer.write_eof()
    except OSError:
        writer.close()


async def hung_up(reader):
    """Returns once the caller is gone; anything more it sends is thrown away (one request per connection)."""
    try:
        while await reader.read(65536):
            pass
    except OSError:
        pass


def handler(allow, upstream, token=None):
    async def handle(reader, writer):
        peer = writer.get_extra_info("peername")
        if not allowed(peer, allow):
            log.warning("refused %s", peer[0] if peer else "?")
            writer.close()
            return
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), HEAD_TIMEOUT_S)
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, OSError):
            return await refuse(writer, 400)
        status, size, forward = vet(head, token)
        if status:
            log.warning("refused %s: %s %s", peer[0], status, head_line(head))
            return await refuse(writer, status)
        try:
            body = await asyncio.wait_for(reader.readexactly(size), BODY_TIMEOUT_S)
        except (asyncio.IncompleteReadError, asyncio.TimeoutError, OSError):
            return await refuse(writer, 400)
        try:
            up_reader, up_writer = await asyncio.open_connection(*upstream)
        except OSError as e:
            log.warning("ollama not reachable at %s:%s: %s", *upstream, e)
            writer.close()
            return
        try:
            up_writer.write(forward + body)
            await up_writer.drain()
            # the brain that hangs up does not want the answer any more: Ollama stops writing it when this closes
            both = [asyncio.ensure_future(pipe(up_reader, writer)), asyncio.ensure_future(hung_up(reader))]
            try:
                await asyncio.wait(both, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for t in both:
                    t.cancel()
                await asyncio.gather(*both, return_exceptions=True)
        except OSError:
            pass
        finally:
            up_writer.close()
            writer.close()

    return handle


def head_line(head):
    return head.split(b"\r\n", 1)[0].decode("latin-1")[:80]


async def listen(host, allow, port=PORT, upstream=UPSTREAM, retry_s=RETRY_S, token=None):
    """Bind, retrying while the Tailscale address is not up yet (boot). Exits if another copy holds the port."""
    while True:
        try:
            server = await asyncio.start_server(handler(set(allow), upstream, token), host, port, limit=MAX_HEAD)
        except OSError as e:
            if e.errno in IN_USE:
                log.error("%s:%s already in use (gate already running?), exiting", host, port)
                raise SystemExit(1)
            log.warning("cannot listen on %s:%s yet (%s), retry in %ss", host, port, e, retry_s)
            await asyncio.sleep(retry_s)
            continue
        log.info("listening on %s:%s, letting in %s", host, port, " ".join(sorted(allow)))
        return server


async def main(host, allow):
    token = load_token()
    if token is None:
        log.warning("no %s: anyone allowed by IP may call the allowed paths", os.path.basename(TOKEN_FILE))
    # shortcut: bound once; if Tailscale ever drops and re-adds the address, restart the gate (log in again)
    server = await listen(host, allow, token=token)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    if sys.stderr is None:  # pythonw: no console, log beside the script
        out = logging.handlers.RotatingFileHandler(
            os.path.join(os.path.dirname(os.path.abspath(__file__)), "ollama-gate.log"),
            maxBytes=1_000_000, backupCount=1, encoding="utf-8")
    else:
        out = logging.StreamHandler()
    logging.basicConfig(level=logging.INFO, handlers=[out], format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(main(sys.argv[1], sys.argv[2:]))
