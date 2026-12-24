"""Protocol tests without Harbor, Docker, credentials or Codex."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

sys.modules["harbor.agents.base"] = SimpleNamespace(BaseAgent=object)
from isolated_codex import IsolatedCodex


class AdapterTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.agent = IsolatedCodex()
        self.agent.logs_dir = Path(tmp.name)
        self.agent.model_name = "openai/gpt-6.1-terra"
        # Harbor represents empty stdout in an otherwise successful call with None.
        self.env = SimpleNamespace(
            exec=AsyncMock(return_value=SimpleNamespace(stdout=None, stderr=None, return_code=0))
        )
        self.proc = Mock(returncode=0, wait=AsyncMock())
        self.proc.stdin.drain = AsyncMock()
        self.settings = {
            "thread": {"id": "test"},
            "isolatedDynamicTools": True,
            "model": "gpt-6.1-terra",
            "reasoningEffort": "high",
            "serviceTier": "priority",
            "instructionSources": [],
        }

    async def invoke(self, *messages):
        replies = [
            {"id": 1, "result": {}},
            {"id": 2, "result": self.settings},
            {"id": 3, "result": {}},
            *messages,
        ]
        self.proc.stdout.readline = AsyncMock(side_effect=[json.dumps(m).encode() for m in replies])
        with patch("asyncio.create_subprocess_exec", return_value=self.proc):
            await self.agent.run("Inspect this project", self.env, None)

    def requests(self):
        return [json.loads(c.args[0]) for c in self.proc.stdin.write.call_args_list]

    async def test_empty_baseline_and_nonroot_shell(self):
        await self.invoke(
            {
                "id": 7,
                "method": "item/tool/call",
                "params": {"tool": "shell", "arguments": {"command": "pwd"}},
            },
            {"method": "item/completed", "params": {"item": {"type": "agentMessage", "text": "done"}}},
            {"method": "turn/completed", "params": {"turn": {"status": "completed"}}},
        )
        thread = self.requests()[2]["params"]
        self.assertNotIn("amp-delegation", thread["developerInstructions"])
        self.assertEqual(thread["environments"], [])
        self.assertEqual([tool["name"] for tool in thread["dynamicTools"]], ["shell"])
        self.assertEqual(self.env.exec.await_args_list[1].kwargs["user"], "node")
        self.assertEqual((self.agent.logs_dir / "answer.txt").read_text(), "done")

    async def test_refuse_unconfirmed_isolation_before_turn(self):
        self.settings["isolatedDynamicTools"] = False
        with self.assertRaisesRegex(RuntimeError, "isolation"):
            await self.invoke()
        self.assertNotIn("turn/start", [msg.get("method") for msg in self.requests()])

    async def test_refuse_unexpected_tool(self):
        with self.assertRaisesRegex(RuntimeError, "Unexpected tool"):
            await self.invoke({"id": 4, "method": "item/tool/call", "params": {"tool": "other"}})
        self.env.exec.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
