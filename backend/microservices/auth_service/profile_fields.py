from datetime import date
from typing import Literal, get_args

from pydantic import AnyHttpUrl, BaseModel, Field


RequiredWorkProfileField = Literal["position", "departments", "roles"]
PublicProfileField = Literal[
    "managers", "office", "hired_on", "registered_at",
    "work_phone", "mobile_phone", "extension", "telegram", "teams", "zoom", "website", "linkedin",
    "nickname", "birth_date", "city", "region", "languages", "about", "skills", "interests",
]

PrivateProfileField = Literal["document_name", "employee_number", "contract_number", "document_note"]
ProfileField = PublicProfileField | PrivateProfileField | RequiredWorkProfileField
PUBLIC_PROFILE_FIELDS = frozenset(get_args(PublicProfileField))
REQUIRED_WORK_PROFILE_FIELDS = frozenset(get_args(RequiredWorkProfileField))


class ProfileDetails(BaseModel):
    office: str | None = Field(default=None, max_length=120)
    hired_on: date | None = None
    mobile_phone: str | None = Field(default=None, max_length=40)
    extension: str | None = Field(default=None, max_length=20)
    telegram: AnyHttpUrl | None = None
    teams: AnyHttpUrl | None = None
    zoom: AnyHttpUrl | None = None
    website: AnyHttpUrl | None = None
    linkedin: AnyHttpUrl | None = None
    nickname: str | None = Field(default=None, max_length=60)
    city: str | None = Field(default=None, max_length=100)
    region: str | None = Field(default=None, max_length=100)
    languages: str | None = Field(default=None, max_length=250)
    skills: str | None = Field(default=None, max_length=400)
    interests: str | None = Field(default=None, max_length=400)
    document_name: str | None = Field(default=None, max_length=200)
    employee_number: str | None = Field(default=None, max_length=60)
    contract_number: str | None = Field(default=None, max_length=80)
    document_note: str | None = Field(default=None, max_length=1000)
