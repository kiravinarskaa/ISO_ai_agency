import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import openjarvis_mcp_server as server


class OpenJarvisMcpServerTests(unittest.TestCase):
    def test_initialize_negotiates_supported_protocol(self):
        result = server.handle({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26"},
        })
        self.assertEqual(result["result"]["protocolVersion"], "2025-03-26")
        self.assertEqual(result["result"]["serverInfo"]["name"], "iso-ai-agency-dashboard")

    def test_tools_list_is_limited_to_dashboard_capabilities(self):
        result = server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = [tool["name"] for tool in result["result"]["tools"]]
        self.assertEqual(names, [
            "get_team_status", "get_worker_health", "get_project_records", "prepare_task",
        ])
        self.assertNotIn("get_worker_logs", names)

    def test_dashboard_calls_fail_closed_without_token(self):
        old = server.TOKEN
        try:
            server.TOKEN = ""
            result = server.handle({
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": "get_team_status", "arguments": {}},
            })
        finally:
            server.TOKEN = old
        self.assertTrue(result["result"]["isError"])
        self.assertIn("authentication is not configured", result["result"]["content"][0]["text"])

    def test_worker_health_reports_reachability(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): return False
        with patch.object(server.urllib.request, "urlopen", return_value=Response()):
            self.assertEqual(server.call("get_worker_health", {}), {"ok": True, "http_status": 200})

    def test_worker_health_hides_transport_details(self):
        with patch.object(server.urllib.request, "urlopen", side_effect=OSError("private detail")):
            self.assertEqual(server.call("get_worker_health", {}), {
                "ok": False, "http_status": None, "detail": "unreachable",
            })


if __name__ == "__main__":
    unittest.main()
