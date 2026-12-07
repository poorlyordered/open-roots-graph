"""How long, how hard and how often research runs may go.

Runs use low, medium or high reasoning effort, never more. Each effort has a time
limit and a budget of web-search actions (searches and page opens). The run is told
its budget; the runner stops it outright a few actions past it. Manual runs are
also capped per day. The defaults may be overridden in research-settings.json
under "limits"; overrides are range-checked.
"""
EFFORTS = ('low', 'medium', 'high')
DEFAULT_EFFORT = 'medium'
DEFAULTS = {
    'minutes': {'low': 4, 'medium': 6, 'high': 10},
    'searches': {'low': 6, 'medium': 10, 'high': 20},
    'runs_per_day': 10,
}
# Actions allowed past the budget before the run is stopped.
GRACE = 5
RANGES = {'minutes': (1, 15), 'searches': (1, 30), 'runs_per_day': (1, 50)}


def merge(overrides):
    """The defaults with any valid overrides applied."""
    limits = {'minutes': dict(DEFAULTS['minutes']), 'searches': dict(DEFAULTS['searches']),
              'runs_per_day': DEFAULTS['runs_per_day']}
    if not isinstance(overrides, dict):
        return limits
    for key in ('minutes', 'searches'):
        values = overrides.get(key)
        if isinstance(values, dict):
            for effort in EFFORTS:
                value = values.get(effort)
                if isinstance(value, int) and RANGES[key][0] <= value <= RANGES[key][1]:
                    limits[key][effort] = value
    value = overrides.get('runs_per_day')
    if isinstance(value, int) and RANGES['runs_per_day'][0] <= value <= RANGES['runs_per_day'][1]:
        limits['runs_per_day'] = value
    return limits


def for_effort(limits, effort):
    """(seconds, search budget, hard stop) for one run."""
    return limits['minutes'][effort] * 60, limits['searches'][effort], limits['searches'][effort] + GRACE


def validate(overrides):
    """Refuse unknown keys and out-of-range values, rather than ignoring them."""
    if not isinstance(overrides, dict) or set(overrides) - set(DEFAULTS):
        raise ValueError('Unknown limit.')
    for key in ('minutes', 'searches'):
        values = overrides.get(key, {})
        if not isinstance(values, dict) or set(values) - set(EFFORTS):
            raise ValueError(f'{key} is set per effort: low, medium or high.')
        for value in values.values():
            if not isinstance(value, int) or isinstance(value, bool) or not RANGES[key][0] <= value <= RANGES[key][1]:
                raise ValueError(f'{key} must be between {RANGES[key][0]} and {RANGES[key][1]}.')
    if 'runs_per_day' in overrides:
        value = overrides['runs_per_day']
        low, high = RANGES['runs_per_day']
        if not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high:
            raise ValueError(f'runs_per_day must be between {low} and {high}.')
    return merge(overrides)
