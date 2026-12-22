"""Closed initial-eleven wire contracts; no authority, database or provider access.

Domains intentionally remain bounded JSON projections until backend DTOs freeze.
Money is preserved as decimal text, never calculated or converted to floats here.
"""
import json
import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator, model_validator
from .models import StrictModel, SearchArguments

ID = Annotated[str, StringConstraints(min_length=1, max_length=128)]
Query = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class Page(StrictModel):
    page: int = Field(default=1, ge=1, le=1000)
    page_size: int = Field(default=10, ge=1, le=10)


class StudentSearch(Page):
    query: Query | None = None
    group_id: ID | None = None

    @model_validator(mode='after')
    def require_filter(self):
        if self.query is None and self.group_id is None:
            raise ValueError('Provide query or group_id')
        return self

    @field_validator('query', 'group_id', mode='before')
    @classmethod
    def no_null(cls, value):
        if value is None:
            raise ValueError('Omit optional keys instead of null')
        return value


class FamilySearch(Page):
    query: Query


class Groups(Page):
    query: Query | None = None

    @field_validator('query', mode='before')
    @classmethod
    def no_null(cls, value):
        if value is None:
            raise ValueError('Omit optional keys instead of null')
        return value


class StudentID(StrictModel):
    student_id: ID


class FamilyID(StrictModel):
    family_id: ID


class FamilyPage(Page):
    family_id: ID


class EventID(StrictModel):
    event_id: ID


class CalendarSearch(Page):
    start: str
    end: str

    @model_validator(mode='after')
    def valid_range(self):
        for value in (self.start, self.end):
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
                raise ValueError('Invalid calendar date')
        if not 0 < (date.fromisoformat(self.end) - date.fromisoformat(self.start)).days <= 93:
            raise ValueError('Invalid calendar range')
        return self


class Catalog(StrictModel):
    catalog: Literal['student_statuses', 'account_entry_types', 'payment_methods', 'calendar_event_statuses']


ARGUMENT_MODELS = {
    'search_students': StudentSearch,
    'get_student_overview': StudentID,
    'search_families': FamilySearch,
    'get_family_overview': FamilyID,
    'list_groups': Groups,
    'search_calendar_events': CalendarSearch,
    'get_calendar_event': EventID,
    'get_family_account_summary': FamilyID,
    'list_family_account_entries': FamilyPage,
    'list_family_payments': FamilyPage,
    'get_domain_catalog': Catalog,
}
LOOKUPS = {'search_students', 'search_families', 'search_calendar_events', 'list_groups'}


def validate_arguments(name, arguments):
    if name not in ARGUMENT_MODELS:
        raise ValueError('Unavailable tool')
    return ARGUMENT_MODELS[name].model_validate(arguments).model_dump(exclude_none=True)


def tool_catalog(capabilities):
    """Provider-visible definitions contain only the freshly advertised registry."""
    models = {'search_public_posts': SearchArguments, **ARGUMENT_MODELS}
    return json.dumps([
        {'name': name, 'arguments': models[name].model_json_schema()}
        for name in capabilities if name in models
    ], ensure_ascii=True)


class Source(StrictModel):
    system: Literal['koru']
    queried_at: Annotated[str, StringConstraints(max_length=40)]

    @field_validator('queried_at')
    @classmethod
    def timestamp(cls, value):
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})', value):
            raise ValueError('Expected ISO8601 timestamp with timezone')
        datetime.fromisoformat(value.replace('Z', '+00:00'))
        return value


class Pagination(StrictModel):
    page: int = Field(ge=1, le=1000)
    page_size: int = Field(ge=1, le=10)
    total: int = Field(ge=0, le=9007199254740991)
    has_more: bool


_DECIMAL = re.compile(r'-?\d{1,30}(?:\.\d{1,10})?\Z')
_MONEY = {'amount', 'balance', 'subtotal', 'credit', 'debit', 'paid', 'price', 'cost', 'discount', 'debt', 'due'}


def _money_key(key):
    tokens = re.sub(r'([a-z])([A-Z])', r'\1_\2', key).lower().split('_')
    # Metadata such as paidAt, creditCount or amountCurrency is not money.
    if set(tokens) & {'at', 'date', 'count', 'currency', 'unit', 'id', 'status', 'state', 'method', 'name', 'type'}:
        return False
    return bool(set(tokens) & _MONEY)


def bounded_data(value):
    nodes = 0
    def visit(item, depth=0, key=''):
        nonlocal nodes
        nodes += 1
        if nodes > 1000 or depth > 6:
            raise ValueError('Result tree too large')
        if item is None:
            return
        if _money_key(key) and not isinstance(item, (dict, list)):
            if not isinstance(item, str) or not _DECIMAL.fullmatch(item):
                raise ValueError('Money must be finite decimal text')
        if type(item) in (bool, int):
            if type(item) is int and abs(item) > 9007199254740991:
                raise ValueError('Integer too large')
        elif isinstance(item, str):
            if len(item) > 2000:
                raise ValueError('String too large')
        elif isinstance(item, list):
            if len(item) > 100:
                raise ValueError('Array too large')
            for child in item:
                visit(child, depth + 1)
        elif isinstance(item, dict):
            if len(item) > 100:
                raise ValueError('Object too large')
            for name, child in item.items():
                if not isinstance(name, str) or not 1 <= len(name) <= 80:
                    raise ValueError('Invalid key')
                visit(child, depth + 1, name)
        else:
            # Decimal values must be strings, not JSON binary floats.
            raise ValueError('Unsupported JSON value')
    if value is not None and not isinstance(value, (dict, list)):
        raise ValueError('Expected projected object or array')
    visit(value)
    if len(json.dumps(value, ensure_ascii=False)) > 7000:
        raise ValueError('Result exceeds render budget')
    return value


class BusinessResult(StrictModel):
    status: Literal['ok', 'no_matches', 'not_found', 'unavailable', 'needs_clarification']
    data: object
    source: Source
    pagination: Pagination | None = None

    @field_validator('data')
    @classmethod
    def safe_data(cls, value):
        return bounded_data(value)

    @field_validator('pagination', mode='before')
    @classmethod
    def no_null(cls, value):
        if value is None:
            raise ValueError('Omit optional pagination')
        return value


def candidates(result):
    """Only IDs and labels may re-enter a lookup workflow; never entire rows."""
    data = result.data
    if isinstance(data, dict):
        for key in ('items', 'students', 'families', 'events', 'groups'):
            if isinstance(data.get(key), list):
                data = data[key]
                break
    if not isinstance(data, list) or not 1 <= len(data) <= 10:
        return []
    output = []
    for row in data:
        if not isinstance(row, dict) or not isinstance(row.get('id'), str) or not 1 <= len(row['id']) <= 128:
            return []
        label = next((row[k].strip() for k in ('name', 'title', 'display_name', 'full_name')
                      if isinstance(row.get(k), str) and row[k].strip()), '')
        if not label:
            label = ' '.join(row[k].strip() for k in ('first_name', 'last_name')
                             if isinstance(row.get(k), str) and row[k].strip())
        if not label:
            return []
        output.append({'id': row['id'], 'label': label[:200]})
    return output


def render_result(result):
    # Serialize source independently; no model can edit provenance or money.
    labels = {'ok': 'Consulta de solo lectura', 'no_matches': 'Sin coincidencias',
              'not_found': 'No encontrado', 'unavailable': 'Consulta no disponible',
              'needs_clarification': 'Precisa tu consulta'}
    payload = {'data': result.data}
    if result.pagination is not None:
        payload['pagination'] = result.pagination.model_dump()
    return (f'{labels[result.status]}\nFuente: {result.source.system}; fecha de consulta: {result.source.queried_at}\n'
            + json.dumps(payload, ensure_ascii=False, sort_keys=True))
