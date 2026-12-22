"""Supported settings and actual SDK requests, using synthetic HTTP responses only."""
import json

import httpx
import pytest
from pydantic import ValidationError

from koru_agent.core import Agent, Decision
from koru_agent.models import Bootstrap, Settings
from koru_agent.providers import OpenAIModel
from test_core import Platform, Model

MODELS = ["gpt-4.1-mini", "gpt-4.1", "gpt-6-luna"]


@pytest.mark.parametrize("model", MODELS)
def test_supported_model_bootstrap_reaches_model_without_changing_history_rules(model):
    class SelectedPlatform(Platform):
        def bootstrap(self):
            payload = super().bootstrap().model_dump(exclude_unset=True)
            payload["settings"]["model"] = model
            return Bootstrap.model_validate(payload)

    platform = SelectedPlatform()
    provider = Model(Decision(answer="Hola"))
    agent = Agent(platform, provider)
    assert agent.turn("hola") == "Hola"
    assert len(provider.calls) == 1 and provider.calls[0][1] == model
    assert agent.history == [{"role": "user", "content": "hola"}, {"role": "assistant", "content": "Hola"}]
    assert platform.boots == 1 and platform.calls == []


@pytest.mark.parametrize("model", ["other", "gpt-6-luna-extra", "", None, 6])
def test_unknown_models_remain_rejected(model):
    with pytest.raises(ValidationError):
        Settings(enabled=True, model=model, instructions="", version=1)


@pytest.mark.parametrize("model", MODELS)
def test_real_sdk_function_call_payload_uses_model_specific_parameters(monkeypatch, model):
    from koru_agent import providers
    requests = []

    def respond(request):
        assert request.url == "https://api.openai.com/v1/chat/completions"
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={
            "id": "synthetic", "object": "chat.completion", "created": 1, "model": model,
            "choices": [{"index": 0, "finish_reason": "tool_calls", "message": {
                "role": "assistant", "content": None,
                "tool_calls": [{"id": "synthetic-call", "type": "function",
                                "function": {"name": "Decision", "arguments": '{"answer":"Hola"}'}}],
            }}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        })

    original_client = httpx.Client
    clients = []

    class Client(original_client):
        def __init__(self, **kwargs):
            assert kwargs["trust_env"] is False
            super().__init__(**kwargs, transport=httpx.MockTransport(respond))
            clients.append(self)

    monkeypatch.setattr(providers.httpx, "Client", Client)
    provider = OpenAIModel("synthetic-key")
    decision = provider.decide([{"role": "user", "content": "hola"}], model, 12)
    assert decision == Decision(answer="Hola")
    assert len(requests) == 1 and len(clients) == 1 and clients[0].is_closed
    payload = requests[0]
    assert payload["model"] == model
    assert payload["tools"][0]["function"]["name"] == "Decision"
    assert payload["max_completion_tokens"] == 2400
    if model == "gpt-6-luna":
        assert payload["reasoning_effort"] == "none"
        assert "temperature" not in payload
    else:
        assert payload["temperature"] == 0
        assert "reasoning_effort" not in payload
