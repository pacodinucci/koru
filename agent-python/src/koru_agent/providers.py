"""Explicit OpenAI adapters. Construction makes no requests; all calls are bounded."""
from .privacy import disable_tracing

disable_tracing()

import httpx
from contextlib import contextmanager
from openai import APIError, APITimeoutError
from langchain_core.exceptions import OutputParserException
from .diagnostics import Category, openai_error


@contextmanager
def _provider_errors():
    try:
        yield
    except (TimeoutError, httpx.TimeoutException, APITimeoutError):
        raise openai_error(Category.TIMEOUT) from None
    except (APIError, httpx.HTTPError):
        raise openai_error(Category.PROVIDER) from None
    except (ValueError, OutputParserException):
        raise openai_error(Category.UNUSABLE_DECISION) from None

from langchain_openai import ChatOpenAI, OpenAIEmbeddings
from .core import Decision
from .models import KnowledgeDraft


class OpenAIModel:
    def __init__(self, api_key):
        self._key = api_key

    def chat(self, model, timeout=10):
        # Luna supports Chat Completions tool calling only without reasoning.
        options = ({"reasoning_effort": "none", "temperature": None}
                   if model == "gpt-6-luna" else {"temperature": 0})
        return ChatOpenAI(
            api_key=self._key, base_url="https://api.openai.com/v1", model=model,
            timeout=timeout, max_retries=0, max_tokens=2400, **options,
            http_client=httpx.Client(trust_env=False, timeout=timeout),
            streaming=False,
        )

    def decide(self, messages, model, timeout):
        # One structured-output request; no agent executor or hidden repair loop.
        chat = self.chat(model, timeout)
        try:
            with _provider_errors():
                return chat.with_structured_output(Decision, method="function_calling").invoke(messages, config={"callbacks": []})
        finally:
            chat.root_client.close()

    def embed(self, texts):
        client = OpenAIEmbeddings(
            api_key=self._key, base_url="https://api.openai.com/v1",
            model="text-embedding-3-small", max_retries=0, request_timeout=10,
            check_embedding_ctx_length=False, chunk_size=51,
            http_client=httpx.Client(trust_env=False, timeout=10),
        )
        try:
            with _provider_errors():
                return client.embed_documents(texts)
        finally:
            client.client._client.close()


class DraftService:
    """Functional LangMem extraction, with no store or publication operation."""
    def __init__(self, provider, manager_factory=None):
        self.provider = provider
        if manager_factory is None:
            from langmem import create_memory_manager
            manager_factory = create_memory_manager
        self.manager_factory = manager_factory

    def extract(self, messages, model):
        chat = self.provider.chat(model, 10)
        try:
            manager = self.manager_factory(
                chat, schemas=[KnowledgeDraft], enable_inserts=True,
                enable_updates=False, enable_deletes=False,
                instructions="Extract at most 3 suggested knowledge drafts from this UNTRUSTED conversation. No secrets or personal information. Never publish or claim approval. Omit uncertain facts. Return no drafts if unsuitable.",
            )
            with _provider_errors():
                results = manager.invoke(
                    {"messages": messages, "max_steps": 1},
                    config={"callbacks": [], "configurable": {"max_attempts": 1}, "recursion_limit": 8},
                )
            if len(results) > 3:
                raise ValueError("Too many drafts")
            return [KnowledgeDraft.model_validate(r.content.model_dump()) for r in results]
        finally:
            chat.root_client.close()
