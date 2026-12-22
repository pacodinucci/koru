"""Every business reply is authored by the configured model, never a local renderer."""
import copy
import json

import pytest

from koru_agent.core import Agent, AgentError, Decision
from test_core import Model
from test_read_tools import BusinessPlatform, CASES, SOURCE, result


@pytest.mark.parametrize('name,args', CASES.items())
def test_each_business_tool_returns_to_model_with_style_and_verified_data(name, args):
    platform = BusinessPlatform()
    before = copy.deepcopy(platform.response)
    model = Model(Decision(tool=name, arguments=args), Decision(answer='Acá tenés el resultado con tu estilo.'))
    agent = Agent(platform, model)
    assert agent.turn('consulta') == 'Acá tenés el resultado con tu estilo.'
    assert len(model.calls) == 2 and len(platform.calls) == 1
    messages = model.calls[-1][0]
    assert 'Responde en español' in messages[1]['content']
    assert '1234567890.10' in str(messages) and SOURCE['queried_at'] in str(messages)
    assert agent.history == [] and agent.drafts(object()) == []
    assert platform.response == before and platform.mutations == 0


@pytest.mark.parametrize('status', ['no_matches', 'not_found', 'unavailable', 'needs_clarification'])
def test_empty_business_outcomes_also_use_model(status):
    platform = BusinessPlatform(); platform.response = result(None, status)
    reply = (Decision(clarification='Te cuento lo que pasó.') if status == 'needs_clarification'
             else Decision(answer='Te cuento lo que pasó.'))
    model = Model(Decision(tool='get_family_account_summary', arguments={'family_id':'f'}), reply)
    agent = Agent(platform, model)
    assert agent.turn('consulta') == 'Te cuento lo que pasó.'
    sent = json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1])
    if status == 'needs_clarification':
        assert sent.pop('requires_clarification') is True
    assert sent == platform.response
    assert len(model.calls) == 2 and agent.history == []


def test_roster_passes_verified_rows_and_pagination_to_final_model():
    class Platform(BusinessPlatform):
        def read(self, name, arguments):
            self.calls.append((name, arguments))
            if name == 'list_groups':
                return result([{'id':'g', 'name':'Esporas', 'extra':'LOOKUP_ONLY'}])
            return {**result([{'id':'s', 'first_name':'Ana', 'last_name':'Gómez'}]),
                    'pagination': {'page':1, 'page_size':10, 'total':1, 'has_more':False}}
    platform = Platform()
    model = Model(Decision(tool='list_groups', arguments={'query':'Esporas'}),
                  Decision(tool='search_students', arguments={'group_id':'g'}),
                  Decision(answer='En Esporas está Ana Gómez.'))
    agent = Agent(platform, model)
    assert agent.turn('Listá los alumnos de Esporas') == 'En Esporas está Ana Gómez.'
    assert len(model.calls) == 3 and len(platform.calls) == 2
    assert 'LOOKUP_ONLY' in str(model.calls[1])
    payload = json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1])
    assert payload['data'] == [{'id':'s', 'first_name':'Ana', 'last_name':'Gómez'}]
    assert payload['pagination']['total'] == 1 and payload['source'] == SOURCE
    assert agent.history == [] and platform.mutations == 0


def test_final_model_cannot_dispatch_a_tool_or_leak_into_next_turn():
    platform = BusinessPlatform()
    model = Model(Decision(tool='get_family_account_summary', arguments={'family_id':'f'}),
                  Decision(tool='search_public_posts', arguments={'query':'private', 'limit':1}))
    agent = Agent(platform, model)
    with pytest.raises(AgentError):
        agent.turn('consulta')
    assert len(platform.calls) == 1 and len(model.calls) == 2 and agent.history == []
    model.decisions.append(Decision(answer='Hola'))
    assert agent.turn('hola') == 'Hola'
    assert '1234567890.10' not in str(model.calls[-1])


def test_ambiguous_lookup_cannot_silently_select_or_dispatch():
    for decision in [Decision(answer='Elegí a Ana Uno.'),
                     Decision(tool='get_student_overview', arguments={'student_id':'one'})]:
        platform = BusinessPlatform()
        platform.response = result([{'id':'one', 'name':'Ana Uno'}, {'id':'two', 'name':'Ana Dos'}])
        model = Model(Decision(tool='search_students', arguments={'query':'Ana'}), decision)
        agent = Agent(platform, model)
        with pytest.raises(AgentError):
            agent.turn('Buscá Ana')
        assert len(model.calls) == 2 and len(platform.calls) == 1
        assert agent.history == [] and platform.mutations == 0


def test_help_discloses_business_results_sent_to_openai():
    from koru_agent.cli import parser
    help_text = ' '.join(parser().format_help().split())
    assert 'Resultados de consultas enviados a OpenAI' in help_text
    assert 'Resultados financieros locales' not in help_text


def test_authority_is_rechecked_before_sending_business_details():
    class Platform(BusinessPlatform):
        def read(self, *args):
            response = super().read(*args)
            self.enabled = False
            return response
    platform = Platform()
    model = Model(Decision(tool='get_family_account_summary', arguments={'family_id':'f'}))
    agent = Agent(platform, model)
    with pytest.raises(AgentError):
        agent.turn('consulta')
    assert len(model.calls) == 1 and agent.history == []
