"""Server-to-server access gate for the private hosted API."""
from hmac import compare_digest

from starlette.responses import JSONResponse


class PrivateAPIAuth:
    def __init__(self, app, token: str = '', required: bool = False):
        self.app = app
        self.token = token.encode()
        self.required = required or bool(token)

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        if scope['path'] == '/healthz' and scope['method'] == 'GET':
            return await self.app(scope, receive, send)
        if self.required:
            if len(self.token) < 32:
                response = JSONResponse({'detail': 'Private API is not configured.'}, status_code=503)
            else:
                values = [v for k, v in scope.get('headers', []) if k.lower() == b'authorization']
                valid = len(values) == 1 and values[0][:7].lower() == b'bearer ' and compare_digest(values[0][7:], self.token)
                if valid:
                    return await self._private_response(scope, receive, send)
                response = JSONResponse({'detail': 'Authentication required.'}, status_code=401,
                                        headers={'WWW-Authenticate': 'Bearer'})
            response.headers['Cache-Control'] = 'no-store'
            return await response(scope, receive, send)
        return await self.app(scope, receive, send)

    async def _private_response(self, scope, receive, send):
        async def private_send(message):
            if message['type'] == 'http.response.start':
                headers = [(k, v) for k, v in message.get('headers', []) if k.lower() != b'cache-control']
                message = {**message, 'headers': headers + [(b'cache-control', b'no-store')]}
            await send(message)
        return await self.app(scope, receive, private_send)
