import asyncio
import unittest

from ollama_gate import allowed, listen


async def echo(reader, writer):
    while data := await reader.read(1024):
        writer.write(data)
        await writer.drain()
    writer.close()


class GateTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.upstream = await asyncio.start_server(echo, "127.0.0.1", 0)
        self.up_port = self.upstream.sockets[0].getsockname()[1]

    async def asyncTearDown(self):
        self.upstream.close()
        await self.upstream.wait_closed()

    async def gate(self, allow):
        server = await listen("127.0.0.1", allow, port=0, upstream=("127.0.0.1", self.up_port))
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        return server.sockets[0].getsockname()[1]

    async def test_allowed_peer_reaches_ollama(self):
        port = await self.gate({"127.0.0.1"})
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(b"GET /v1/models")
        await writer.drain()
        self.assertEqual(await asyncio.wait_for(reader.readexactly(14), 2), b"GET /v1/models")
        writer.close()

    async def test_other_peer_is_closed_at_once(self):
        port = await self.gate({"100.87.86.18"})
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(b"GET /v1/models")
        try:
            got = await asyncio.wait_for(reader.read(100), 2)
        except ConnectionError:
            got = b""
        self.assertEqual(got, b"")  # closed, nothing from upstream
        writer.close()

    def test_allowed(self):
        self.assertTrue(allowed(("100.87.86.18", 5000), {"100.87.86.18"}))
        self.assertFalse(allowed(("100.87.86.19", 5000), {"100.87.86.18"}))
        self.assertFalse(allowed(("192.168.0.243", 5000), {"100.87.86.18"}))
        self.assertFalse(allowed(None, {"100.87.86.18"}))


if __name__ == "__main__":
    unittest.main()
