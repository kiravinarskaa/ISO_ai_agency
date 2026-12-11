import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import openjarvis_worker_logs_mcp as server


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload
    def __enter__(self): return self
    def __exit__(self, *args): return False
    def read(self, limit): return self.payload


class WorkerLogsMcpTests(unittest.TestCase):
    def test_initialize_and_tool_discovery(self):
        result = server.handle({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26"},
        })
        self.assertEqual(result["result"]["protocolVersion"], "2025-03-26")
        tools = server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        self.assertEqual([item["name"] for item in tools["result"]["tools"]], ["get_worker_logs"])

    def test_rejects_invalid_limits_before_network_call(self):
        result = server.handle({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {"name": "get_worker_logs", "arguments": {"limit": 0}},
        })
        self.assertTrue(result["result"]["isError"])
        self.assertIn("integer from 1 to 100", result["result"]["content"][0]["text"])

    def test_reads_only_authenticated_bounded_worker_events(self):
        with tempfile.TemporaryDirectory() as directory:
            token_file = Path(directory) / "token"
            token_file.write_text("t" * 40, encoding="utf-8")
            token_file.chmod(0o600)
            payload = {"events": [{"timestamp": "now", "message": "safe"}], "available": 1}
            request_seen = []
            def open_url(request, timeout):
                request_seen.append((request, timeout))
                return FakeResponse(json.dumps(payload).encode())
            old_path = server.TOKEN_FILE
            try:
                server.TOKEN_FILE = token_file
                with patch.object(server.urllib.request, "urlopen", side_effect=open_url):
                    result = json.loads(server.worker_events(1))
            finally:
                server.TOKEN_FILE = old_path
            self.assertEqual(result["returned"], 1)
            self.assertEqual(result["events"][0]["message"], "safe")
            self.assertEqual(request_seen[0][0].get_header("Authorization"), "Bearer " + "t" * 40)
            self.assertEqual(request_seen[0][1], 8)

    def test_rejects_permissive_token_file(self):
        with tempfile.TemporaryDirectory() as directory:
            token_file = Path(directory) / "token"
            token_file.write_text("t" * 40, encoding="utf-8")
            token_file.chmod(0o644)
            old_path = server.TOKEN_FILE
            try:
                server.TOKEN_FILE = token_file
                with self.assertRaisesRegex(RuntimeError, "mode 0600"):
                    server.worker_events(1)
            finally:
                server.TOKEN_FILE = old_path


if __name__ == "__main__":
    unittest.main()
