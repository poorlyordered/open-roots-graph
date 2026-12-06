from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.private_api import PrivateAPIAuth

TOKEN = 'a' * 64


def client(token=TOKEN, required=True):
    app = FastAPI()
    app.add_middleware(PrivateAPIAuth, token=token, required=required)

    @app.get('/api/health')
    def health():
        return {'private': True}

    @app.post('/api/edit')
    def edit():
        return {'edited': True}

    @app.get('/healthz')
    def live():
        return {'status': 'ok'}

    return TestClient(app)


def test_missing_and_wrong_credentials_cannot_read_or_write():
    c = client()
    for headers in [{}, {'Authorization': 'Bearer wrong'}, {'Authorization': 'Basic '+TOKEN}]:
        assert c.get('/api/health', headers=headers).status_code == 401
        assert c.post('/api/edit', headers=headers).status_code == 401
    assert c.get('/docs').status_code == 401
    assert c.get('/openapi.json').status_code == 401


def test_exact_bearer_credential_passes_and_is_not_returned():
    response = client().get('/api/health', headers={'Authorization': 'Bearer '+TOKEN})
    assert response.status_code == 200
    assert TOKEN not in response.text
    assert response.headers['cache-control'] == 'no-store'


def test_required_auth_fails_closed_if_secret_missing_or_short():
    for token in ['', 'short']:
        assert client(token=token).get('/api/health').status_code == 503


def test_only_get_liveness_is_public_and_local_mode_still_works():
    assert client().get('/healthz').json() == {'status': 'ok'}
    assert client().post('/healthz').status_code == 401
    assert client(token='', required=False).get('/api/health').status_code == 200


def test_duplicate_or_non_ascii_credentials_are_denied_without_server_error():
    c = client()
    assert c.get('/api/health', headers=[('Authorization', 'Bearer '+TOKEN), ('Authorization', 'Bearer '+TOKEN)]).status_code == 401
    assert c.get('/api/health', headers={b'Authorization': b'Bearer \xff'}).status_code == 401
