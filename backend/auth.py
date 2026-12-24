import secrets

from authlib.integrations.starlette_client import OAuth
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPBearer
from itsdangerous import BadSignature, URLSafeTimedSerializer
from starlette.middleware.sessions import SessionMiddleware

from db import Control, Session
from db import settings as cfg

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
secret = cfg.session_secret or secrets.token_urlsafe(48)
tokens = URLSafeTimedSerializer(secret, salt="owner")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[cfg.app_url],
    allow_methods=["GET", "POST", "PUT", "PATCH"],
    allow_headers=["Authorization", "Content-Type"],
)
app.add_middleware(
    SessionMiddleware,
    secret_key=secret,
    https_only=cfg.app_url.startswith("https:"),
    max_age=600,
)
oauth = OAuth()
google = oauth.register(
    "google",
    client_id=cfg.google_client_id,
    client_secret=cfg.google_client_secret,
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={"scope": "openid email", "code_challenge_method": "S256"},
)


@app.middleware("http")
async def private(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.get("/auth/login")
async def login(request: Request):
    if not (
        cfg.google_client_id
        and cfg.google_client_secret
        and cfg.owner_email
        and len(cfg.session_secret) >= 32
        and cfg.api_url
    ):
        raise HTTPException(503, "Configure Google OAuth and session secrets first")
    return await google.authorize_redirect(request, cfg.api_url + "/auth/callback")


@app.get("/auth/callback")
async def callback(request: Request):
    result = await google.authorize_access_token(request)
    info = result["userinfo"]
    if (
        not info.get("email_verified")
        or info["email"].casefold() != cfg.owner_email.casefold()
    ):
        raise HTTPException(403, "Private workspace")
    with Session.begin() as db:
        lock = db.get(Control, 1, with_for_update=True)
        if lock.owner and lock.owner != info["sub"]:
            raise HTTPException(403, "Owner mismatch")
        lock.owner = info["sub"]
    request.session.clear()
    return RedirectResponse(cfg.app_url + "/#session=" + tokens.dumps(info["sub"]))


def owner(auth=Depends(HTTPBearer())):
    try:
        subject = tokens.loads(auth.credentials, max_age=86400)
    except BadSignature:
        raise HTTPException(401, "Session expired")
    with Session() as db:
        if not subject or subject != db.get(Control, 1).owner:
            raise HTTPException(403, "Private workspace")


def connection():
    with Session.begin() as db:
        yield db


@app.get("/health")
def health(db=Depends(connection)):
    if not db.get(Control, 1):
        raise HTTPException(503, "Migration required")
    return {"ok": True}
