type ProxyEnvironment = {
  OPEN_ROOTS_API_URL?: string;
  OPEN_ROOTS_API_TOKEN?: string;
  VERCEL?: string;
};

const failure = (status: number, message: string) =>
  Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

export async function proxyApiRequest(
  request: Request,
  segments: string[],
  environment: ProxyEnvironment = {
    OPEN_ROOTS_API_URL: process.env.OPEN_ROOTS_API_URL,
    OPEN_ROOTS_API_TOKEN: process.env.OPEN_ROOTS_API_TOKEN,
    VERCEL: process.env.VERCEL,
  },
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (segments.some((part) => !part || part === "." || part === ".." || /[\\/%\u0000-\u001f]/.test(part))) {
    return failure(400, "Invalid API path.");
  }
  const incoming = new URL(request.url);
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.get("origin") !== incoming.origin) {
    return failure(403, "A same-origin request is required.");
  }
  let upstream: URL;
  try {
    if (environment.VERCEL === "1" && !environment.OPEN_ROOTS_API_URL) return failure(503, "Private API is not configured.");
    upstream = new URL(environment.OPEN_ROOTS_API_URL || "http://127.0.0.1:8000");
    const local = !environment.OPEN_ROOTS_API_URL;
    if (upstream.username || upstream.password || upstream.pathname !== "/" || upstream.search || upstream.hash ||
        (!local && (upstream.protocol !== "https:" || !environment.OPEN_ROOTS_API_TOKEN || environment.OPEN_ROOTS_API_TOKEN.length < 32))) {
      return failure(503, "Private API is not configured.");
    }
  } catch {
    return failure(503, "Private API is not configured.");
  }
  const target = new URL(`/api/${segments.map(encodeURIComponent).join("/")}`, upstream);
  target.search = incoming.search;
  const headers = new Headers();
  for (const name of ["accept", "content-type", "x-research-workspace"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (environment.OPEN_ROOTS_API_TOKEN) headers.set("Authorization", `Bearer ${environment.OPEN_ROOTS_API_TOKEN}`);
  try {
    const init: RequestInit & { duplex?: "half" } = {
      method: request.method, headers, redirect: "manual", cache: "no-store", signal: request.signal,
    };
    if (!["GET", "HEAD"].includes(request.method) && request.body) {
      init.body = request.body;
      init.duplex = "half";
    }
    const response = await fetcher(target, init);
    if (response.status >= 300 && response.status < 400) return failure(502, "Unexpected API redirect.");
    const outgoing = new Headers({ "Cache-Control": "no-store" });
    for (const name of ["content-type", "content-disposition"]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    return new Response(response.body, { status: response.status, headers: outgoing });
  } catch {
    return failure(502, "Private API is temporarily unavailable.");
  }
}
