"""Ollama gate (docs/security.md §10d): Ollama keeps listening on 127.0.0.1 only; this lets only the allowed
Tailscale peers (the Pi 4) through to it. Ollama has no password, so every other peer is closed at once.

    pythonw ollama_gate.py <PC tailscale IP> <allowed IP> [<allowed IP> ...]

Stdlib only. Runs from the user's Startup folder, no admin: the Tailscale-In firewall rule already lets the tailnet in.
"""
import asyncio
import errno
import logging
import logging.handlers
import os
import sys

PORT = 11434
UPSTREAM = ("127.0.0.1", PORT)
RETRY_S = 10
IN_USE = {errno.EADDRINUSE, 10048}  # 10048: WSAEADDRINUSE, a second copy is already running
log = logging.getLogger("ollama-gate")


def allowed(peer, allow):
    return bool(peer) and peer[0] in allow


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
        if writer.can_write_eof():
            writer.write_eof()
    except OSError:
        writer.close()


def handler(allow, upstream):
    async def handle(reader, writer):
        peer = writer.get_extra_info("peername")
        if not allowed(peer, allow):
            log.warning("refused %s", peer[0] if peer else "?")
            writer.close()
            return
        try:
            up_reader, up_writer = await asyncio.open_connection(*upstream)
        except OSError as e:
            log.warning("ollama not reachable at %s:%s: %s", *upstream, e)
            writer.close()
            return
        try:
            await asyncio.gather(pipe(reader, up_writer), pipe(up_reader, writer))
        finally:
            up_writer.close()
            writer.close()

    return handle


async def listen(host, allow, port=PORT, upstream=UPSTREAM, retry_s=RETRY_S):
    """Bind, retrying while the Tailscale address is not up yet (boot). Exits if another copy holds the port."""
    while True:
        try:
            server = await asyncio.start_server(handler(set(allow), upstream), host, port)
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
    # shortcut: bound once; if Tailscale ever drops and re-adds the address, restart the gate (log in again)
    server = await listen(host, allow)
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
