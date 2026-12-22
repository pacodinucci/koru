"""Strict, finite L4 wire models. No platform identity is forwarded to the LLM."""
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_serializer, SerializerFunctionWrapHandler


class StrictModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


Identifier = Annotated[str, StringConstraints(min_length=1, max_length=160)]


class Actor(StrictModel):
    id: Identifier
    name: Annotated[str, StringConstraints(max_length=200)]


class Settings(StrictModel):
    enabled: bool
    model: Literal["gpt-4.1-mini", "gpt-4.1", "gpt-6-luna"]
    instructions: Annotated[str, StringConstraints(max_length=8000)]
    version: int = Field(ge=0)


class Knowledge(StrictModel):
    id: Identifier
    revision: int = Field(ge=1)
    title: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]


Capability = Literal[
    'search_public_posts', 'search_students', 'get_student_overview',
    'search_families', 'get_family_overview', 'list_groups',
    'search_calendar_events', 'get_calendar_event', 'get_family_account_summary',
    'list_family_account_entries', 'list_family_payments', 'get_domain_catalog',
]


# ECMAScript trim whitespace, matching the publication service's nonblank check.
_JS_WHITESPACE = "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


class IdentityFields(StrictModel):
    name: Annotated[str, StringConstraints(max_length=100)]
    presentation: Annotated[str, StringConstraints(max_length=1000)]
    tone: Annotated[str, StringConstraints(max_length=200)]
    response_length: Annotated[str, StringConstraints(max_length=200)]
    additional_guidelines: Annotated[str, StringConstraints(max_length=2000)]

    @field_validator('name', 'presentation', 'tone', 'response_length')
    @classmethod
    def nonblank(cls, value):
        if not value.strip(_JS_WHITESPACE):
            raise ValueError('Publication field must not be blank')
        return value


class PublishedIdentity(StrictModel):
    publication_id: Annotated[str, StringConstraints(max_length=128)]
    revision: int = Field(ge=1, lt=2147483647)
    fields: IdentityFields

    @field_validator('publication_id')
    @classmethod
    def nonblank(cls, value):
        if not value.strip(_JS_WHITESPACE):
            raise ValueError('Publication ID must not be blank')
        return value


class Bootstrap(StrictModel):
    actor: Actor
    settings: Settings
    knowledge: list[Knowledge] = Field(max_length=50)
    capabilities: list[Capability] | None = Field(default=None, max_length=12)
    published_identity: PublishedIdentity | None = None

    @field_validator('published_identity', mode='before')
    @classmethod
    def explicit_publication(cls, value):
        if value is None:
            raise ValueError('Publication must be omitted rather than null')
        return value

    @model_serializer(mode='wrap')
    def serialize_bootstrap(self, handler: SerializerFunctionWrapHandler):
        data = handler(self)
        if self.capabilities is None:
            data.pop('capabilities', None)
        if self.published_identity is None:
            data.pop('published_identity', None)
        return data

    @field_validator('capabilities', mode='before')
    @classmethod
    def explicit_capabilities(cls, value):
        # Omission is legacy; an explicit null is not an advertised list.
        if not isinstance(value, list) or any(not isinstance(v, str) for v in value) or len(value) != len(set(value)):
            raise ValueError('Invalid capability list')
        return value


class SearchArguments(StrictModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    limit: int = Field(ge=1, le=10)


class SearchRequest(StrictModel):
    name: Literal["search_public_posts"]
    arguments: SearchArguments


class Post(StrictModel):
    id: Identifier
    title: Annotated[str, StringConstraints(max_length=300)]
    slug: Annotated[str, StringConstraints(max_length=300)]
    excerpt: Annotated[str, StringConstraints(max_length=2000)]


class SearchResult(StrictModel):
    status: Literal["ok"]
    items: list[Post] = Field(max_length=10)


class KnowledgeDraft(StrictModel):
    """A suggestion, never an approved/published knowledge record."""
    title: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]
