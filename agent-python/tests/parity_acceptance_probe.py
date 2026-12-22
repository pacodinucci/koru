"""Consume real authenticated acceptance wire snapshots; mock only model/platform I/O.

No dotenv, provider client, network, package install or bytecode writes are needed.
The caller supplies the single fixed project-owned wire.json path.
"""
from copy import deepcopy
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
DIRECTORY = ROOT / '.tmp-agent-parity-acceptance'
EXPECTED = DIRECTORY / 'wire.json'
if len(sys.argv) != 2 or Path(sys.argv[1]).resolve() != EXPECTED.resolve():
    raise SystemExit('Refusing non-owned wire path')
if DIRECTORY.is_symlink() or EXPECTED.is_symlink():
    raise SystemExit('Refusing redirected wire evidence')
owner = json.loads((DIRECTORY / 'owner.json').read_text(encoding='utf-8'))
if (owner.get('kind') != 'koru-agent-parity-v1'
        or owner.get('databaseUrl') != 'postgresql://agent_parity_acceptance@127.0.0.1:55558/agent_parity_acceptance'
        or owner.get('appUrl') != 'http://127.0.0.1:3158'):
    raise SystemExit('Refusing non-owned acceptance environment')

from koru_agent.models import Bootstrap
from koru_agent.core import Agent, AgentError, Decision, CONTROLS

wire = json.loads(EXPECTED.read_text(encoding='utf-8'))
for value in wire.values():
    Bootstrap.model_validate(value)


class Platform:
    def __init__(self):
        self.data = wire['first']
        self.tools = []
        self.boots = 0

    def bootstrap(self):
        self.boots += 1
        return Bootstrap.model_validate(deepcopy(self.data))

    def search(self, arguments):
        self.tools.append(arguments)
        return {'status': 'ok', 'items': []}


class Model:
    def __init__(self):
        self.calls = []
        self.callback = None
        self.decision = Decision(answer='Synthetic answer')

    def decide(self, messages, model, timeout):
        self.calls.append(deepcopy(messages))
        if self.callback:
            self.callback()
        return self.decision


def preferences(model):
    return model.calls[-1][1]['content']


def must_reject(operation):
    try:
        operation()
    except AgentError:
        return
    raise AssertionError('Revoked operation unexpectedly succeeded')


checks = []
platform, model = Platform(), Model()
agent = Agent(platform, model)
assert agent.turn('first synthetic question') == 'Synthetic answer'
first = preferences(model)
assert 'Browser identity A' in first
assert wire['first']['settings']['instructions'] not in first
assert model.calls[-1][0]['content'].startswith(CONTROLS)
checks.append('Actual authenticated JSON validates through Bootstrap; published fields replace legacy only as subordinate preferences')
platform.data = wire['second']
agent.turn('same conversation')
assert preferences(model) == first
agent.reset()
assert agent.history == []
agent.turn('after reset')
assert 'Browser saved B' in preferences(model)
checks.append('Publication A pins across real B wire revision; reset obtains B')
platform.data = wire['restored']
agent.turn('same B conversation')
assert 'Browser saved B' in preferences(model)
new_model = Model()
Agent(platform, new_model).turn('new conversation')
assert 'Browser identity A' in preferences(new_model)
checks.append('New Agent conversation consumes actual newly restored publication while prior conversation retains B')
platform.data = wire['other']
agent.turn('different authenticated actor')
assert 'Browser identity A' in preferences(model)
assert 'same B conversation' not in str(model.calls[-1])
assert len(agent.history) == 2
checks.append('Actual second-admin bootstrap actor clears prior context and pin')
platform.data = wire['disabled']
calls, history = len(model.calls), deepcopy(agent.history)
must_reject(lambda: agent.turn('disabled'))
assert len(model.calls) == calls and platform.tools == []
# The disabled wire actor differs from the second admin; old context must be cleared.
assert agent.history == []
checks.append('Actual disabled bootstrap blocks model sends and clears switched-actor context')
platform.data = wire['first']
agent.reset()
agent.turn('before revoke')
history = deepcopy(agent.history)
model.decision = Decision(tool='search_public_posts', arguments={'query': 'synthetic', 'limit': 1})
model.callback = lambda: setattr(platform, 'data', wire['disabled'])
must_reject(lambda: agent.turn('revoke during decision'))
assert platform.tools == [] and agent.history == history
checks.append('Actual enablement revocation wire between model decision and dispatch blocks tools despite pinned publication')
print(json.dumps({'status': 'passed', 'checks': checks, 'bootstrap_calls': platform.boots,
                  'limits': ['Captured authenticated wire replay, not live Python HTTP login',
                             'No external model/provider acceptance or reference-agent session comparison']}, ensure_ascii=False))
