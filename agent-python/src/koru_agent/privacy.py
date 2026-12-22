"""Disable inherited external tracing before any LangChain/LangMem imports."""
import os


def disable_tracing():
    for key in list(os.environ):
        if key.startswith(("LANGCHAIN_", "LANGSMITH_", "OTEL_")):
            os.environ.pop(key, None)
    os.environ.update({
        "LANGCHAIN_TRACING": "false", "LANGCHAIN_TRACING_V2": "false",
        "LANGSMITH_TRACING": "false", "LANGSMITH_TRACING_V2": "false",
        "OTEL_SDK_DISABLED": "true",
    })
