"""Model caller for PRODUCT agents. Same mechanics as the test actors' caller
(Claude Code CLI on the subscription, or a replay), but its own prompt folder,
its own empty working folder, its own model setting and its own log table, so a
product agent and a test actor never share a call or a replay stream."""
from ..actors.llm import ClaudeCodeCaller, ReplayCaller
from ..config import ROOT

AGENT_PROMPTS = ROOT / "prompts" / "agents"


class AgentCLICaller(ClaudeCodeCaller):
    prompts = AGENT_PROMPTS
    table = "agent_calls"
    cwd_name = ".agent_cwd"

    def __init__(self, cfg, store):
        super().__init__(cfg, store)
        self.model = cfg["agents"]["model"]


class AgentReplayCaller(ReplayCaller):
    prompts = AGENT_PROMPTS
    table = "agent_calls"


def make_agent_caller(mode, cfg, store, replay_from=None):
    """Product agents run when the actors are AI ("llm") or replayed; scripted runs
    (the 20-seed suite) use only the plain-code checks."""
    if mode == "llm":
        return AgentCLICaller(cfg, store)
    if mode == "replay":
        return AgentReplayCaller(cfg, store, replay_from)
    return None
