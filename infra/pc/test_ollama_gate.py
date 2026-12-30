import asyncio
import unittest

from ollama_gate import MAX_BODY, allowed, listen, vet

TOKEN = "t0ken-for-tests"
CHAT = b'{"model":"m","messages":[]}'


def request(method="POST", path="/v1/chat/completions", body=CHAT, auth=TOKEN, extra=b""):
    head = f"{method} {path} HTTP/1.1\r\nHost: 100.64.0.10:11434\r\nconnection: keep-alive\r\ncontent-type: application/json\r\n"
    if auth:
        head += f"authorization: Bearer {auth}\r\n"
    if body:
        head += f"content-length: {len(body)}\r\n"
    return head.encode() + extra + b"\r\n" + body


class Upstream:
    """A fake Ollama: records every byte it gets for one request, answers, then catches anything sent after it."""

    def __init__(self):
        self.got = []

    async def handle(self, reader, writer):
        head = await reader.readuntil(b"\r\n\r\n")
        size = next((int(line.split(b":")[1]) for line in head.split(b"\r\n") if line.lower().startswith(b"content-length:")), 0)
        body = await reader.readexactly(size)
        writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
        await writer.drain()
        try:
            extra = await asyncio.wait_for(reader.read(1000), 0.3)
        except asyncio.TimeoutError:
            extra = b""
        self.got.append((head, body, extra))
        writer.close()


class GateTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.up = Upstream()
        self.upstream = await asyncio.start_server(self.up.handle, "127.0.0.1", 0)
        self.up_port = self.upstream.sockets[0].getsockname()[1]

    async def asyncTearDown(self):
        self.upstream.close()
        await self.upstream.wait_closed()

    async def gate(self, allow=("127.0.0.1",), token=TOKEN):
        server = await listen("127.0.0.1", set(allow), port=0, upstream=("127.0.0.1", self.up_port), token=token)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        return server.sockets[0].getsockname()[1]

    async def send(self, port, data, wait=False):
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(data)
        await writer.drain()
        try:
            got = await asyncio.wait_for(reader.read(), 2)
        except ConnectionError:
            got = b""
        writer.close()
        if wait:
            await asyncio.sleep(0.4)  # let the fake Ollama record what it caught
        return got

    async def test_chat_reaches_ollama_without_the_token_and_closes_after(self):
        port = await self.gate()
        got = await self.send(port, request(), wait=True)
        self.assertTrue(got.startswith(b"HTTP/1.1 200 OK"))
        self.assertTrue(got.endswith(b"ok"))
        [(head, body, _)] = self.up.got
        self.assertTrue(head.startswith(b"POST /v1/chat/completions HTTP/1.1\r\n"))
        self.assertNotIn(TOKEN.encode(), head)
        self.assertNotIn(b"keep-alive", head)
        self.assertIn(b"Connection: close\r\n", head)
        self.assertEqual(body, CHAT)

    async def test_ollama_hears_that_the_caller_hung_up(self):
        started, gone = asyncio.Event(), asyncio.Event()

        async def slow(reader, writer):
            await reader.readuntil(b"\r\n\r\n")
            await reader.readexactly(len(CHAT))
            started.set()
            await reader.read()  # nothing until the gate closes
            gone.set()
            writer.close()

        up = await asyncio.start_server(slow, "127.0.0.1", 0)
        self.addCleanup(up.close)
        server = await listen("127.0.0.1", {"127.0.0.1"}, port=0, upstream=("127.0.0.1", up.sockets[0].getsockname()[1]), token=TOKEN)
        self.addCleanup(server.close)
        _, writer = await asyncio.open_connection("127.0.0.1", server.sockets[0].getsockname()[1])
        writer.write(request())
        await asyncio.wait_for(started.wait(), 2)
        self.assertFalse(gone.is_set())
        writer.close()
        await asyncio.wait_for(gone.wait(), 2)

    async def test_read_only_calls_pass(self):
        port = await self.gate()
        for path in ("/api/tags", "/api/ps", "/api/version", "/v1/models"):
            self.assertTrue((await self.send(port, request("GET", path, body=b""))).startswith(b"HTTP/1.1 200"), path)
        self.assertTrue((await self.send(port, request(path="/api/chat"))).startswith(b"HTTP/1.1 200"))

    async def test_pull_delete_create_and_odd_methods_are_refused(self):
        port = await self.gate()
        for method, path in [("POST", "/api/pull"), ("DELETE", "/api/delete"), ("POST", "/api/create"), ("POST", "/api/push"),
                             ("POST", "/api/copy"), ("DELETE", "/v1/models"), ("GET", "/api/chat"), ("POST", "/api/chat/../delete"), ("POST", "/api/chat?x=1"),
                             ("GET", "/")]:
            got = await self.send(port, request(method, path))
            self.assertTrue(got.startswith(b"HTTP/1.1 403"), f"{method} {path}: {got[:40]!r}")
        self.assertEqual(self.up.got, [])

    async def test_wrong_or_missing_token_is_refused(self):
        port = await self.gate()
        for auth in ("wrong", None):
            self.assertTrue((await self.send(port, request(auth=auth))).startswith(b"HTTP/1.1 401"))
        self.assertTrue((await self.send(port, request(extra=f"Authorization: Bearer {TOKEN}\r\n".encode()))).startswith(b"HTTP/1.1 401"))  # two
        self.assertEqual(self.up.got, [])

    async def test_no_token_file_still_filters_paths(self):
        port = await self.gate(token=None)
        self.assertTrue((await self.send(port, request(auth=None))).startswith(b"HTTP/1.1 200"))
        self.assertTrue((await self.send(port, request(path="/api/pull", auth=None))).startswith(b"HTTP/1.1 403"))

    async def test_too_big_chunked_or_malformed_is_refused(self):
        port = await self.gate()
        big = request(body=b"").replace(b"\r\n\r\n", f"\r\ncontent-length: {MAX_BODY + 1}\r\n\r\n".encode())
        self.assertTrue((await self.send(port, big)).startswith(b"HTTP/1.1 413"))
        self.assertTrue((await self.send(port, request(extra=b"Transfer-Encoding: chunked\r\n"))).startswith(b"HTTP/1.1 400"))
        self.assertTrue((await self.send(port, request(extra=b"Content-Length: 99\r\n"))).startswith(b"HTTP/1.1 400"))  # two lengths
        self.assertTrue((await self.send(port, b"garbage\r\n\r\n")).startswith(b"HTTP/1.1 400"))
        self.assertTrue((await self.send(port, b"POST /api/chat HTTP/1.1\r\n" + b"x: " + b"a" * 20000)).startswith(b"HTTP/1.1 400"))  # head too long
        self.assertEqual(self.up.got, [])

    async def test_a_second_request_on_the_same_connection_never_reaches_ollama(self):
        port = await self.gate()
        await self.send(port, request() + request("POST", "/api/delete", body=b'{"model":"m"}'), wait=True)
        [(_, _, extra)] = self.up.got
        self.assertEqual(extra, b"")

    async def test_other_peer_is_closed_at_once(self):
        port = await self.gate(allow={"100.64.0.10"})
        self.assertEqual(await self.send(port, request()), b"")  # closed, nothing from upstream
        self.assertEqual(self.up.got, [])

    def test_allowed(self):
        self.assertTrue(allowed(("100.64.0.10", 5000), {"100.64.0.10"}))
        self.assertFalse(allowed(("100.64.0.11", 5000), {"100.64.0.10"}))
        self.assertFalse(allowed(("192.0.2.10", 5000), {"100.64.0.10"}))
        self.assertFalse(allowed(None, {"100.64.0.10"}))

    def test_vet_keeps_other_headers(self):
        status, size, head = vet(request(), TOKEN)
        self.assertEqual((status, size), (None, len(CHAT)))
        self.assertIn(b"content-type: application/json\r\n", head)
        self.assertTrue(head.endswith(b"Connection: close\r\n\r\n"))


if __name__ == "__main__":
    unittest.main()
