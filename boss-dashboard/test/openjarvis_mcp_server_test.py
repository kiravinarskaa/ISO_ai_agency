import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

SERVER = Path(__file__).resolve().parents[1] / "openjarvis_mcp_server.py"


class OpenJarvisCustomerToolsTest(unittest.TestCase):
    def test_prepare_task_forwards_retry_execution_mode_and_parent(self):
        received = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                received.append(json.loads(self.rfile.read(length).decode()))
                body = json.dumps({"proposalId": "proposal-test"}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            env = dict(os.environ)
            env["OPENJARVIS_TOOL_TOKEN"] = "test-token"
            env["OPENJARVIS_DASHBOARD_BASE"] = f"http://127.0.0.1:{server.server_port}/internal/openjarvis"
            arguments = {
                "conversation_id": "11111111-1111-4111-8111-111111111111",
                "turn_id": "22222222-2222-4222-8222-222222222222",
                "title": "Retry staged intake",
                "description": "Retry the confirmed staged email workflow.",
                "employee_id": "client-manager",
                "priority": "Normal",
                "project_id": "INTAKE-1234567890abcdef12345678",
                "execution_mode": "email-intake-eight-agent-retry",
                "retry_of_task_id": "33333333-3333-4333-8333-333333333333",
            }
            messages = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "prepare_task", "arguments": arguments}},
            ]
            result = subprocess.run(
                [sys.executable, str(SERVER)],
                input="\\n".join(json.dumps(message) for message in messages) + "\\n",
                capture_output=True,
                text=True,
                timeout=5,
                check=True,
                env=env,
            )
            replies = [json.loads(line) for line in result.stdout.splitlines()]
            self.assertEqual(len(replies), 2)
            self.assertFalse(replies[1]["result"]["isError"])
            self.assertEqual(received[0]["executionMode"], "email-intake-eight-agent-retry")
            self.assertEqual(received[0]["retryOfTaskId"], "33333333-3333-4333-8333-333333333333")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_mcp_lists_customer_email_tools_and_bounded_fields(self):
        messages = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        ]
        env = dict(os.environ)
        env.pop("OPENJARVIS_TOOL_TOKEN", None)
        result = subprocess.run(
            [sys.executable, str(SERVER)],
            input="\n".join(json.dumps(message) for message in messages) + "\n",
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
            env=env,
        )
        replies = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(len(replies), 2)
        tools = {tool["name"]: tool for tool in replies[1]["result"]["tools"]}
        self.assertIn("get_latest_customer_inquiry", tools)
        retry = tools["prepare_task"]
        self.assertIn("email-intake-eight-agent-retry", retry["inputSchema"]["properties"]["execution_mode"]["enum"])
        self.assertIn("retry_of_task_id", retry["inputSchema"]["properties"])
        self.assertIn("blocked parent task ID", retry["description"])
        self.assertIn("send_customer_clarification", tools)
        schema = tools["send_customer_clarification"]["inputSchema"]
        self.assertEqual(schema["properties"]["missing_information"]["maxItems"], 4)
        self.assertEqual(schema["properties"]["missing_information"]["items"]["enum"], [
            "objective", "proposed scope", "operating locations", "source-backed client information",
        ])
        description = tools["send_customer_clarification"]["description"]
        self.assertIn("all", description)
        self.assertIn("without another question", description)
        self.assertIn("too much", description)
        self.assertIn("without another question", description)
        self.assertIn("After a confirmed send", description)
        self.assertIn("awaiting the customer’s reply", description)
        self.assertIn("Council will review it", description)
        self.assertIn("If blocked or failed, state that it was not sent", description)


if __name__ == "__main__":
    unittest.main()
