"""Closed, bounded diagnostics. Never format exception text or remote metadata."""
from dataclasses import dataclass
from enum import Enum
from uuid import UUID


class Stage(Enum):
    LOGIN = "login"
    BOOTSTRAP = "bootstrap"
    TOOL = "tool"
    OPENAI = "openai"
    TURN = "turn"


class Category(Enum):
    TIMEOUT = "timeout"
    HTTP_STATUS = "http_status"
    INVALID_RESPONSE = "invalid_response"
    INVALID_ARGUMENTS = "invalid_arguments"
    NETWORK = "network"
    PROVIDER = "provider"
    UNUSABLE_DECISION = "unusable_decision"


@dataclass(frozen=True)
class Diagnostic:
    stage: Stage
    category: Category
    request_id: str | None = None
    status: int | None = None

    def __post_init__(self):
        if not isinstance(self.stage, Stage) or not isinstance(self.category, Category):
            raise ValueError("Invalid diagnostic")
        if self.request_id is not None and (type(self.request_id) is not str or str(UUID(self.request_id)) != self.request_id):
            raise ValueError("Invalid request ID")
        if self.status is not None and (type(self.status) is not int or not 100 <= self.status <= 599):
            raise ValueError("Invalid status")


# Compatibility for existing fixed application errors, never arbitrary exception text.
_LEGACY = frozenset({
    "Origen de plataforma no válido.", "Credenciales no válidas.",
    "La plataforma no respondió dentro del tiempo límite.",
    "No se pudo validar la respuesta de la plataforma.",
    "Configuración de plataforma no compatible.", "Herramienta o respuesta no compatible.",
    "El agente está deshabilitado por administración.",
    "La identidad cambió durante el turno. Repite la consulta.",
    "Las capacidades cambiaron. Repite la consulta.",
    "Se agotó el tiempo del turno.", "Se alcanzó el límite de llamadas.",
    "El contexto excede el límite seguro.", "Respuesta no válida o demasiado extensa.",
    "La consulta debe tener entre 1 y 4000 caracteres.",
    "OpenAI no respondió dentro del tiempo límite.",
    "No se pudo completar la solicitud a OpenAI.",
    "OpenAI devolvió una decisión no utilizable.",
})


class SafeError(Exception):
    def __init__(self, message, diagnostic=None):
        super().__init__(message)
        self.safe_message = message if type(message) is str and message in _LEGACY else None
        self.diagnostic = diagnostic


def format_error(error, fallback):
    if not isinstance(error, SafeError) or error.safe_message not in _LEGACY:
        return fallback
    message = error.safe_message
    diagnostic = error.diagnostic
    if type(diagnostic) is Diagnostic:
        parts = [f"etapa={diagnostic.stage.value}", f"categoría={diagnostic.category.value}"]
        if diagnostic.status is not None:
            parts.append(f"estado={diagnostic.status}")
        if diagnostic.request_id is not None:
            parts.append(f"request_id={diagnostic.request_id}")
        message += " [" + "; ".join(parts) + "]"
    return message


def openai_error(category):
    message = {
        Category.TIMEOUT: "OpenAI no respondió dentro del tiempo límite.",
        Category.PROVIDER: "No se pudo completar la solicitud a OpenAI.",
        Category.UNUSABLE_DECISION: "OpenAI devolvió una decisión no utilizable.",
    }[category]
    return SafeError(message, Diagnostic(Stage.OPENAI, category))
