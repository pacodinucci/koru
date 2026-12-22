"""Regressions through Agent's public turn/drafts/reset boundaries."""
import pytest
from pydantic import ValidationError

from koru_agent.core import Agent, AgentError, Decision
from koru_agent.models import Bootstrap
from test_core import Model, Platform, bootstrap

MARKER = "PRIVATE_A_MARKER"


class SwitchingPlatform(Platform):
    actor = "a"
    denied = False

    def bootstrap(self):
        self.boots += 1
        if self.denied:
            raise RuntimeError("private denial detail")
        result = bootstrap(self.enabled)
        result.actor.id = self.actor
        return result


class Drafts:
    def __init__(self):
        self.calls = []
        self.fail = False

    def extract(self, messages, model):
        self.calls.append((messages, model))
        if self.fail:
            raise RuntimeError("private extraction detail")
        return []


def test_actor_switch_turn_clears_before_retrieval_embedding_and_model():
    platform = SwitchingPlatform()
    model = Model(Decision(answer="A"), Decision(answer="B"))
    agent = Agent(platform, model)
    assert agent.turn(MARKER) == "A"
    platform.actor = "b"
    # Retrieval is the boundary that may send embeddings; inspect before it runs.
    class CheckedRetrieval:
        def retrieve(self, question, documents):
            assert agent.history == []
            return []
    agent.retriever = CheckedRetrieval()
    assert agent.turn("hello") == "B"
    assert MARKER not in str(model.calls[1])
    assert platform.calls == [] and platform.boots == 2
    assert agent.history == [{"role": "user", "content": "hello"}, {"role": "assistant", "content": "B"}]


def test_actor_switch_drafts_never_extracts_prior_context():
    platform, service = SwitchingPlatform(), Drafts()
    model = Model(Decision(answer="A"), Decision(answer="B"))
    agent = Agent(platform, model)
    agent.turn(MARKER)
    platform.actor = "b"
    assert agent.drafts(service) == []
    assert service.calls == [] and agent.history == [] and len(model.calls) == 1
    agent.turn("hello")
    assert agent.drafts(service) == []
    assert len(service.calls) == 1 and MARKER not in str(service.calls)
    assert MARKER not in str(model.calls[1])


@pytest.mark.parametrize("operation", ["turn", "drafts"])
def test_switched_disabled_actor_clears_context_without_any_send(operation):
    platform, service = SwitchingPlatform(), Drafts()
    model = Model(Decision(answer="A"))
    agent = Agent(platform, model)
    agent.turn(MARKER)
    platform.actor, platform.enabled = "b", False
    class NoRetrieval:
        def retrieve(self, *args):
            pytest.fail("disabled actor must not retrieve/embed")
    agent.retriever = NoRetrieval()
    with pytest.raises(AgentError, match="deshabilitado"):
        agent.turn("hello") if operation == "turn" else agent.drafts(service)
    assert agent.history == [] and len(model.calls) == 1 and service.calls == [] and platform.calls == []


def test_failed_switched_turn_does_not_restore_old_context():
    platform = SwitchingPlatform()
    model = Model(Decision(answer="A"), Decision(answer="x" * 8001), Decision(answer="B"))
    agent = Agent(platform, model)
    agent.turn(MARKER)
    platform.actor = "b"
    with pytest.raises(AgentError):
        agent.turn("failed question")
    assert agent.history == [] and MARKER not in str(model.calls[1])
    assert agent.turn("hello") == "B"
    assert MARKER not in str(model.calls[2]) and "failed question" not in str(model.calls[2])


def test_same_actor_turn_drafts_and_failures_preserve_context():
    platform, service = SwitchingPlatform(), Drafts()
    model = Model(Decision(answer="A"), Decision(answer="B"), Decision(answer="x" * 8001), Decision(answer="C"))
    agent = Agent(platform, model)
    agent.turn(MARKER)
    agent.turn("hello")
    assert MARKER in str(model.calls[1])
    saved = list(agent.history)
    assert agent.drafts(service) == [] and service.calls[0][0] == saved
    service.fail = True
    with pytest.raises(AgentError) as error:
        agent.drafts(service)
    assert "private" not in str(error.value) and agent.history == saved
    with pytest.raises(AgentError):
        agent.turn("failed question")
    assert agent.history == saved
    platform.denied = True
    counts = len(model.calls), len(service.calls)
    for action in [lambda: agent.turn("denied"), lambda: agent.drafts(service)]:
        with pytest.raises(AgentError) as error:
            action()
        assert "private" not in str(error.value)
    assert (len(model.calls), len(service.calls)) == counts and agent.history == saved
    platform.denied, platform.actor = False, "b"
    agent.turn("fresh")
    assert MARKER not in str(model.calls[-1])


def test_reset_drops_context_and_allows_fresh_actor_binding():
    platform, service = SwitchingPlatform(), Drafts()
    model = Model(Decision(answer="A"), Decision(answer="B"), Decision(answer="C"))
    agent = Agent(platform, model)
    agent.turn(MARKER)
    agent.reset()
    assert agent.history == [] and agent.drafts(service) == [] and service.calls == []
    agent.turn("same actor fresh")
    assert MARKER not in str(model.calls[1])
    agent.reset()
    platform.actor = "b"
    agent.turn("new actor fresh")
    assert MARKER not in str(model.calls[2]) and "same actor fresh" not in str(model.calls[2])


@pytest.mark.parametrize("name", ["gpt-4.1-mini", "gpt-4.1"])
def test_backend_model_allowlist_accepts_exact_models(name):
    payload = bootstrap().model_dump()
    payload["settings"]["model"] = name
    assert Bootstrap.model_validate(payload).settings.model == name


@pytest.mark.parametrize("name", ["gpt-4o-mini", "gpt-4o", "unknown"])
def test_backend_model_allowlist_rejects_other_models(name):
    payload = bootstrap().model_dump()
    payload["settings"]["model"] = name
    with pytest.raises(ValidationError):
        Bootstrap.model_validate(payload)
