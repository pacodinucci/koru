import os
import subprocess
import sys
import shutil
import tempfile
from pathlib import Path


def run(*args, stdin="", env=None, dotenv=None):
    # Exercise the public CLI without ever reading the developer's credentials.
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        package = root / "agent" / "src" / "koru_agent"
        shutil.copytree(Path(__file__).resolve().parents[1] / "src" / "koru_agent", package)
        if dotenv is not None:
            (root / "agent" / ".env").write_text(dotenv, encoding="utf-8")
        # A parent Next.js env must never be discovered by the agent.
        (root / ".env").write_text("KORU_EMAIL=wrong\nKORU_PASSWORD=wrong\nOPENAI_API_KEY=wrong\n", encoding="utf-8")
        process_env = dict(os.environ if env is None else env)
        process_env["PYTHONPATH"] = str(package.parent)
        return subprocess.run([sys.executable, "-m", "koru_agent", *args], input=stdin, capture_output=True, text=True, env=process_env, cwd=root, timeout=15)


def test_platform_loads_agent_dotenv_without_overriding_process_environment():
    env = {k: v for k, v in os.environ.items() if k not in {"KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY"}}
    env["KORU_EMAIL"] = "admin@example.test"
    # No origin: populated credentials reach origin validation, with no HTTP/model calls.
    result = run("--mode", "platform", env=env, dotenv='KORU_EMAIL=\nKORU_PASSWORD="fake # password"\nOPENAI_API_KEY=fake\n')
    assert result.returncode == 2
    assert result.stdout == ""
    assert result.stderr == "Error: --origin es obligatorio en modo platform.\n"



def test_startup_uses_longer_timeout_then_restores_runtime_limit(monkeypatch, capsys):
    from types import SimpleNamespace
    import dotenv
    from koru_agent import cli, transport

    monkeypatch.setattr(dotenv, "dotenv_values", lambda *a, **k: {})
    for name in ("KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY"):
        monkeypatch.setenv(name, "synthetic")
    observations = []

    class Platform:
        def __init__(self, origin, timeout=10):
            self.timeout = timeout
        def login(self, email, password):
            observations.append(("login", self.timeout))
        def bootstrap(self):
            observations.append(("bootstrap", self.timeout))
            return SimpleNamespace(settings=SimpleNamespace(enabled=False))

    platform = Platform("http://localhost:3000")
    def create(origin, timeout=10):
        platform.timeout = timeout
        return platform
    monkeypatch.setattr(transport, "PlatformClient", create)
    assert cli.main(["--mode", "platform", "--origin", "http://localhost:3000"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == "Error: el agente está deshabilitado por administración.\n"
    assert observations == [("login", 30), ("bootstrap", 30)]
    assert platform.timeout == 10

    def timeout(email, password):
        raise transport.TransportError("La plataforma no respondió dentro del tiempo límite.")
    monkeypatch.setattr(platform, "login", timeout)
    assert cli.main(["--mode", "platform", "--origin", "http://localhost:3000"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == "Error: La plataforma no respondió dentro del tiempo límite.\n"


def test_help_offline():
    result = run("--help")
    assert result.returncode == 0 and "--mode" in result.stdout and result.stderr == ""
    assert "/reset" in result.stdout and "preferencias fijadas" in result.stdout


def test_default_piped_demo_reset_exit_eof():
    result = run(stdin="hola\n/reset\nhola\n/exit\nignored\n")
    assert result.returncode == 0
    assert result.stdout == "Demo sintética: hola\nConversación reiniciada.\nDemo sintética: hola\n"
    assert result.stderr == "" and ">" not in result.stdout
    assert run(stdin="").returncode == 0


def test_live_requires_credentials_without_prompt_or_network():
    env = {k: v for k, v in os.environ.items() if k not in {"KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY"}}
    result = run("--mode", "platform", "--origin", "http://127.0.0.1:1", env=env)
    assert result.returncode == 2 and result.stdout == ""
    assert "credenciales" in result.stderr.lower()


def test_input_limit_before_whitespace_normalization():
    result = run(stdin=" " * 4000 + "hola\n/exit\n")
    assert result.returncode == 0 and result.stdout == ""
    assert result.stderr == "Error: la consulta debe tener como máximo 4000 caracteres.\n"
    result = run(stdin="x" * 4000 + "\n/exit\n")
    assert result.returncode == 0 and result.stderr == ""
    assert result.stdout == "Demo sintética: " + "x" * 4000 + "\n"


def test_unknown_command_and_empty_input_are_not_sent():
    result = run(stdin="\n/unknown\n/exit\n")
    assert result.returncode == 0 and result.stdout == "Comando no disponible. Usa /reset, /borrador o /exit.\n"
    assert result.stderr == ""
