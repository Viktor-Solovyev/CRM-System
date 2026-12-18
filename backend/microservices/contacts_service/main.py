import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.events import KafkaProducerClient, build_event_envelope
from microservices.shared.health import create_health_router
from microservices.shared.security import CurrentUser, make_auth_dependency, require_permission

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
config = load_config()
database = create_database(config.database_url)
kafka = KafkaProducerClient(config.kafka_bootstrap_servers)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await database.connect()
    await apply_schema_file(database, SCHEMA_PATH)
    await kafka.start()
    yield
    await kafka.stop()
    await database.disconnect()


app = FastAPI(
    title="CRM Contacts & Companies Service",
    lifespan=lifespan,
    docs_url="/docs" if config.expose_docs else None,
    redoc_url="/redoc" if config.expose_docs else None,
    openapi_url="/openapi.json" if config.expose_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(create_health_router(database, "contacts-service"))


class CompanyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    inn: str = Field(default="", max_length=20)
    kpp: str = Field(default="", max_length=20)
    ogrn: str = Field(default="", max_length=20)
    legal_address: str = Field(default="", max_length=1000)
    actual_address: str = Field(default="", max_length=1000)
    bik: str = Field(default="", max_length=20)
    bank_account: str = Field(default="", max_length=40)
    corr_account: str = Field(default="", max_length=40)
    signatory_name: str = Field(default="", max_length=200)
    signatory_basis: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=40)
    email: str = Field(default="", max_length=255)
    website: str = Field(default="", max_length=255)
    industry: str = Field(default="", max_length=150)


class CompanyDuplicateCheck(BaseModel):
    name: str = ""
    inn: str = ""


class ContactCreate(BaseModel):
    company_id: Optional[str] = None
    first_name: str = Field(min_length=1, max_length=120)
    last_name: str = Field(default="", max_length=120)
    middle_name: str = Field(default="", max_length=120)
    position: str = Field(default="", max_length=150)
    phone: str = Field(default="", max_length=40)
    extra_phone: str = Field(default="", max_length=40)
    email: str = Field(default="", max_length=255)
    messenger: str = Field(default="", max_length=150)
    source: str = Field(default="", max_length=150)
    comment: str = Field(default="", max_length=3000)
    pdn_consent: bool = False


class ContactDuplicateCheck(BaseModel):
    phone: str = ""
    email: str = ""


COMPANY_SORT_COLUMNS = {"name": "name", "inn": "inn", "kpp": "kpp", "phone": "phone", "email": "email"}
CONTACT_SORT_COLUMNS = {
    "name": "concat_ws(' ', nullif(c.last_name, ''), nullif(c.first_name, ''), nullif(c.middle_name, ''))",
    "company_name": "comp.name",
    "phone": "c.phone",
    "email": "c.email",
}


def _directory_order(columns: dict[str, str], column: str | None, direction: str, fallback: str) -> str:
    if column is None:
        return fallback
    field = columns[column]
    order = "DESC" if direction == "desc" else "ASC"
    return f"""lower(nullif(btrim({field}), '') COLLATE "ru-x-icu") {order} NULLS LAST"""


@app.get("/api/companies")
async def list_companies(
    q: str = "",
    sort_by: Literal["name", "inn", "kpp", "phone", "email"] | None = None,
    sort_dir: Literal["asc", "desc"] = "asc",
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "contacts.view")
    params: Dict[str, Any] = {"limit": limit, "offset": offset}
    where = "WHERE deleted_at IS NULL"
    if q.strip():
        where += " AND (name ILIKE :q OR inn ILIKE :q OR email ILIKE :q OR phone ILIKE :q)"
        params["q"] = f"%{q.strip()}%"

    order_by = _directory_order(COMPANY_SORT_COLUMNS, sort_by, sort_dir, "updated_at DESC")
    rows = await database.fetch_all(
        f"""SELECT * FROM contacts_schema.companies
            {where}
            ORDER BY {order_by}, company_id ASC
            LIMIT :limit OFFSET :offset""",
        params,
    )
    return {"items": [dict(r) for r in rows]}


@app.post("/api/companies/check-duplicates")
async def check_company_duplicates(
    body: CompanyDuplicateCheck,
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "contacts.view")
    clauses = []
    params: Dict[str, Any] = {}
    if body.inn.strip():
        clauses.append("inn = :inn")
        params["inn"] = body.inn.strip()
    if body.name.strip():
        clauses.append("LOWER(name) = :name")
        params["name"] = body.name.strip().lower()
    if not clauses:
        return {"duplicates": []}

    rows = await database.fetch_all(
        f"""SELECT company_id, name, inn
            FROM contacts_schema.companies
            WHERE deleted_at IS NULL AND ({' OR '.join(clauses)})
            LIMIT 10""",
        params,
    )
    return {"duplicates": [dict(r) for r in rows]}


@app.post("/api/companies", status_code=201)
async def create_company(body: CompanyCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.work")
    company_id = str(uuid.uuid4())
    data = body.model_dump()
    await database.execute(
        """INSERT INTO contacts_schema.companies (
               company_id, name, inn, kpp, ogrn, legal_address, actual_address,
               bik, bank_account, corr_account, signatory_name, signatory_basis,
               phone, email, website, industry, owner_id
           ) VALUES (
               :cid, :name, :inn, :kpp, :ogrn, :legal_address, :actual_address,
               :bik, :bank_account, :corr_account, :signatory_name, :signatory_basis,
               :phone, :email, :website, :industry, :owner_id
           )""",
        {"cid": company_id, **data, "owner_id": current_user.user_id},
    )
    await kafka.publish(
        "crm.contacts.events",
        build_event_envelope(
            event_type="company_created",
            entity_type="company",
            entity_id=company_id,
            actor_id=current_user.user_id,
            payload={"name": body.name, "inn": body.inn, "actor_name": current_user.full_name},
        ),
        key=company_id,
    )
    row = await database.fetch_one("SELECT * FROM contacts_schema.companies WHERE company_id = :cid", {"cid": company_id})
    return dict(row)


@app.get("/api/companies/{company_id}")
async def get_company(company_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.view")
    row = await database.fetch_one(
        "SELECT * FROM contacts_schema.companies WHERE company_id = :cid AND deleted_at IS NULL",
        {"cid": company_id},
    )
    if not row:
        raise HTTPException(status_code=404, detail="Организация не найдена")
    return dict(row)


@app.patch("/api/companies/{company_id}")
async def update_company(company_id: str, body: CompanyCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.work")
    data = body.model_dump()
    await database.execute(
        """UPDATE contacts_schema.companies
           SET name = :name, inn = :inn, kpp = :kpp, ogrn = :ogrn,
               legal_address = :legal_address, actual_address = :actual_address,
               bik = :bik, bank_account = :bank_account, corr_account = :corr_account,
               signatory_name = :signatory_name, signatory_basis = :signatory_basis,
               phone = :phone, email = :email, website = :website, industry = :industry,
               updated_at = now()
           WHERE company_id = :cid AND deleted_at IS NULL""",
        {"cid": company_id, **data},
    )
    row = await database.fetch_one("SELECT * FROM contacts_schema.companies WHERE company_id = :cid", {"cid": company_id})
    if not row:
        raise HTTPException(status_code=404, detail="Организация не найдена")
    return dict(row)


@app.delete("/api/companies/{company_id}")
async def delete_company(company_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.work")
    await database.execute(
        "UPDATE contacts_schema.companies SET deleted_at = now() WHERE company_id = :cid AND deleted_at IS NULL",
        {"cid": company_id},
    )
    return {"status": "deleted"}


@app.get("/api/contacts")
async def list_contacts(
    q: str = "",
    company_id: Optional[str] = None,
    sort_by: Literal["name", "company_name", "phone", "email"] | None = None,
    sort_dir: Literal["asc", "desc"] = "asc",
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "contacts.view")
    params: Dict[str, Any] = {"limit": limit, "offset": offset}
    where = "WHERE c.deleted_at IS NULL"
    if company_id:
        where += " AND c.company_id = :company_id"
        params["company_id"] = company_id
    if q.strip():
        where += " AND ((c.first_name || ' ' || c.last_name) ILIKE :q OR c.phone ILIKE :q OR c.email ILIKE :q)"
        params["q"] = f"%{q.strip()}%"

    order_by = _directory_order(CONTACT_SORT_COLUMNS, sort_by, sort_dir, "c.updated_at DESC")
    rows = await database.fetch_all(
        f"""SELECT c.*, comp.name AS company_name
            FROM contacts_schema.contacts c
            LEFT JOIN contacts_schema.companies comp ON comp.company_id = c.company_id
            {where}
            ORDER BY {order_by}, c.contact_id ASC
            LIMIT :limit OFFSET :offset""",
        params,
    )
    return {"items": [dict(r) for r in rows]}


@app.post("/api/contacts/check-duplicates")
async def check_contact_duplicates(
    body: ContactDuplicateCheck,
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "contacts.view")
    clauses = []
    params: Dict[str, Any] = {}
    if body.phone.strip():
        clauses.append("phone = :phone")
        params["phone"] = body.phone.strip()
    if body.email.strip():
        clauses.append("LOWER(email) = :email")
        params["email"] = body.email.strip().lower()
    if not clauses:
        return {"duplicates": []}

    rows = await database.fetch_all(
        f"""SELECT contact_id, first_name, last_name, phone, email
            FROM contacts_schema.contacts
            WHERE deleted_at IS NULL AND ({' OR '.join(clauses)})
            LIMIT 10""",
        params,
    )
    return {"duplicates": [dict(r) for r in rows]}


@app.post("/api/contacts", status_code=201)
async def create_contact(body: ContactCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.work")
    contact_id = str(uuid.uuid4())
    consent_date = datetime.now(timezone.utc) if body.pdn_consent else None
    await database.execute(
        """INSERT INTO contacts_schema.contacts (
               contact_id, company_id, first_name, last_name, middle_name, position,
               phone, extra_phone, email, messenger, source, comment,
               pdn_consent, pdn_consent_date, owner_id
           ) VALUES (
               :cid, :company_id, :first_name, :last_name, :middle_name, :position,
               :phone, :extra_phone, :email, :messenger, :source, :comment,
               :pdn_consent, :pdn_consent_date, :owner_id
           )""",
        {
            "cid": contact_id,
            **body.model_dump(),
            "pdn_consent_date": consent_date,
            "owner_id": current_user.user_id,
        },
    )
    await kafka.publish(
        "crm.contacts.events",
        build_event_envelope(
            event_type="contact_created",
            entity_type="contact",
            entity_id=contact_id,
            actor_id=current_user.user_id,
            payload={"name": f"{body.first_name} {body.last_name}".strip(), "actor_name": current_user.full_name},
        ),
        key=contact_id,
    )
    row = await database.fetch_one("SELECT * FROM contacts_schema.contacts WHERE contact_id = :cid", {"cid": contact_id})
    return dict(row)


@app.get("/api/contacts/{contact_id}")
async def get_contact(contact_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.view")
    row = await database.fetch_one(
        """SELECT c.*, comp.name AS company_name
           FROM contacts_schema.contacts c
           LEFT JOIN contacts_schema.companies comp ON comp.company_id = c.company_id
           WHERE c.contact_id = :cid AND c.deleted_at IS NULL""",
        {"cid": contact_id},
    )
    if not row:
        raise HTTPException(status_code=404, detail="Клиент не найден")
    return dict(row)


@app.patch("/api/contacts/{contact_id}")
async def update_contact(contact_id: str, body: ContactCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.work")
    consent_date = datetime.now(timezone.utc) if body.pdn_consent else None
    await database.execute(
        """UPDATE contacts_schema.contacts
           SET company_id = :company_id, first_name = :first_name, last_name = :last_name,
               middle_name = :middle_name, position = :position, phone = :phone,
               extra_phone = :extra_phone, email = :email, messenger = :messenger,
               source = :source, comment = :comment, pdn_consent = :pdn_consent,
               pdn_consent_date = COALESCE(pdn_consent_date, :pdn_consent_date),
               updated_at = now()
           WHERE contact_id = :cid AND deleted_at IS NULL""",
        {"cid": contact_id, **body.model_dump(), "pdn_consent_date": consent_date},
    )
    row = await database.fetch_one("SELECT * FROM contacts_schema.contacts WHERE contact_id = :cid", {"cid": contact_id})
    if not row:
        raise HTTPException(status_code=404, detail="Клиент не найден")
    return dict(row)


@app.post("/api/contacts/{contact_id}/anonymize")
async def anonymize_contact(contact_id: str, current_user: CurrentUser = Depends(get_current_user)):
    """Обезличивание персональных данных клиента по 152-ФЗ без удаления связей со сделками."""
    require_permission(current_user, "contacts.work")
    await database.execute(
        """UPDATE contacts_schema.contacts
           SET first_name = 'Удалён по запросу',
               last_name = '',
               middle_name = '',
               phone = '',
               extra_phone = '',
               email = '',
               messenger = '',
               comment = '',
               is_anonymized = TRUE,
               updated_at = now()
           WHERE contact_id = :cid AND deleted_at IS NULL""",
        {"cid": contact_id},
    )
    await kafka.publish(
        "crm.contacts.events",
        build_event_envelope(
            event_type="contact_anonymized",
            entity_type="contact",
            entity_id=contact_id,
            actor_id=current_user.user_id,
            payload={"actor_name": current_user.full_name},
        ),
        key=contact_id,
    )
    return {"status": "anonymized", "contact_id": contact_id}


@app.delete("/api/contacts/{contact_id}")
async def delete_contact(contact_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "contacts.work")
    await database.execute(
        "UPDATE contacts_schema.contacts SET deleted_at = now() WHERE contact_id = :cid AND deleted_at IS NULL",
        {"cid": contact_id},
    )
    return {"status": "deleted"}
