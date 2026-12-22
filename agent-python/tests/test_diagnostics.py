"""Public safe diagnostics: synthetic failures only, no live provider calls."""
import io
import socket
import urllib.error
from types import SimpleNamespace
from uuid import UUID

import pytest

from koru_agent import cli, transport, providers
from koru_agent.core import Agent, Decision
from test_core import Platform, Model
from test_transport import server

ID = "12345678-1234-4234-8234-123456789abc"
SECRET = "secret-cookie https://private.invalid?student=private\x1b"


def test_safe_formatter_rejects_arbitrary_exception_text():
    from koru_agent.diagnostics import format_error
    assert format_error(transport.TransportError(SECRET), "fallback") == "fallback"
    assert format_error(ValueError(SECRET), "fallback") == "fallback"


@pytest.mark.parametrize("stage,invoke", [
    ("login", lambda c: c.login("synthetic@example.test", "synthetic")),
    ("bootstrap", lambda c: c.bootstrap()),
    ("tool", lambda c: c.search({"query": "clases", "limit": 2})),
])
@pytest.mark.parametrize("wrapped", [False, True])
def test_timeout_stages_headers_no_retry(monkeypatch, stage, invoke, wrapped):
    from koru_agent.diagnostics import format_error
    monkeypatch.setattr(transport, "uuid4", lambda: UUID(ID))
    client = transport.PlatformClient("http://localhost:3000")
    calls = []
    def fail(request, timeout):
        calls.append((request, timeout))
        error = socket.timeout(SECRET)
        raise urllib.error.URLError(error) if wrapped else error
    monkeypatch.setattr(client._opener, "open", fail)
    with pytest.raises(transport.TransportError) as caught:
        invoke(client)
    assert format_error(caught.value, "fallback") == f"La plataforma no respondió dentro del tiempo límite. [etapa={stage}; categoría=timeout; request_id={ID}]"
    assert len(calls) == 1 and calls[0][1] == 10
    assert calls[0][0].get_header("X-request-id") == ID
    assert list(client._jar) == []


def test_http_status_does_not_read_body_or_echo_server_id(monkeypatch):
    from koru_agent.diagnostics import format_error
    monkeypatch.setattr(transport, "uuid4", lambda: UUID(ID))
    client = transport.PlatformClient("http://localhost:3000")
    calls = []
    def fail(*args, **kwargs):
        calls.append(1)
        raise urllib.error.HTTPError(SECRET, 403, SECRET, {"X-Request-ID": SECRET}, None)
    monkeypatch.setattr(client._opener, "open", fail)
    with pytest.raises(transport.TransportError) as caught:
        client.bootstrap()
    assert format_error(caught.value, "fallback") == f"No se pudo validar la respuesta de la plataforma. [etapa=bootstrap; categoría=http_status; estado=403; request_id={ID}]"
    assert calls == [1] and list(client._jar) == []


def test_invalid_arguments_never_send(monkeypatch):
    from koru_agent.diagnostics import format_error
    client = transport.PlatformClient("http://localhost:3000")
    calls = []
    monkeypatch.setattr(client._opener, "open", lambda *a, **k: calls.append(1))
    with pytest.raises(transport.TransportError) as caught:
        client.read(SECRET, {})
    assert format_error(caught.value, "fallback") == "Herramienta o respuesta no compatible. [etapa=tool; categoría=invalid_arguments]"
    assert calls == [] and list(client._jar) == []


def test_read_deadline_is_timeout(monkeypatch):
    from koru_agent.diagnostics import format_error
    monkeypatch.setattr(transport, "uuid4", lambda: UUID(ID))
    client = transport.PlatformClient("http://localhost:3000")
    class Response:
        status = 200
        headers = SimpleNamespace(get_content_type=lambda: "application/json")
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def read1(self, size): raise AssertionError("deadline must prevent read")
    monkeypatch.setattr(client._opener, "open", lambda *a, **k: Response())
    times = iter([0, 11])
    monkeypatch.setattr(transport.time, "monotonic", lambda: next(times))
    with pytest.raises(transport.TransportError) as caught:
        client.bootstrap()
    assert format_error(caught.value, "fallback") == f"La plataforma no respondió dentro del tiempo límite. [etapa=bootstrap; categoría=timeout; request_id={ID}]"


@pytest.mark.parametrize("failure,category", [(TimeoutError(SECRET), "timeout"), (ValueError(SECRET), "unusable_decision")])
def test_core_model_failure_no_history_or_drafts(failure, category):
    from koru_agent.diagnostics import format_error
    platform = Platform()
    calls = []
    class Broken:
        def decide(self, *args):
            calls.append(1)
            raise failure
    agent = Agent(platform, Broken())
    with pytest.raises(Exception) as caught:
        agent.turn("hola")
    expected = "OpenAI no respondió dentro del tiempo límite." if category == "timeout" else "OpenAI devolvió una decisión no utilizable."
    assert format_error(caught.value, "fallback") == f"{expected} [etapa=openai; categoría={category}]"
    assert calls == [1] and platform.calls == [] and agent.history == []
    assert agent.drafts(SimpleNamespace(extract=lambda *a: pytest.fail("no drafts"))) == []


@pytest.mark.parametrize("kind,expected", [
    ("timeout", "OpenAI no respondió dentro del tiempo límite. [etapa=openai; categoría=timeout]"),
    ("provider", "No se pudo completar la solicitud a OpenAI. [etapa=openai; categoría=provider]"),
    ("invalid", "OpenAI devolvió una decisión no utilizable. [etapa=openai; categoría=unusable_decision]"),
])
def test_provider_timeout_closed_once(monkeypatch, kind, expected):
    import openai
    from koru_agent.diagnostics import format_error
    calls = []
    class Chat:
        root_client = SimpleNamespace(close=lambda: calls.append("close"))
        def with_structured_output(self, *a, **k): return self
        def invoke(self, *a, **k):
            calls.append("invoke")
            if kind == "timeout":
                raise openai.APITimeoutError(request=SimpleNamespace())
            if kind == "provider":
                raise openai.APIConnectionError(message=SECRET, request=SimpleNamespace())
            raise ValueError(SECRET)
    provider = providers.OpenAIModel("synthetic")
    monkeypatch.setattr(provider, "chat", lambda *a: Chat())
    with pytest.raises(Exception) as caught:
        provider.decide([], "gpt-4.1-mini", 10)
    assert format_error(caught.value, "fallback") == expected
    assert calls == ["invoke", "close"]


def test_cli_startup_typed_and_arbitrary_failures(monkeypatch, capsys):
    import dotenv
    monkeypatch.setattr(dotenv, "dotenv_values", lambda *a, **k: {})
    for name in ("KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY"):
        monkeypatch.setenv(name, "synthetic")
    monkeypatch.setattr(transport, "uuid4", lambda: UUID(ID))
    client = transport.PlatformClient("http://localhost:3000")
    calls = []
    def fail(*a, **k):
        calls.append(1)
        raise TimeoutError(SECRET)
    monkeypatch.setattr(client._opener, "open", fail)
    monkeypatch.setattr(transport, "PlatformClient", lambda *a, **k: client)
    assert cli.main(["--mode", "platform", "--origin", "http://localhost:3000"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == f"Error: La plataforma no respondió dentro del tiempo límite. [etapa=login; categoría=timeout; request_id={ID}]\n"
    assert calls == [1]
    def arbitrary(*a): raise transport.TransportError(SECRET)
    monkeypatch.setattr(client, "login", arbitrary)
    assert cli.main(["--mode", "platform", "--origin", "http://localhost:3000"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == "Error: no se pudo iniciar una sesión segura con la plataforma.\n"


@pytest.mark.parametrize("payload", [b'{"actor":{}}', b'[]', b'{"x":1,"x":2}', b'{"error":"private"}'])
def test_invalid_response_has_request_correlation(server, payload):
    from koru_agent.diagnostics import format_error
    origin, records, responses = server
    responses["/api/agent/bootstrap"] = (200, {}, payload)
    client = transport.PlatformClient(origin)
    with pytest.raises(transport.TransportError) as caught:
        client.bootstrap()
    request_id = records[0][1]["X-Request-Id"]
    assert str(UUID(request_id)) == request_id
    assert format_error(caught.value, "fallback") == f"Configuración de plataforma no compatible. [etapa=bootstrap; categoría=invalid_response; request_id={request_id}]"
    assert len(records) == 1


@pytest.mark.parametrize("broken", [False, True])
def test_cli_turn_diagnostics_and_generic_fallback(monkeypatch, capsys, broken):
    import dotenv
    from koru_agent import core
    monkeypatch.setattr(dotenv, "dotenv_values", lambda *a, **k: {})
    for name in ("KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY"):
        monkeypatch.setenv(name, "synthetic")
    platform = Platform()
    logins = []
    platform.login = lambda *a: logins.append(1)
    monkeypatch.setattr(transport, "PlatformClient", lambda *a, **k: platform)
    calls = []
    class Broken:
        def decide(self, *a):
            calls.append(1)
            if broken: raise RuntimeError(SECRET)
            raise TimeoutError(SECRET)
    monkeypatch.setattr(providers, "OpenAIModel", lambda *a: Broken())
    agents = []
    def create(*a, **kwargs):
        agent = Agent(*a, **kwargs)
        agents.append(agent)
        return agent
    monkeypatch.setattr(core, "Agent", create)
    monkeypatch.setattr(cli.sys, "stdin", io.StringIO("hola\n/borrador\n/exit\n"))
    assert cli.main(["--mode", "platform", "--origin", "http://localhost:3000"]) == 0
    captured = capsys.readouterr()
    assert captured.out == "Borradores sin aprobar (no publicados): []\n"
    error = "no se pudo completar el turno de forma segura." if broken else "OpenAI no respondió dentro del tiempo límite. [etapa=openai; categoría=timeout]"
    assert captured.err == ("Modo real: OpenAI recibe consultas, contexto acotado y resultados de herramientas, incluidos datos de alumnos, familias y cuentas. Sin historial persistente.\n"
                            "Recuperación semántica deshabilitada; solo coincidencias de palabras.\n"
                            f"Error: {error}\n")
    assert calls == [1] and logins == [1] and platform.boots == 3
    assert agents[0].history == [] and platform.calls == []


def test_core_invalid_tool_arguments_preserves_old_context():
    from koru_agent.diagnostics import format_error
    platform = Platform()
    model = Model(Decision(answer="Hola"), Decision(tool="search_public_posts", arguments={SECRET: SECRET}))
    agent = Agent(platform, model)
    assert agent.turn("hola") == "Hola"
    before = list(agent.history)
    with pytest.raises(Exception) as caught:
        agent.turn("busca")
    assert format_error(caught.value, "fallback") == "Herramienta o respuesta no compatible. [etapa=tool; categoría=invalid_arguments]"
    assert len(model.calls) == 2 and platform.calls == [] and agent.history == before


def test_correlation_header_is_fresh_and_ignores_server_header(server):
    origin, records, responses = server
    responses["/api/auth/sign-in/email"] = (200, {"X-Request-ID": SECRET}, b'{}')
    client = transport.PlatformClient(origin)
    client.login("synthetic@example.test", "synthetic")
    client.login("synthetic@example.test", "synthetic")
    ids = [record[1]["X-Request-Id"] for record in records]
    assert len(set(ids)) == 2
    assert all(str(UUID(value)) == value for value in ids)


@pytest.mark.parametrize("field,value", [("stage", SECRET), ("category", SECRET), ("status", 999), ("status", True), ("request_id", SECRET), ("request_id", ID.upper())])
def test_diagnostic_fields_are_closed(field, value):
    from koru_agent.diagnostics import Diagnostic, Stage, Category
    kwargs = dict(stage=Stage.LOGIN, category=Category.TIMEOUT)
    kwargs[field] = value
    with pytest.raises(ValueError):
        Diagnostic(**kwargs)


def test_network_failure_is_sanitized_no_retry(monkeypatch):
    from koru_agent.diagnostics import format_error
    monkeypatch.setattr(transport, "uuid4", lambda: UUID(ID))
    client = transport.PlatformClient("http://localhost:3000")
    calls = []
    def fail(*a, **k):
        calls.append(1)
        raise urllib.error.URLError(SECRET)
    monkeypatch.setattr(client._opener, "open", fail)
    with pytest.raises(transport.TransportError) as caught:
        client.bootstrap()
    assert format_error(caught.value, "fallback") == f"No se pudo validar la respuesta de la plataforma. [etapa=bootstrap; categoría=network; request_id={ID}]"
    assert calls == [1]


def test_failed_turn_bootstrap_preserves_correlation_without_model_call(monkeypatch):
    from koru_agent.diagnostics import format_error
    monkeypatch.setattr(transport, "uuid4", lambda: UUID(ID))
    platform = transport.PlatformClient("http://localhost:3000")
    calls = []
    def fail(*a, **k):
        calls.append(1)
        raise TimeoutError(SECRET)
    monkeypatch.setattr(platform._opener, "open", fail)
    model = Model()
    agent = Agent(platform, model)
    with pytest.raises(Exception) as caught:
        agent.turn("hola")
    assert format_error(caught.value, "fallback") == f"La plataforma no respondió dentro del tiempo límite. [etapa=bootstrap; categoría=timeout; request_id={ID}]"
    assert calls == [1] and model.calls == [] and agent.history == []


@pytest.mark.parametrize("reply", [None, {"answer": "hola", "tool": SECRET}, {"answer": " "}, {"answer": "x" * 8001}])
def test_unusable_decisions_never_enter_context(reply):
    from koru_agent.diagnostics import format_error
    platform = Platform()
    model = Model(reply)
    agent = Agent(platform, model)
    with pytest.raises(Exception) as caught:
        agent.turn("hola")
    message = "Respuesta no válida o demasiado extensa." if reply is not None and reply.get("answer") in (" ", "x" * 8001) else "OpenAI devolvió una decisión no utilizable."
    assert format_error(caught.value, "fallback") == message + " [etapa=openai; categoría=unusable_decision]"
    assert len(model.calls) == 1 and agent.history == [] and platform.calls == []


def test_provider_success_still_returns_one_decision_and_closes(monkeypatch):
    calls = []
    decision = Decision(answer="Hola")
    class Chat:
        root_client = SimpleNamespace(close=lambda: calls.append("close"))
        def with_structured_output(self, schema, method):
            assert schema is Decision and method == "function_calling"
            return self
        def invoke(self, messages, config):
            calls.append("invoke")
            assert config == {"callbacks": []}
            return decision
    provider = providers.OpenAIModel("synthetic")
    monkeypatch.setattr(provider, "chat", lambda *a: Chat())
    assert provider.decide([], "gpt-4.1-mini", 10) is decision
    assert calls == ["invoke", "close"]
