"""Public Agent.turn regressions from independent lookup findings."""
import copy
import json
import pytest
from koru_agent.core import Agent, Decision
from koru_agent.read_tools import validate_arguments
from test_core import Model
from test_read_tools import BusinessPlatform, result, SOURCE


@pytest.mark.parametrize('arguments', [{}, {'page': 1}, {'query': None, 'group_id': 'g'},
    {'query': ' ', 'group_id': 'g'}, {'group_id': None}, {'group_id': ''}])
def test_student_search_still_rejects_missing_or_invalid_filters(arguments):
    with pytest.raises(ValueError):
        validate_arguments('search_students', arguments)


def test_group_student_listing_resolves_group_without_requiring_a_student_name():
    class GroupPlatform(BusinessPlatform):
        def read(self, name, arguments):
            self.calls.append((name, copy.deepcopy(arguments)))
            if name == 'list_groups':
                return result([{'id': 'grupo_esporas', 'name': 'Grupo Esporas',
                                'private_detail': 'DO_NOT_SEND'}])
            return {**result([
                {'id': 's1', 'first_name': 'Ana', 'last_name': 'Gómez'},
                {'id': 's2', 'first_name': 'Juan', 'last_name': 'Pérez'},
            ]), 'pagination': {'page': 1, 'page_size': 10, 'total': 2, 'has_more': False}}

    platform = GroupPlatform()
    model = Model(Decision(tool='list_groups', arguments={'query': 'esporas'}),
                  Decision(tool='search_students', arguments={'group_id': 'grupo_esporas'}),
                  Decision(answer='En Esporas: Ana Gómez y Juan Pérez.'))
    agent = Agent(platform, model)
    output = agent.turn('haz una lista de los alumnos de grupo esporas')
    assert output == 'En Esporas: Ana Gómez y Juan Pérez.'
    payload = json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1])
    assert payload.pop('source') == SOURCE
    assert payload.pop('status') == 'ok'
    assert payload == {'data': [
        {'id': 's1', 'first_name': 'Ana', 'last_name': 'Gómez'},
        {'id': 's2', 'first_name': 'Juan', 'last_name': 'Pérez'},
    ], 'pagination': {'page': 1, 'page_size': 10, 'total': 2, 'has_more': False}}
    assert platform.calls == [
        ('list_groups', {'query': 'esporas', 'page': 1, 'page_size': 10}),
        ('search_students', {'group_id': 'grupo_esporas', 'page': 1, 'page_size': 10}),
    ]
    assert len(model.calls) == 3 and 'DO_NOT_SEND' in str(model.calls[1])
    assert agent.history == [] and agent.drafts(object()) == [] and platform.mutations == 0


def test_group_listing_answers_reported_question_without_requesting_disambiguation():
    platform = BusinessPlatform()
    platform.response = result([
        {'id': 'grupo_esporas', 'name': 'Grupo Esporas'},
        {'id': 'grupo_helechos_1', 'name': 'Grupo Helechos 1'},
        {'id': 'grupo_helechos_2', 'name': 'Grupo Helechos 2'},
        {'id': 'grupo_koru', 'name': 'Grupo Koru'},
    ])
    before = copy.deepcopy(platform.response)
    model = Model(Decision(tool='list_groups', arguments={}), Decision(answer=(
        'Estos son los grupos disponibles:\n'
        '- Grupo Esporas\n- Grupo Helechos 1\n- Grupo Helechos 2\n- Grupo Koru\n'
        f'Fuente: koru; fecha de consulta: {SOURCE["queried_at"]}'
    )))
    agent = Agent(platform, model)
    output = agent.turn('que grupos existen?')
    assert output == (
        'Estos son los grupos disponibles:\n'
        '- Grupo Esporas\n- Grupo Helechos 1\n- Grupo Helechos 2\n- Grupo Koru\n'
        f'Fuente: koru; fecha de consulta: {SOURCE["queried_at"]}'
    )
    assert platform.calls == [('list_groups', {'page': 1, 'page_size': 10})]
    assert len(model.calls) == 2
    assert json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1]) == before
    assert agent.history == [] and platform.mutations == 0
    assert platform.response == before


def test_paginated_group_listing_is_a_partial_list_not_an_ambiguous_selection():
    platform = BusinessPlatform()
    platform.response = {**result({'items': [{'id': 'g1', 'name': 'Grupo Esporas'}]}),
                         'pagination': {'page': 1, 'page_size': 1, 'total': 4, 'has_more': True}}
    before = copy.deepcopy(platform.response)
    model = Model(Decision(tool='list_groups', arguments={'page_size': 1}), Decision(answer=(
        'Estos son los grupos disponibles:\n- Grupo Esporas\n'
        'Página 1 · 4 grupos en total. Hay más grupos; puedes pedir la siguiente página.\n'
        f'Fuente: koru; fecha de consulta: {SOURCE["queried_at"]}'
    )))
    agent = Agent(platform, model)
    output = agent.turn('que grupos existen?')
    assert output == ('Estos son los grupos disponibles:\n- Grupo Esporas\n'
                      'Página 1 · 4 grupos en total. Hay más grupos; puedes pedir la siguiente página.\n'
                      f'Fuente: koru; fecha de consulta: {SOURCE["queried_at"]}')
    assert len(model.calls) == 2 and len(platform.calls) == 1
    assert agent.history == [] and platform.mutations == 0 and platform.response == before


@pytest.mark.parametrize('tool,args', [
    ('search_students', {'query': 'Ana'}),
    ('search_families', {'query': 'Ana'}),
    ('search_calendar_events', {'start': '2026-01-01', 'end': '2026-01-08'}),
])
def test_other_ambiguous_lookup_workflows_still_require_a_selection(tool, args):
    platform = BusinessPlatform()
    platform.response = result([{'id': 'one', 'name': 'Ana Uno'}, {'id': 'two', 'name': 'Ana Dos'}])
    before = copy.deepcopy(platform.response)
    model = Model(Decision(tool=tool, arguments=args),
                  Decision(clarification='Precisa tu consulta; hay varias coincidencias.\nAna Uno o Ana Dos'))
    agent = Agent(platform, model)
    output = agent.turn('Busca Ana')
    assert output.startswith('Precisa tu consulta; hay varias coincidencias.\n')
    sent = json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1])
    assert sent.pop('requires_clarification') is True and sent == before
    assert 'Ana Uno' in output and 'Ana Dos' in output
    assert len(model.calls) == 2 and len(platform.calls) == 1
    assert agent.history == [] and platform.mutations == 0 and platform.response == before


def test_ambiguous_people_lookup_displays_actual_names_not_empty_labels():
    platform = BusinessPlatform()
    platform.response = result([
        {'id': 'student-a', 'first_name': 'Ana', 'last_name': 'Gómez'},
        {'id': 'student-b', 'first_name': 'Ana', 'last_name': 'Pérez'},
    ])
    model = Model(Decision(tool='search_students', arguments={'query': 'Ana'}),
                  Decision(clarification='¿Ana Gómez o Ana Pérez?'))
    agent = Agent(platform, model)
    output = agent.turn('Buscá alumnas llamadas Ana')
    assert 'Ana Gómez' in output and 'Ana Pérez' in output
    assert len(model.calls) == 2 and len(platform.calls) == 1
    assert agent.history == [] and platform.mutations == 0


@pytest.mark.parametrize('name,args,data,label', [
    ('search_students', {'query': 'Ana'}, [{'id': 's', 'first_name': 'Ana', 'last_name': 'Gómez'}], 'Ana'),
    ('search_families', {'query': 'Gómez'}, [{'id': 'f', 'name': 'Familia Gómez'}], 'Familia Gómez'),
    ('list_groups', {}, [{'id': 'g', 'name': 'Grupo Robles'}], 'Grupo Robles'),
    ('search_calendar_events', {'start': '2026-01-01', 'end': '2026-01-08'}, [{'id': 'e', 'title': 'Encuentro Koru'}], 'Encuentro Koru'),
])
def test_unique_simple_lookup_returns_model_reply_with_verified_context(name, args, data, label):
    platform = BusinessPlatform()
    platform.response = result(data)
    model = Model(Decision(tool=name, arguments=args),
                  Decision(answer=f'{label}. Fuente: koru; {SOURCE["queried_at"]}'))
    agent = Agent(platform, model)
    output = agent.turn('Mostrame la coincidencia registrada')
    assert label in output and SOURCE['queried_at'] in output and 'Fuente: koru' in output
    assert json.loads(model.calls[-1][0][-1]['content'].split(': ', 1)[1]) == platform.response
    assert len(model.calls) == 2
    assert len(platform.calls) == 1 and agent.history == [] and platform.mutations == 0
