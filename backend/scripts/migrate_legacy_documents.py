"""Import surviving legacy PDFs into the database before retiring old storage.
Run from backend with the destination DATABASE_URL and original DOCUMENT_DIR.
Dry-run is default; set APPLY_LEGACY_PDF_MIGRATION=1 to commit verified rows.
Never deletes or overwrites existing files or database bytes.
"""
import os
from pathlib import Path
from sqlalchemy import select
from app.main import SessionLocal, Document, DOCUMENT_DIR, MAX_DOCUMENT_BYTES

apply=os.getenv("APPLY_LEGACY_PDF_MIGRATION")=="1"
counts={"verified":0,"missing":0,"invalid":0,"already_stored":0}
with SessionLocal() as db:
    for row in db.scalars(select(Document).order_by(Document.id)):
        if row.generated_content is not None:
            counts["already_stored"]+=1
            continue
        name=Path(row.storage_name)
        if name.name != row.storage_name:
            counts["invalid"]+=1
            continue
        path=(DOCUMENT_DIR/name).resolve()
        if path.parent != DOCUMENT_DIR or not path.is_file():
            counts["missing"]+=1
            continue
        if path.stat().st_size != row.size_bytes or row.size_bytes > MAX_DOCUMENT_BYTES:
            counts["invalid"]+=1
            continue
        data=path.read_bytes()
        if not data.startswith(b"%PDF-") or len(data)!=row.size_bytes:
            counts["invalid"]+=1
            continue
        counts["verified"]+=1
        if apply:
            row.generated_content=data
    if apply:
        db.commit()
    else:
        db.rollback()
print({"mode":"apply" if apply else "dry-run",**counts})
if counts["missing"] or counts["invalid"]:
    raise SystemExit("Unrecoverable or invalid legacy files remain; preserve original storage and investigate")
