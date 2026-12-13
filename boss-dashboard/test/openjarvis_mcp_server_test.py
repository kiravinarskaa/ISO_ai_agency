import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

SERVER = Path(__file__).resolve().parents[1] / "openjarvis_mcp_server.py"


class OpenJarvisCustomerToolsTest(unittest.TestCase):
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
