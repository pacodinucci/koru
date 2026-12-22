"""Public turn-budget regressions with simulated latency; never sleep or use a provider."""
import io
import json

import pytest

from koru_agent.core import Agent, AgentError, Decision
from koru_agent.diagnostics import format_error
from koru_agent import cli
from test_core import Model, Platform
from test_read_tools import BusinessPlatform, SOURCE, result


class Clock:
    value = 0

    def advance(self, seconds):
        self.value += seconds

    def now(self):
        return self.value


def roster_agent(monkeypatch, **kwargs):
    import koru_agent.core as core
    clock = Clock()
    monkeypatch.setattr(core.time, "monotonic", clock.now)

    class DelayedPlatform(BusinessPlatform):
        def bootstrap(self):
            clock.advance(4)
            return super().bootstrap()

        def read(self, name, arguments):
            self.calls.append((name, arguments))
            clock.advance(7)
            if name == "list_groups":
                return result([{"id": "grupo_esporas", "name": "Grupo Esporas"}])
            return {**result([{"id": "s1", "first_name": "Ana", "last_name": "Gómez"}]),
                    "pagination": {"page": 1, "page_size": 10, "total": 1, "has_more": False}}

    class DelayedModel(Model):
        def decide(self, messages, model, timeout):
            clock.advance(22)
            return super().decide(messages, model, timeout)

    platform = DelayedPlatform()
    model = DelayedModel(
        Decision(tool="list_groups", arguments={"query": "esporas"}),
        Decision(tool="search_students", arguments={"group_id": "grupo_esporas"}),
        Decision(answer="En Esporas está Ana Gómez."),
    )
    return Agent(platform, model, **kwargs), platform, model, clock


def test_default_budget_returns_verified_roster_after_more_than_thirty_seconds(monkeypatch):
    agent, platform, model, clock = roster_agent(monkeypatch)
    output = agent.turn("haz un listado de los alumnos de grupo esporas")
    assert output == "En Esporas está Ana Gómez."
    payload = json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1])
    assert payload.pop('source') == SOURCE and payload.pop('status') == 'ok'
    assert payload == {
        "data": [{"id": "s1", "first_name": "Ana", "last_name": "Gómez"}],
        "pagination": {"page": 1, "page_size": 10, "total": 1, "has_more": False},
    }
    assert clock.value == 100
    assert platform.calls == [
        ("list_groups", {"query": "esporas", "page": 1, "page_size": 10}),
        ("search_students", {"group_id": "grupo_esporas", "page": 1, "page_size": 10}),
    ]
    assert len(model.calls) == 3 and [c[2] for c in model.calls] == [30, 30, 30]
    assert platform.boots == 5 and platform.mutations == 0
    assert agent.history == [] and agent.drafts(object()) == []


def test_explicit_short_budget_still_fails_closed_without_retry_or_retention(monkeypatch):
    agent, platform, model, clock = roster_agent(monkeypatch, turn_timeout=30)
    with pytest.raises(AgentError) as caught:
        agent.turn("haz un listado de los alumnos de grupo esporas")
    assert format_error(caught.value, "fallback") == "Se agotó el tiempo del turno. [etapa=turn; categoría=timeout]"
    assert clock.value == 37
    assert len(model.calls) == 1 and len(platform.calls) == 1 and platform.boots == 2
    assert platform.mutations == 0 and agent.history == [] and agent.drafts(object()) == []


def test_model_timeout_is_capped_by_remaining_turn_time(monkeypatch):
    import koru_agent.core as core
    clock = Clock()
    monkeypatch.setattr(core.time, "monotonic", clock.now)

    class DelayedModel(Model):
        def decide(self, *args):
            reply = super().decide(*args)
            if len(self.calls) == 1:
                # Simulate preceding library/network work consuming the turn budget.
                clock.advance(100)
            return reply

    platform = Platform()
    model = DelayedModel(
        Decision(tool="search_public_posts", arguments={"query": "horario", "limit": 1}),
        Decision(answer="Horario verificado"),
    )
    agent = Agent(platform, model)
    assert agent.turn("buscá el horario") == "Horario verificado"
    assert [c[2] for c in model.calls] == [30, 20]
    assert len(platform.calls) == 1 and platform.boots == 3
    assert len(agent.history) == 2


@pytest.mark.parametrize("value", [0, -1, 29, 301, True, "120", float("inf"), float("nan")])
def test_invalid_programmatic_turn_budget_is_rejected_before_io(value):
    platform, model = Platform(), Model()
    with pytest.raises(ValueError):
        Agent(platform, model, turn_timeout=value)
    assert platform.boots == 0 and platform.calls == [] and model.calls == []


@pytest.mark.parametrize("value", [30, 120, 300])
def test_cli_accepts_bounded_turn_budget_without_loading_credentials(value):
    args = cli.parser().parse_args(["--turn-timeout", str(value)])
    assert args.turn_timeout == value


@pytest.mark.parametrize("value", ["0", "29", "301", "inf", "nan", "30.5"])
def test_cli_rejects_invalid_budget_before_session_start(value, capsys):
    with pytest.raises(SystemExit) as caught:
        cli.main(["--turn-timeout", value])
    assert caught.value.code == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "--turn-timeout" in captured.err


def test_cli_passes_configured_budget_to_agent(monkeypatch, capsys):
    import dotenv
    from koru_agent import core, providers, transport
    monkeypatch.setattr(dotenv, "dotenv_values", lambda *a, **k: {})
    for name in ("KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY"):
        monkeypatch.setenv(name, "synthetic")
    platform = Platform()
    logins = []
    platform.login = lambda *a: logins.append(1)
    monkeypatch.setattr(transport, "PlatformClient", lambda *a, **k: platform)
    monkeypatch.setattr(providers, "OpenAIModel", lambda *a: Model(Decision(answer="Hola")))
    agents = []

    def create(*args, **kwargs):
        agent = Agent(*args, **kwargs)
        agents.append(agent)
        return agent

    monkeypatch.setattr(core, "Agent", create)
    monkeypatch.setattr(cli.sys, "stdin", io.StringIO("hola\n/exit\n"))
    assert cli.main(["--mode", "platform", "--origin", "http://localhost:3000", "--turn-timeout", "90"]) == 0
    captured = capsys.readouterr()
    assert captured.out == "Hola\n"
    assert captured.err == ("Modo real: OpenAI recibe consultas, contexto acotado y resultados de herramientas, incluidos datos de alumnos, familias y cuentas. Sin historial persistente.\n"
                            "Recuperación semántica deshabilitada; solo coincidencias de palabras.\n")
    assert agents[0].turn_timeout == 90 and logins == [1] and platform.boots == 2
