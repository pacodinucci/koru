"""Fixed-path urllib transport, ephemeral cookies, no redirect or proxy inheritance."""
import http.cookiejar
import http.client
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4

from pydantic import ValidationError
from .models import Bootstrap, SearchArguments, SearchRequest, SearchResult
from .read_tools import BusinessResult, validate_arguments
from .diagnostics import SafeError, Diagnostic, Stage, Category

MAX_BODY = 262144


class TransportError(SafeError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate key")
        result[key] = value
    return result


def _constant(value):
    raise ValueError("non-finite JSON")


def _float(value):
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("non-finite JSON")
    return result


def strict_json(data):
    return json.loads(data, object_pairs_hook=_pairs, parse_constant=_constant, parse_float=_float)


class PlatformClient:
    def __init__(self, origin: str, timeout: float = 10):
        try:
            parsed = urllib.parse.urlsplit(origin)
            valid = (parsed.scheme == "https" or (parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}))
            if not valid or not parsed.hostname or parsed.username or parsed.password or parsed.path not in {"", "/"} or parsed.query or parsed.fragment or not 0 < timeout <= 30 or not math.isfinite(timeout):
                raise ValueError()
            _ = parsed.port
        except (ValueError, TypeError):
            raise TransportError("Origen de plataforma no válido.") from None
        self.origin = origin.rstrip("/")
        self.timeout = timeout
        self._jar = http.cookiejar.CookieJar()
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(), urllib.request.HTTPCookieProcessor(self._jar))

    def _request(self, path, payload=None):
        # Paths are literals at call sites, never user/model URLs.
        stage = {"/api/auth/sign-in/email": Stage.LOGIN,
                 "/api/agent/bootstrap": Stage.BOOTSTRAP,
                 "/api/agent/tools": Stage.TOOL}[path]
        data = None if payload is None else json.dumps(payload, allow_nan=False).encode()
        request_id = str(uuid4())
        headers = {"Accept": "application/json", "Origin": self.origin, "Cache-Control": "no-store", "X-Request-ID": request_id}
        def failure(category, message="No se pudo validar la respuesta de la plataforma.", status=None):
            return TransportError(message, Diagnostic(stage, category, request_id, status))
        if data is not None:
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.origin + path, data=data, headers=headers)
        deadline = time.monotonic() + self.timeout
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                if response.status != 200:
                    raise failure(Category.HTTP_STATUS, status=response.status)
                if response.headers.get_content_type() != "application/json":
                    raise ValueError()
                chunks, size = [], 0
                while True:
                    if time.monotonic() >= deadline:
                        raise TimeoutError()
                    chunk = response.read1(min(8192, MAX_BODY + 1 - size))
                    if not chunk:
                        break
                    chunks.append(chunk)
                    size += len(chunk)
                    if size > MAX_BODY:
                        raise ValueError()
                if time.monotonic() >= deadline:
                    raise TimeoutError()
                raw = b"".join(chunks)
                result = strict_json(raw.decode("utf-8"))
                if not isinstance(result, dict) or "error" in result:
                    raise ValueError()
                if stage is Stage.BOOTSTRAP:
                    return Bootstrap.model_validate(result)
                if stage is Stage.TOOL:
                    schema = SearchResult if payload["name"] == "search_public_posts" else BusinessResult
                    return schema.model_validate(result)
                return result
        except TimeoutError:
            raise failure(Category.TIMEOUT, "La plataforma no respondió dentro del tiempo límite.") from None
        except urllib.error.HTTPError as error:
            status = error.code if type(error.code) is int and 100 <= error.code <= 599 else None
            error.close()
            raise failure(Category.HTTP_STATUS, status=status) from None
        except urllib.error.URLError as error:
            if isinstance(error.reason, TimeoutError):
                raise failure(Category.TIMEOUT, "La plataforma no respondió dentro del tiempo límite.") from None
            raise failure(Category.NETWORK) from None
        except (http.client.HTTPException, OSError):
            raise failure(Category.NETWORK) from None
        except (ValueError, TypeError, RecursionError):
            message = "Configuración de plataforma no compatible." if stage is Stage.BOOTSTRAP else "Herramienta o respuesta no compatible." if stage is Stage.TOOL else "No se pudo validar la respuesta de la plataforma."
            raise failure(Category.INVALID_RESPONSE, message) from None

    def login(self, email: str, password: str):
        if not email or len(email) > 320 or not password or len(password) > 4096:
            raise TransportError("Credenciales no válidas.")
        self._request("/api/auth/sign-in/email", {"email": email, "password": password})
        # Auth response/token is discarded; bootstrap verifies the actual session.

    def bootstrap(self):
        try:
            return Bootstrap.model_validate(self._request("/api/agent/bootstrap"))
        except ValidationError:
            raise TransportError("Configuración de plataforma no compatible.", Diagnostic(Stage.BOOTSTRAP, Category.INVALID_RESPONSE)) from None

    def read(self, name, arguments):
        try:
            args = validate_arguments(name, arguments)
            payload = {"name": name, "arguments": args}
        except (ValidationError, ValueError, TypeError):
            raise TransportError("Herramienta o respuesta no compatible.", Diagnostic(Stage.TOOL, Category.INVALID_ARGUMENTS)) from None
        try:
            return BusinessResult.model_validate(self._request("/api/agent/tools", payload)).model_dump(exclude_unset=True)
        except ValidationError:
            raise TransportError("Herramienta o respuesta no compatible.", Diagnostic(Stage.TOOL, Category.INVALID_RESPONSE)) from None

    def search(self, arguments):
        try:
            args = SearchArguments.model_validate(arguments)
            payload = SearchRequest(name="search_public_posts", arguments=args).model_dump()
        except ValidationError:
            raise TransportError("Herramienta o respuesta no compatible.", Diagnostic(Stage.TOOL, Category.INVALID_ARGUMENTS)) from None
        try:
            return SearchResult.model_validate(self._request("/api/agent/tools", payload)).model_dump()
        except ValidationError:
            raise TransportError("Herramienta o respuesta no compatible.", Diagnostic(Stage.TOOL, Category.INVALID_RESPONSE)) from None
