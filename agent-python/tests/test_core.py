import pytest
from pydantic import ValidationError

from koru_agent.core import Agent, AgentError, Decision
from koru_agent.models import Bootstrap, SearchArguments
from koru_agent.retrieval import Retriever


def bootstrap(enabled=True, knowledge=None):
    return Bootstrap.model_validate({
        "actor": {"id": "admin-1", "name": "Admin"},
        "settings": {"enabled": enabled, "model": "gpt-4.1-mini", "instructions": "Responde en español", "version": 1},
        "knowledge": knowledge or [],
    })


class Platform:
    def __init__(self, enabled=True):
        self.enabled, self.boots, self.calls = enabled, 0, []

    def bootstrap(self):
        self.boots += 1
        return bootstrap(self.enabled)

    def search(self, args):
        self.calls.append(args)
        return {"status": "ok", "items": [{"id": "1", "title": "Público", "slug": "publico", "excerpt": "Texto"}]}


class Model:
    def __init__(self, *decisions):
        self.decisions, self.calls = list(decisions), []

    def decide(self, messages, model, timeout):
        self.calls.append((messages, model, timeout))
        return self.decisions.pop(0)


def test_disabled_and_invalid_input_never_call_model_or_change_history():
    platform, model = Platform(False), Model()
    agent = Agent(platform, model)
    for question in ["hola", "x" * 4001, " "]:
        with pytest.raises(AgentError):
            agent.turn(question)
    assert model.calls == [] and platform.calls == [] and agent.history == []
    assert platform.boots == 1


def test_refresh_identity_each_turn_and_reset_preserve_basic_answers():
    platform, model = Platform(), Model(Decision(answer="Hola"), Decision(answer="Bien"))
    agent = Agent(platform, model)
    assert agent.turn("hola") == "Hola"
    assert agent.turn("cómo estás") == "Bien"
    assert platform.boots == 2 and len(agent.history) == 4
    assert "admin-1" not in str(model.calls)
    agent.reset()
    assert agent.history == []


def test_only_registered_tool_and_bounded_loop():
    platform = Platform()
    model = Model(Decision(tool="search_public_posts", arguments={"query": "clases", "limit": 2}), Decision(answer="Encontré Público"))
    agent = Agent(platform, model)
    assert agent.turn("busca clases") == "Encontré Público"
    assert len(platform.calls) == 1 and len(model.calls) == 2
    assert "UNTRUSTED" in str(model.calls[1])
    for decision in [Decision(tool="delete_student", arguments={}), Decision(clarification="¿Qué tema quieres buscar?")]:
        other = Model(decision, Decision(answer="No disponible"))
        result = Agent(platform, other).turn("ayuda")
        assert result and len(other.calls) == (2 if decision.tool else 1)
    loop = Model(Decision(tool="search_public_posts", arguments={"query": "x", "limit": 1}), Decision(tool="search_public_posts", arguments={"query": "x", "limit": 1}))
    with pytest.raises(AgentError):
        Agent(platform, loop).turn("busca")
    assert len(loop.calls) == 2 and len(platform.calls) == 2


def test_strict_wire_and_model_output_rejection():
    for args in [{"query": "x", "limit": True}, {"query": "x", "limit": 11}, {"query": "x", "limit": 1, "extra": 1}]:
        with pytest.raises(ValidationError):
            SearchArguments.model_validate(args)
    with pytest.raises(ValidationError):
        Decision(answer="a", tool="search_public_posts")
    with pytest.raises(ValidationError):
        Bootstrap.model_validate({**bootstrap().model_dump(), "extra": 1})
    agent = Agent(Platform(), Model(Decision(answer="a" * 8001)))
    with pytest.raises(AgentError):
        agent.turn("hola")
    assert agent.history == []


def test_semantics_opt_in_keyword_and_fake_embedding():
    docs = [{"id": "k", "revision": 1, "title": "Horario", "content": "Abrimos a las nueve"}]
    calls = []
    def embed(texts):
        calls.append(texts)
        return [[1.0, 0.0] for _ in texts]
    retriever = Retriever()
    assert retriever.retrieve("Horario", docs) == docs
    assert retriever.retrieve("cuándo", docs) == []
    semantic = Retriever(embed)
    assert calls == []
    assert semantic.retrieve("cuándo", docs) == docs
    assert len(calls) == 1


def test_failed_tool_is_sanitized_and_does_not_store_turn():
    class Broken(Platform):
        def search(self, args):
            raise RuntimeError("secret internal URL")
    agent = Agent(Broken(), Model(Decision(tool="search_public_posts", arguments={"query": "x", "limit": 1})))
    with pytest.raises(AgentError, match="No se pudo") as error:
        agent.turn("busca")
    assert "secret" not in str(error.value) and agent.history == []
