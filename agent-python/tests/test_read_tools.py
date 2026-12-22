"""Offline public-boundary tests: no database, provider, or real HTTP."""
import copy
import pytest
from pydantic import ValidationError

from koru_agent.models import Bootstrap
from koru_agent.read_tools import ARGUMENT_MODELS, BusinessResult, validate_arguments
from koru_agent.core import Agent, AgentError, Decision
from koru_agent.transport import PlatformClient, TransportError
from test_core import Model, Platform, bootstrap

CASES = {
    'search_students': {'query': 'Ana'},
    'get_student_overview': {'student_id': 's1'},
    'search_families': {'query': 'Pérez'},
    'get_family_overview': {'family_id': 'f1'},
    'list_groups': {},
    'search_calendar_events': {'start': '2026-01-01', 'end': '2026-04-04'},
    'get_calendar_event': {'event_id': 'e1'},
    'get_family_account_summary': {'family_id': 'f1'},
    'list_family_account_entries': {'family_id': 'f1'},
    'list_family_payments': {'family_id': 'f1'},
    'get_domain_catalog': {'catalog': 'payment_methods'},
}
SOURCE = {'system': 'koru', 'queried_at': '2026-01-01T12:00:00.000Z'}
def result(data=None, status='ok'):
    return {'status': status, 'data': data, 'source': SOURCE}

class BusinessPlatform(Platform):
    capabilities = list(CASES) + ['search_public_posts']
    def __init__(self):
        super().__init__()
        self.rows = {'balance': '1234567890.10', 'currency': 'ARS'}
        self.mutations = 0
        self.response = result(self.rows)
    def bootstrap(self):
        payload = super().bootstrap().model_dump(exclude_unset=True)
        payload['capabilities'] = self.capabilities
        return Bootstrap.model_validate(payload)
    def read(self, name, arguments):
        self.calls.append((name, arguments))
        return copy.deepcopy(self.response)

@pytest.mark.parametrize('name,args', CASES.items())
def test_closed_arguments_and_transport_public_boundary(name, args):
    assert set(ARGUMENT_MODELS) == set(CASES)
    client = PlatformClient('http://127.0.0.1')
    requests = []
    client._request = lambda path, payload: requests.append((path, payload)) or result({})
    stored = copy.deepcopy(args)
    assert client.read(name, args) == result({})
    assert requests[0][0] == '/api/agent/tools'
    assert requests[0][1]['name'] == name
    assert args == stored
    before = len(requests)
    for bad in [{**args, 'actor': 'admin'}, {**args, 'page': True}, {**args, 'extra': 1}]:
        with pytest.raises(TransportError):
            client.read(name, bad)
    assert len(requests) == before

@pytest.mark.parametrize('name,args', [
    ('search_students', {'query': ' '}), ('search_families', {'query': 1}),
    ('get_student_overview', {'student_id': 'x'*129}),
    ('list_groups', {'page': 1001}), ('list_groups', {'page_size': 11}),
    ('list_groups', {'query': None}),
    ('search_calendar_events', {'start':'2026-02-30','end':'2026-03-01'}),
    ('search_calendar_events', {'start':'2026-01-01','end':'2026-04-05'}),
    ('search_calendar_events', {'start':'2026-01-01','end':'2026-01-01'}),
    ('get_domain_catalog', {'catalog':'private_medical'}),
])
def test_invalid_arguments(name, args):
    with pytest.raises((ValidationError, ValueError)):
        validate_arguments(name, args)

def test_bootstrap_legacy_and_closed_capabilities():
    payload = bootstrap().model_dump(exclude_unset=True)
    assert Bootstrap.model_validate(payload).capabilities is None
    for capabilities in [['delete_student'], ['search_students']*2, [1], 'search_students', None]:
        with pytest.raises(ValidationError):
            Bootstrap.model_validate({**payload, 'capabilities': capabilities})
    assert Bootstrap.model_validate({**payload, 'capabilities': []}).capabilities == []

@pytest.mark.parametrize('bad', [
    {**result({}), 'source': {'system':'other','queried_at':SOURCE['queried_at']}},
    {**result({}), 'source': {'system':'koru','queried_at':'today'}},
    result({'balance': 1.2}), result({'balance':'NaN'}), result({'balance':'1e12'}),
    result({'x':float('inf')}), result({'x':'x'*2001}), result([{}]*101),
    {**result({}), 'extra':True}, result({'x':[[[[[[[{}]]]]]]]}),
])
def test_response_rejects_unbounded_or_lossy_data(bad):
    with pytest.raises((ValidationError, ValueError)):
        BusinessResult.model_validate(bad)

@pytest.mark.parametrize('name', CASES)
def test_business_result_is_model_authored_and_never_extractable(name):
    p = BusinessPlatform()
    expected = 'Saldo: 1234567890.10 ARS. Fuente: koru; ' + SOURCE['queried_at']
    m = Model(Decision(tool=name, arguments=CASES[name]), Decision(answer=expected))
    a = Agent(p, m)
    saved = copy.deepcopy(p.rows)
    output = a.turn('consulta')
    assert '1234567890.10' in output and SOURCE['queried_at'] in output and 'koru' in output
    assert len(m.calls) == 2 and a.history == []
    assert p.rows == saved and p.mutations == 0 and len(p.calls) == 1
    assert a.drafts(object()) == []

def test_unknown_unadvertised_failure_and_ambiguity_never_execute_or_store():
    for name in ['delete_student', 'get_family_account_summary']:
        p = BusinessPlatform(); p.capabilities = ['search_students']
        a = Agent(p, Model(Decision(tool=name, arguments={}), Decision(answer='La herramienta no está disponible.')))
        assert 'no está disponible' in a.turn('consulta')
        assert p.calls == [] and a.history == [] and p.mutations == 0
    p = BusinessPlatform(); p.response = result([{'id':'a','name':'Ana'}, {'id':'b','name':'Ana'}])
    a = Agent(p, Model(Decision(tool='search_students', arguments={'query':'Ana'}), Decision(clarification='Precisa cuál Ana.')))
    assert 'Precisa' in a.turn('busca Ana')
    assert len(p.calls) == 1 and a.history == [] and p.mutations == 0


def test_lookup_then_summary_verified_model_data_and_filtered_catalog():
    p = BusinessPlatform(); p.capabilities = ['search_families','get_family_account_summary']
    class Workflow(Model):
        def decide(self, messages, model, timeout):
            if self.calls:
                assert 'f1' in str(messages) and 'DO_NOT_SEND' in str(messages)
                p.response = result(p.rows)
            return super().decide(messages, model, timeout)
    p.response = result([{'id':'f1','name':'Pérez','private_detail':'DO_NOT_SEND'}])
    m = Workflow(Decision(tool='search_families', arguments={'query':'Pérez'}),
                 Decision(tool='get_family_account_summary', arguments={'family_id':'f1'}),
                 Decision(answer='Saldo 1234567890.10 ARS'))
    a = Agent(p,m)
    assert '1234567890.10' in a.turn('cuenta Pérez')
    assert len(m.calls) == 3 and len(p.calls) == 2 and a.history == []
    controls = m.calls[0][0][0]['content']
    assert 'family_id' in controls and 'get_student_overview' not in controls


def test_tool_failure_and_mid_turn_actor_or_disable_no_followup_send():
    for change in ['failure','actor','disabled']:
        p = BusinessPlatform()
        class Changing(Model):
            def decide(self, *args):
                reply = super().decide(*args)
                if change == 'disabled': p.enabled = False
                if change == 'actor':
                    original = p.bootstrap
                    def switched():
                        b = original(); b.actor.id = 'different'; return b
                    p.bootstrap = switched
                if change == 'failure':
                    def broken(*args): raise RuntimeError('private secret')
                    p.read = broken
                return reply
        m = Changing(Decision(tool='get_family_account_summary',arguments={'family_id':'f1'}))
        a = Agent(p,m)
        with pytest.raises(AgentError): a.turn('cuenta')
        assert a.history == [] and len(m.calls) == 1 and p.calls == [] and p.mutations == 0


@pytest.mark.parametrize('status', ['no_matches','not_found','unavailable','needs_clarification'])
def test_explicit_business_outcomes_keep_null_and_source_without_history(status):
    p = BusinessPlatform(); p.response = result(None, status)
    text = 'Sin datos: null. Fuente: koru; ' + SOURCE['queried_at']
    reply = Decision(clarification=text) if status == 'needs_clarification' else Decision(answer=text)
    m = Model(Decision(tool='get_family_account_summary',arguments={'family_id':'missing'}), reply)
    a = Agent(p,m)
    saved = copy.deepcopy(p.rows)
    output = a.turn('consulta')
    assert SOURCE['queried_at'] in output and 'null' in output
    assert len(m.calls) == 2 and len(p.calls) == 1 and a.history == []
    assert p.rows == saved and p.mutations == 0


def test_boundaries_and_pagination_decimal_metadata_preserved():
    assert validate_arguments('list_groups',{}) == {'page':1,'page_size':10}
    assert validate_arguments('search_students',{'query':' Ana ','group_id':'x'*128,'page':1000,'page_size':1}) == {
        'query':'Ana','group_id':'x'*128,'page':1000,'page_size':1}
    assert validate_arguments('search_calendar_events',{'start':'2024-02-29','end':'2024-03-01'})['end'] == '2024-03-01'
    payload = {**result({'amount':'-0.00','paidAt':'2026-01-01','creditCount':2}),
               'pagination': {'page':1,'page_size':10,'total':25,'has_more':True}}
    assert BusinessResult.model_validate(payload).model_dump() == payload


@pytest.mark.parametrize('name,args,row', [
    ('search_students', {'query':'Ana'}, {'id':'s1','first_name':'Ana','last_name':'Pérez'}),
    ('search_families', {'query':'Pérez'}, {'id':'f1','name':'Pérez'}),
    ('list_groups', {}, {'id':'g1','name':'Robles'}),
    ('search_calendar_events', {'start':'2026-01-01','end':'2026-01-02'}, {'id':'e1','title':'Encuentro'}),
])
@pytest.mark.parametrize('next_decision', [Decision(answer='Saldo inventado: 500'),
    Decision(clarification='Saldo inventado: 500'),
    Decision(tool='search_public_posts',arguments={'query':'private f1','limit':1})])
def test_lookup_uses_model_reply_but_never_relays_through_public_tool(name, args, row, next_decision):
    p = BusinessPlatform(); p.response = result([row])
    saved = copy.deepcopy(p.response)
    m = Model(Decision(tool=name,arguments=args), next_decision)
    a = Agent(p,m)
    if next_decision.tool:
        with pytest.raises(AgentError):
            a.turn('consulta')
    else:
        assert a.turn('consulta') == (next_decision.answer or next_decision.clarification)
    assert str(row['id']) in str(m.calls[1][0]) and SOURCE['queried_at'] in str(m.calls[1][0])
    assert len(p.calls) == 1 and len(m.calls) == 2 and a.history == []
    assert p.response == saved and p.mutations == 0 and a.drafts(object()) == []


def test_lookup_projection_reaches_model_unchanged_instead_of_being_rendered():
    import json
    for fields, label in [
        ({'first_name':' Ana ', 'last_name':' Pérez '}, 'Ana Pérez'),
        ({'name':'Known label', 'first_name':'Ana', 'last_name':'Pérez'}, 'Known label'),
        ({'name':' ', 'full_name':'Existing full name', 'first_name':'Ana'}, 'Existing full name'),
        ({'first_name':'A'*201, 'last_name':'Pérez'}, 'A'*200),
    ]:
        p = BusinessPlatform(); p.response = result([{'id':'s1', **fields, 'detail':'DO_NOT_SEND'}])
        m = Model(Decision(tool='search_students',arguments={'query':'Ana'}),Decision(answer='ignored'))
        a = Agent(p,m)
        a.turn('consulta')
        messages = m.calls[1][0]
        sent = json.loads(messages[-1]['content'].split(': ',1)[1])
        assert sent == p.response
        assert 'DO_NOT_SEND' in str(messages) and a.history == []


def test_model_business_reply_and_context_are_turn_local():
    p = BusinessPlatform(); p.response = result([{'id':'f1','name':'Original'}])
    class Mutating(Model):
        def decide(self, *args):
            reply = super().decide(*args)
            if len(self.calls) == 2:
                p.response['data'][0]['name'] = 'Changed later'
                p.response['source'] = {**SOURCE, 'queried_at':'2026-01-02T12:00:00Z'}
            return reply
    m = Mutating(Decision(tool='search_families',arguments={'query':'Original'}),
                 Decision(answer='Original. Fuente: koru; ' + SOURCE['queried_at']), Decision(answer='Public next turn'))
    a = Agent(p,m)
    output = a.turn('consulta')
    assert 'Original' in output and 'Changed later' not in output and SOURCE['queried_at'] in output
    assert a.history == [] and a.drafts(object()) == []
    assert a.turn('hola') == 'Public next turn'
    assert 'Original' not in str(m.calls[2]) and SOURCE['queried_at'] not in str(m.calls[2])


def test_expanded_three_tool_budget_and_legacy_public_preservation():
    p = BusinessPlatform(); p.response = result([{'id':'f1','name':'Pérez'}])
    m = Model(*[Decision(tool='search_families', arguments={'query':'Pérez'}) for _ in range(4)])
    a = Agent(p,m)
    with pytest.raises(AgentError):
        a.turn('busca')
    assert len(p.calls) == 3 and len(m.calls) == 4 and a.history == []
    p = Platform(); m = Model(Decision(tool='search_public_posts',arguments={'query':'x','limit':1}),Decision(answer='Público'))
    a = Agent(p,m)
    assert a.turn('busca') == 'Público' and len(p.calls) == 1 and len(m.calls) == 2
    assert len(a.history) == 2
