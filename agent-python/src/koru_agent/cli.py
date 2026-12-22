"""Spanish terminal UI; offline argparse/help and synthetic default."""
import argparse
import getpass
import json
import os
import sys
from pathlib import Path

from .privacy import disable_tracing
from .diagnostics import format_error


def _turn_timeout(value):
    try:
        seconds = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError("debe ser un entero entre 30 y 300 segundos") from None
    if not 30 <= seconds <= 300:
        raise argparse.ArgumentTypeError("debe estar entre 30 y 300 segundos")
    return seconds


def parser():
    p = argparse.ArgumentParser(description="Agente Koru por terminal. Demo sintética sin red por defecto.")
    p.add_argument("--mode", choices=["demo", "platform"], default="demo", help="platform activa inicio de sesión y llamadas pagas OpenAI")
    p.add_argument("--origin", help="Origen fijo HTTPS de Koru (HTTP solo localhost)")
    p.add_argument("--turn-timeout", type=_turn_timeout, default=120, metavar="SEGUNDOS", help="Presupuesto total por consulta en modo platform: 30–300 segundos (por defecto: 120); OpenAI espera hasta 30 segundos por llamada, sin reintentos")
    p.add_argument("--semantic", action="store_true", help="Habilitar envíos de conocimiento aprobado a embeddings text-embedding-3-small (solo platform)")
    p.epilog = "Comandos: /reset (limpia contexto y preferencias fijadas; próxima operación obtiene la publicación actual), /exit, /borrador (LangMem, solo platform; nunca publica). Credenciales: KORU_EMAIL, KORU_PASSWORD, OPENAI_API_KEY; carga agent-python/.env sin sobrescribir el entorno; nunca argumentos. Sin historial persistente. Herramientas de solo lectura según permisos de plataforma: hasta 3 consultas/4 llamadas al modelo (legado: 1/2). Resultados de consultas enviados a OpenAI para responder con el estilo configurado, incluidos datos de alumnos, familias y cuentas; no se guardan en historial ni borradores. Errores con diagnóstico automático saneado por etapa/categoría y X-Request-ID de plataforma; sin reintentos."
    return p


def main(argv=None):
    disable_tracing()
    args = parser().parse_args(argv)
    interactive = sys.stdin.isatty() and sys.stdout.isatty()
    if args.mode == "demo" and (args.semantic or args.origin):
        print("Error: --origin y --semantic requieren --mode platform.", file=sys.stderr)
        return 2
    agent = drafts = None
    try:
        if args.mode == "platform":
            from dotenv import dotenv_values
            # Fixed package-local path: never search the cwd or Next.js parent env.
            values = dotenv_values(Path(__file__).resolve().parents[2] / ".env", interpolate=False)
            email, password, key = (
                os.environ.get(name, values.get(name) or "")
                for name in ("KORU_EMAIL", "KORU_PASSWORD", "OPENAI_API_KEY")
            )
            # Do not export file contents into the process or retain unrelated keys.
            values.clear()
            if interactive:
                email = email or input("Correo de administrador: ")
                password = password or getpass.getpass("Contraseña: ")
                key = key or getpass.getpass("Clave OpenAI: ")
            if not email or not password or not key:
                print("Error: faltan credenciales KORU_EMAIL, KORU_PASSWORD u OPENAI_API_KEY.", file=sys.stderr)
                return 2
            if not args.origin:
                print("Error: --origin es obligatorio en modo platform.", file=sys.stderr)
                return 2
            from .transport import PlatformClient, TransportError
            try:
                # Local Next.js compilation and database wake-up can delay startup.
                platform = PlatformClient(args.origin, timeout=30)
                platform.login(email, password)
                password = ""
                bootstrap = platform.bootstrap()
            except TransportError as error:
                print("Error: " + format_error(error, "no se pudo iniciar una sesión segura con la plataforma."), file=sys.stderr)
                return 2
            finally:
                password = ""
            # Subsequent turns retain their original bounded network budget.
            platform.timeout = 10
            if not bootstrap.settings.enabled:
                print("Error: el agente está deshabilitado por administración.", file=sys.stderr)
                return 2
            from .core import Agent
            from .providers import DraftService, OpenAIModel
            from .retrieval import Retriever
            provider = OpenAIModel(key)
            agent = Agent(platform, provider, Retriever(provider.embed if args.semantic else None), turn_timeout=args.turn_timeout)
            drafts = DraftService(provider)
            print("Modo real: OpenAI recibe consultas, contexto acotado y resultados de herramientas, incluidos datos de alumnos, familias y cuentas. Sin historial persistente.", file=sys.stderr)
            if not args.semantic:
                print("Recuperación semántica deshabilitada; solo coincidencias de palabras.", file=sys.stderr)
        while True:
            try:
                if interactive:
                    print("Koru> ", end="", flush=True)
                line = sys.stdin.readline(4002)
                if not line:
                    raise EOFError()
            except EOFError:
                return 0
            if len(line.rstrip("\r\n")) > 4000:
                # Discard the remainder without ever accumulating an unbounded input line.
                while line and not line.endswith("\n"):
                    line = sys.stdin.readline(4002)
                print("Error: la consulta debe tener como máximo 4000 caracteres.", file=sys.stderr)
                continue
            line = line.strip()
            if not line:
                continue
            if line == "/exit":
                return 0
            if line == "/reset":
                if agent:
                    agent.reset()
                print("Conversación reiniciada.")
            elif line == "/borrador":
                if not agent:
                    print("Borradores no disponibles en demo sintética.")
                else:
                    try:
                        results = agent.drafts(drafts)
                        print("Borradores sin aprobar (no publicados): " + json.dumps([d.model_dump() for d in results], ensure_ascii=True))
                    except Exception as error:
                        print("Error: " + format_error(error, "no se pudo extraer el borrador de forma segura."), file=sys.stderr)
            elif line.startswith("/"):
                print("Comando no disponible. Usa /reset, /borrador o /exit.")
            elif len(line) > 4000:
                print("Error: la consulta debe tener como máximo 4000 caracteres.", file=sys.stderr)
            elif agent:
                try:
                    print(agent.turn(line))
                except Exception as error:
                    print("Error: " + format_error(error, "no se pudo completar el turno de forma segura."), file=sys.stderr)
            else:
                safe = "".join(c for c in line if c.isprintable())
                print("Demo sintética: " + safe)
    except KeyboardInterrupt:
        return 130
    except Exception:
        print("Error: no se pudo iniciar una sesión segura con la plataforma.", file=sys.stderr)
        return 2
