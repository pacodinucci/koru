from types import SimpleNamespace

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from koru_agent.core import Agent, AgentError
from koru_agent.models import KnowledgeDraft
from koru_agent.privacy import disable_tracing
from koru_agent.providers import DraftService, OpenAIModel
from test_core import Platform, Model, Decision


class FakeChat(BaseChatModel):
    calls: int = 0
    @property
    def _llm_type(self):
        return "fake"
    @property
    def root_client(self):
        return SimpleNamespace(close=lambda: None)
    def bind_tools(self, tools, **kwargs):
        return self
    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        self.calls += 1
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content="", tool_calls=[{
            "name": "KnowledgeDraft", "args": {"title": "Horario propuesto", "content": "Confirmar con administración"}, "id": "call_1",
        }]))])


def test_actual_langmem_draft_extraction_one_call_and_disabled_gate():
    chat = FakeChat()
    provider = SimpleNamespace(chat=lambda model, timeout: chat)
    service = DraftService(provider)
    platform = Platform()
    agent = Agent(platform, Model(Decision(answer="Hola")))
    agent.turn("hola")
    history = list(agent.history)
    drafts = agent.drafts(service)
    assert drafts == [KnowledgeDraft(title="Horario propuesto", content="Confirmar con administración")]
    assert chat.calls == 1 and platform.boots == 2 and platform.calls == [] and agent.history == history
    platform.enabled = False
    with pytest.raises(AgentError):
        agent.drafts(service)
    assert chat.calls == 1 and agent.history == history


def test_openai_configuration_and_no_construction_network(monkeypatch):
    monkeypatch.setenv("OPENAI_BASE_URL", "http://example.invalid")
    chat = OpenAIModel("fake-key-not-real").chat("gpt-4.1-mini", 3)
    try:
        assert chat.max_retries == 0 and chat.request_timeout == 3 and chat.max_tokens == 2400
        assert str(chat.root_client.base_url) == "https://api.openai.com/v1/"
    finally:
        chat.root_client.close()


def test_inherited_tracing_disabled(monkeypatch):
    import os
    for key in ["LANGCHAIN_TRACING_V2", "LANGSMITH_TRACING", "LANGSMITH_API_KEY", "OTEL_EXPORTER_OTLP_ENDPOINT"]:
        monkeypatch.setenv(key, "enabled-test-value")
    disable_tracing()
    assert os.environ["LANGCHAIN_TRACING_V2"] == "false"
    assert os.environ["LANGSMITH_TRACING"] == "false"
    assert "LANGSMITH_API_KEY" not in os.environ and "OTEL_EXPORTER_OTLP_ENDPOINT" not in os.environ


def test_deadline_expiry_and_history_bound(monkeypatch):
    import koru_agent.core as core
    platform = Platform()
    model = Model(Decision(answer="hola"))
    agent = Agent(platform, model, turn_timeout=30)
    times = iter([0, 31])
    monkeypatch.setattr(core.time, "monotonic", lambda: next(times))
    with pytest.raises(AgentError):
        agent.turn("hola")
    assert model.calls == [] and agent.history == []
    monkeypatch.undo()
    model = Model(*[Decision(answer="x" * 3000) for _ in range(8)])
    agent = Agent(platform, model)
    for _ in range(8):
        agent.turn("hola")
    assert sum(len(m["content"]) for m in agent.history) <= 12000
    assert len(agent.history) <= 12
