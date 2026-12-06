from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class SourceCreate(BaseModel):
    type: Literal["takeout", "flickr_archive", "local_folder"]
    name: str | None = None
    path: str


class SourceOut(BaseModel):
    id: str
    type: str
    name: str
    path: str | None = None
    photo_count: int = 0
    last_synced_at: str | None = None
    created_at: str


class PhotoOut(BaseModel):
    id: str
    source_id: str
    source_name: str | None = None
    source_type: str | None = None
    filename: str
    file_path: str
    file_size: int = 0
    media_type: str = "photo"
    mime_type: str | None = None
    taken_at: str | None = None
    year: int | None = None
    month: int | None = None
    width: int | None = None
    height: int | None = None
    aspect_ratio: float | None = None
    title: str = ""
    caption: str = ""
    tags: list[str] = Field(default_factory=list)
    camera_model: str = ""
    lens_model: str = ""
    exif: dict[str, Any] = Field(default_factory=dict)
    lat: float | None = None
    lon: float | None = None
    rating: int = 0
    flag: str = "none"
    sharpness_score: float | None = None
    technical_score: float | None = None
    aesthetic_score: float | None = None
    curator_score: float | None = None
    is_blurry: bool = False
    dup_group_id: str | None = None
    dup_group_size: int = 0
    is_dup_best: bool = False
    ai_indexed: bool = False
    thumb_url: str
    preview_url: str
    original_url: str
    similarity: float | None = None
    collection_ids: list[str] = Field(default_factory=list)
    album_titles: list[str] = Field(default_factory=list)


class PhotoUpdate(BaseModel):
    rating: int | None = Field(default=None, ge=0, le=5)
    flag: Literal["none", "pick", "reject"] | None = None
    title: str | None = None
    caption: str | None = None
    tags: list[str] | None = None


class PhotoRotateRequest(BaseModel):
    delta: int | None = None      # e.g. 90 or -90
    rotation: int | None = None   # explicit 0 | 90 | 180 | 270


class PhotoBatchUpdate(BaseModel):
    photo_ids: list[str]
    rating: int | None = Field(default=None, ge=0, le=5)
    flag: Literal["none", "pick", "reject"] | None = None
    add_to_collection_id: str | None = None
    remove_from_collection_id: str | None = None


class CollectionCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    subtitle: str = ""
    description: str = ""
    theme: Literal["editorial-dark", "gallery-white", "filmstrip"] = "editorial-dark"


class CollectionUpdate(BaseModel):
    title: str | None = None
    subtitle: str | None = None
    description: str | None = None
    cover_photo_id: str | None = None
    theme: Literal["editorial-dark", "gallery-white", "filmstrip"] | None = None


class CollectionItemUpdate(BaseModel):
    custom_caption: str | None = None
    focal_x: float | None = Field(default=None, ge=0.0, le=1.0)
    focal_y: float | None = Field(default=None, ge=0.0, le=1.0)


class CollectionReorder(BaseModel):
    photo_ids: list[str]


class ExportRequest(BaseModel):
    theme: Literal["editorial-dark", "gallery-white", "filmstrip"] | None = None
    strip_gps: bool = True
    include_exif_captions: bool = True
    max_width: int = Field(default=2400, ge=800, le=4096)
    author_name: str = ""


class GoogleCredentialsInput(BaseModel):
    client_id: str
    client_secret: str


class DuplicateResolveRequest(BaseModel):
    keep_photo_id: str
    reject_others: bool = True


class PersonUpdate(BaseModel):
    name: str | None = None
    cover_face_id: str | None = None
    hidden: bool | None = None


class PersonMergeRequest(BaseModel):
    target_person_id: str
    source_person_ids: list[str]


class FaceAssignRequest(BaseModel):
    person_id: str | None = None
    new_person_name: str | None = None
    dismiss: bool | None = None
