import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from koru_agent.transport import PlatformClient, TransportError
from test_core import bootstrap
from test_cli import run


@pytest.fixture
def server():
    records = []
    responses = {}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_GET(self):
            self.respond()
        def do_POST(self):
            self.respond()
        def respond(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            records.append((self.path, dict(self.headers), body))
            status, headers, payload = responses.get(self.path, (200, {}, b"{}"))
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            for k, v in headers.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(payload)
    http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=http.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{http.server_port}", records, responses
    http.shutdown()
    thread.join()
    http.server_close()


def test_timeout_is_reported_without_leaking_exception_details(monkeypatch):
    client = PlatformClient("http://localhost:3000")
    def timeout(*args, **kwargs):
        raise TimeoutError("secret-password-cookie")
    monkeypatch.setattr(client._opener, "open", timeout)
    with pytest.raises(TransportError) as error:
        client.login("admin@example.test", "synthetic")
    assert str(error.value) == "La plataforma no respondió dentro del tiempo límite."


def test_exact_contract_memory_cookie_and_fresh_bootstrap(server):
    origin, records, responses = server
    responses["/api/auth/sign-in/email"] = (200, {"Set-Cookie": "session=abc; Path=/; HttpOnly"}, b'{"user":{"id":"admin-1"}}')
    responses["/api/agent/bootstrap"] = (200, {}, bootstrap().model_dump_json().encode())
    responses["/api/agent/tools"] = (200, {}, b'{"status":"ok","items":[]}')
    client = PlatformClient(origin)
    client.login("admin@example.test", "password")
    assert client.bootstrap().actor.id == "admin-1"
    assert client.search({"query": "clases", "limit": 2}) == {"status": "ok", "items": []}
    assert [r[0] for r in records] == ["/api/auth/sign-in/email", "/api/agent/bootstrap", "/api/agent/tools"]
    assert json.loads(records[0][2]) == {"email": "admin@example.test", "password": "password"}
    assert records[0][1]["Origin"] == origin
    assert records[1][1]["Cookie"] == "session=abc"
    assert json.loads(records[2][2]) == {"name": "search_public_posts", "arguments": {"query": "clases", "limit": 2}}
    assert "Cookie" not in records[0][1]


@pytest.mark.parametrize("payload", [b'{"x":1,"x":2}', b'{"x":NaN}', b'[]', b'x' * 262145, b'{"error":"secret"}'], ids=["duplicate", "nan", "array", "oversize", "error"])
def test_rejects_bad_or_unexpected_json_sanitized(server, payload):
    origin, _, responses = server
    responses["/api/agent/bootstrap"] = (200, {}, payload)
    with pytest.raises(TransportError) as error:
        PlatformClient(origin).bootstrap()
    assert "secret" not in str(error.value)


def test_denial_and_redirect_fail_closed(server):
    origin, records, responses = server
    for code in [302, 401, 403, 500]:
        responses["/api/agent/bootstrap"] = (code, {"Location": "http://example.invalid/private"}, b'{"error":"secret"}')
        with pytest.raises(TransportError):
            PlatformClient(origin).bootstrap()
    assert len(records) == 4


def test_live_cli_accepts_unconfigured_version_zero_and_reports_disabled(server):
    origin, records, responses = server
    payload = bootstrap(False).model_dump()
    payload["settings"]["version"] = 0
    responses["/api/agent/bootstrap"] = (200, {}, json.dumps(payload).encode())
    env = dict(os.environ, KORU_EMAIL="admin@example.test", KORU_PASSWORD="fake", OPENAI_API_KEY="fake")
    result = run("--mode", "platform", "--origin", origin, stdin="hola\n", env=env)
    assert result.returncode == 2
    assert result.stdout == ""
    assert result.stderr == "Error: el agente está deshabilitado por administración.\n"
    assert [r[0] for r in records] == ["/api/auth/sign-in/email", "/api/agent/bootstrap"]


def test_live_cli_disabled_before_model_sends(server):
    origin, records, responses = server
    responses["/api/agent/bootstrap"] = (200, {}, bootstrap(False).model_dump_json().encode())
    env = dict(os.environ, KORU_EMAIL="admin@example.test", KORU_PASSWORD="fake", OPENAI_API_KEY="fake")
    result = run("--mode", "platform", "--origin", origin, stdin="hola\n", env=env)
    assert result.returncode == 2 and result.stdout == ""
    assert result.stderr == "Error: el agente está deshabilitado por administración.\n"
    assert [r[0] for r in records] == ["/api/auth/sign-in/email", "/api/agent/bootstrap"]


@pytest.mark.parametrize("origin", ["http://example.com", "https://user:pass@example.com", "https://example.com/path", "https://example.com?x=1", "file:///tmp/x"])
def test_origin_validation(origin):
    with pytest.raises(TransportError):
        PlatformClient(origin)


def test_expanded_business_wire_preserves_source_null_and_decimal_text(server):
    from test_read_tools import CASES, SOURCE, result
    origin, records, responses = server
    payload = bootstrap().model_dump()
    payload['capabilities'] = list(CASES)
    responses['/api/agent/bootstrap'] = (200, {}, json.dumps(payload).encode())
    client = PlatformClient(origin)
    assert client.bootstrap().capabilities == list(CASES)
    for name, arguments in CASES.items():
        for envelope in [result({'amount':'-100.00','paidAt':'2026-01-01','currency':'ARS'}), result(None, 'not_found')]:
            responses['/api/agent/tools'] = (200, {}, json.dumps(envelope).encode())
            assert client.read(name, arguments) == envelope
            assert json.loads(records[-1][2])['name'] == name
            assert records[-1][0] == '/api/agent/tools'
    before = len(records)
    for name, arguments in [('unregistered', {}), ('list_groups', {'page': '1'})]:
        with pytest.raises(TransportError): client.read(name, arguments)
    assert len(records) == before
    for capabilities in [['search_students']*2, ['unregistered'], None]:
        responses['/api/agent/bootstrap'] = (200, {}, json.dumps({**payload, 'capabilities':capabilities}).encode())
        with pytest.raises(TransportError): client.bootstrap()
