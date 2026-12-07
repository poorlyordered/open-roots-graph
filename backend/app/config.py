from pathlib import Path

from pydantic_settings import BaseSettings

_ENV_FILE = Path(__file__).resolve().parent.parent.parent / ".env"


class Settings(BaseSettings):
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = ""
    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    frontend_url: str = "http://localhost:3000"
    geocode_cache_path: str = "../data/geocode_cache.json"
    api_auth_token: str = ""
    require_api_auth: bool = False
    webtrees_url: str = ""
    webtrees_api_token: str = ""
    webtrees_tree: str = "family"
    # The GRA research method folder (SKILL.md and references/). Kept outside the
    # repo: GRA is CC-BY-NC-SA. Research runs refuse to start without it.
    research_method_dir: str = ""

    model_config = {"env_file": str(_ENV_FILE), "env_file_encoding": "utf-8", "extra": "ignore"}


settings = Settings()
