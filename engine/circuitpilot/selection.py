"""Device constraints apply to sourced numeric facts; unknown is never accepted."""
from .electrical import number


def evaluate_candidate(candidate, constraints):
    identity = candidate.get('identity', {})
    missing = [key for key in ('libraryUuid', 'uuid', 'manufacturerPart', 'datasheet') if not identity.get(key)]
    checks = []
    for constraint in constraints:
        fact = candidate.get('facts', {}).get(constraint['parameter'])
        if not fact or not fact.get('source') or not fact.get('conditions'):
            checks.append({'parameter': constraint['parameter'], 'status': 'unknown', 'reason': 'Sourced fact and applicable conditions required'})
            continue
        if fact.get('unit') != constraint['unit']:
            checks.append({'parameter': constraint['parameter'], 'status': 'unknown', 'reason': 'Unit mismatch; no implicit conversion'})
            continue
        value = number('fact value', fact['value'], minimum=-1e300, inclusive=True)
        bound = number('constraint value', constraint['value'], minimum=-1e300, inclusive=True)
        relation = constraint['relation']
        if relation not in ('>=', '<=', '=='):
            raise ValueError('Supported relations are >=, <=, ==')
        passed = value >= bound if relation == '>=' else value <= bound if relation == '<=' else value == bound
        checks.append({'parameter': constraint['parameter'], 'status': 'pass' if passed else 'fail', 'source': fact['source'], 'conditions': fact['conditions']})
    accepted = bool(constraints) and not missing and all(c['status'] == 'pass' for c in checks)
    return {'status': 'meets-supplied-constraints' if accepted else 'unresolved-or-rejected',
            'acceptedForConstraints': accepted, 'missingIdentity': missing, 'checks': checks,
            'coverage': 'Supplied numeric facts only; source authenticity, condition applicability, symbol/footprint pin mapping require separate review'}
