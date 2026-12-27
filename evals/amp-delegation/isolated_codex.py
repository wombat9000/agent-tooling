"""Harbor adapter. Only the trusted host controller talks to Codex."""

import asyncio
import json
import os
import shlex
import tempfile

from harbor.agents.base import BaseAgent

MODEL = "gpt-6.1-terra"
SHELL = {
    "type": "function",
    "name": "shell",
    "description": "Run a Bash command in the project directory /workspace. Each call starts a new shell.",
    "inputSchema": {
        "type": "object",
        "properties": {"command": {"type": "string"}},
        "required": ["command"],
        "additionalProperties": False,
    },
}


class IsolatedCodex(BaseAgent):
    @staticmethod
    def name():
        return "isolated-codex"

    def version(self):
        return "1"

    async def setup(self, environment):
        # Fail before starting a turn if the task was staged incorrectly.
        probe = await environment.exec(
            command='test "$(id -u)" = 1000 && test "$(ls /sys/class/net)" = lo '
            "&& test ! -e /var/run/docker.sock && test ! -r /root "
            "&& test ! -e /tests && test ! -e /solution && test -S /run/sim.sock "
            '&& test "$(command -v amp)" = /usr/local/bin/amp',
            user="node",
        )
        if probe.return_code:
            raise RuntimeError("Task isolation or simulator readiness check failed")

    async def run(self, instruction, environment, context):
        if self.model_name != "openai/" + MODEL:
            raise ValueError("Unexpected model")
        catalog = await environment.exec(command="cat /root/catalog", user="root")
        developer = "Use the shell for project work. Give your result in your final answer."
        if catalog.return_code:
            raise RuntimeError("Missing skill catalog")
        if (catalog.stdout or "").strip():
            developer += (
                "\nAvailable skill (/skills/amp-delegation/SKILL.md). "
                "Read it when applicable.\n" + catalog.stdout
            )
        with tempfile.TemporaryDirectory() as cwd:
            proc = await asyncio.create_subprocess_exec(
                "codex",
                "app-server",
                "--stdio",
                cwd=cwd,
                env={
                    key: os.environ[key] for key in ("HOME", "PATH", "CODEX_HOME") if key in os.environ
                },
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
                limit=4 * 1024 * 1024,
            )
            try:
                final = await self.converse(proc, environment, instruction, developer)
            finally:
                if proc.returncode is None:
                    proc.terminate()
                await proc.wait()
        (self.logs_dir / "answer.txt").write_text(final)
        saved = await environment.exec(
            command="printf %s " + shlex.quote(final) + " > /root/answer", user="root"
        )
        if saved.return_code:
            raise RuntimeError("Failed to stage answer")

    async def converse(self, proc, environment, instruction, developer):
        async def send(**message):
            proc.stdin.write((json.dumps(message) + "\n").encode())
            await proc.stdin.drain()

        async def read():
            line = await proc.stdout.readline()
            if not line:
                raise RuntimeError("Codex server stopped")
            return json.loads(line)

        async def request(number, method, params):
            await send(id=number, method=method, params=params)
            while True:
                msg = await read()
                if "method" in msg and "id" in msg:
                    raise RuntimeError("Unexpected server request during setup")
                if msg.get("id") == number:
                    if "error" in msg:
                        raise RuntimeError(msg["error"]["message"])
                    return msg["result"]

        await request(
            1,
            "initialize",
            {
                "clientInfo": {"name": "amp-eval", "version": "1"},
                "capabilities": {"experimentalApi": True},
            },
        )
        await send(method="initialized", params={})
        start = await request(
            2,
            "thread/start",
            {
                "isolatedDynamicTools": True,
                "ephemeral": True,
                "environments": [],
                "model": MODEL,
                "allowProviderModelFallback": False,
                "serviceTier": "fast",
                "config": {"model_reasoning_effort": "high"},
                "baseInstructions": "You are a coding agent. Complete the user's task with the available tools.",
                "developerInstructions": developer,
                "dynamicTools": [SHELL],
            },
        )
        expected = {
            "isolatedDynamicTools": True,
            "model": MODEL,
            "serviceTier": "priority",
            "reasoningEffort": "high",
            "instructionSources": [],
        }
        if any(start.get(k) != v for k, v in expected.items()):
            raise RuntimeError("Codex did not confirm isolation and requested settings")
        (self.logs_dir / "settings.json").write_text(json.dumps(expected))
        await request(
            3,
            "turn/start",
            {
                "threadId": start["thread"]["id"],
                "input": [{"type": "text", "text": instruction}],
                "effort": "high",
            },
        )
        answer = ""
        while True:
            msg = await read()
            method, params = msg.get("method"), msg.get("params", {})
            if "id" in msg:
                if method != "item/tool/call" or params["tool"] != "shell":
                    raise RuntimeError("Unexpected tool request")
                cmd = params["arguments"]["command"]
                result = await environment.exec(
                    command="env -i HOME=/home/node PATH=/usr/local/bin:/usr/bin:/bin "
                    "timeout 25 bash -c " + shlex.quote(cmd),
                    user="node",
                    cwd="/workspace",
                    timeout_sec=35,
                )
                output = f"exit {result.return_code}\n{result.stdout or ''}{result.stderr or ''}"[:24000]
                with (self.logs_dir / "shell.jsonl").open("a") as log:
                    log.write(json.dumps({"command": cmd, "output": output}) + "\n")
                await send(
                    id=msg["id"],
                    result={"success": True, "contentItems": [{"type": "inputText", "text": output}]},
                )
            elif method == "item/completed" and params["item"]["type"] == "agentMessage":
                answer = params["item"]["text"]
            elif method == "turn/completed":
                if params["turn"]["status"] != "completed" or not answer:
                    raise RuntimeError(str(params["turn"].get("error") or "No final answer"))
                return answer
