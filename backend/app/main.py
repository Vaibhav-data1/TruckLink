from .trip_math import distance_metres, staged_fare
import base64
import hashlib
import hmac
import json
import os
import secrets
import uuid
from decimal import Decimal, ROUND_HALF_UP
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import delete, BigInteger, LargeBinary, Boolean, Float, ForeignKey, Index, Integer, String, Text, create_engine, inspect, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker


DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./trucklink.db")
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+psycopg://", 1)
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg://", 1)
if DATABASE_URL.startswith("sqlite"):
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
else:
    engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
TOKEN_SECRET = os.getenv("JWT_SECRET", "local-development-secret-change-me")
DEMO_OTP = os.getenv("DEMO_OTP", "true").lower() == "true"
if os.getenv("TRUCKLINK_ENV") == "staging" and (len(TOKEN_SECRET)<32 or TOKEN_SECRET=="local-development-secret-change-me" or not DATABASE_URL.startswith("postgresql+psycopg://")):
    raise RuntimeError("Public staging requires a strong secret and dedicated PostgreSQL database")
if os.getenv("TRUCKLINK_ENV") == "production":
    if len(TOKEN_SECRET) < 32 or TOKEN_SECRET == "local-development-secret-change-me" or DEMO_OTP or os.getenv("ENABLE_LOCAL_LOGIN_OTP", "false").lower() == "true" or os.getenv("CORS_ORIGINS", "*") == "*":
        raise RuntimeError("Production requires explicit secure secret, restricted origins and disabled demo OTP")
DOCUMENT_DIR = Path(os.getenv("DOCUMENT_DIR", "./uploads")).resolve()
RATE_PER_KM = float(os.getenv("RATE_PER_KM", "20"))
MINIMUM_FARE = float(os.getenv("MINIMUM_FARE", "500"))
VEHICLE_MULTIPLIERS = {"mini": 1.0, "pickup": 1.15, "truck": 1.35, "heavy": 1.7}
OTP_TTL_MINUTES = 10
MAX_DOCUMENT_BYTES = 10 * 1024 * 1024


class Base(DeclarativeBase):
    pass


def generate_tracking_number() -> str:
    return f"TL-{datetime.now(timezone.utc).year}-{secrets.token_hex(4).upper()}"


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    phone: Mapped[str] = mapped_column(String(20))
    role: Mapped[str] = mapped_column(String(12))
    password_hash: Mapped[str] = mapped_column(String(256))
    sandbox_identity: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    auth_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Truck(Base):
    __tablename__ = "trucks"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    driver_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    vehicle_type: Mapped[str] = mapped_column(String(20), default="truck")
    registration: Mapped[str] = mapped_column(String(20))
    capacity_kg: Mapped[float] = mapped_column(Float)


class FreightRequest(Base):
    __tablename__ = "freight_requests"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    driver_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    pickup: Mapped[str] = mapped_column(String(200))
    destination: Mapped[str] = mapped_column(String(200))
    pickup_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    pickup_lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    destination_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    destination_lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    goods_type: Mapped[str] = mapped_column(String(100))
    weight_kg: Mapped[float] = mapped_column(Float)
    description: Mapped[str] = mapped_column(Text, default="")
    distance_km: Mapped[float] = mapped_column(Float)
    fare: Mapped[float] = mapped_column(Float)
    vehicle_type: Mapped[str] = mapped_column(String(20), default="truck")
    status: Mapped[str] = mapped_column(String(24), default="open", index=True)
    otp_hash: Mapped[str | None] = mapped_column(String(128), nullable=True)
    otp_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    otp_kind: Mapped[str | None] = mapped_column(String(12), nullable=True)
    otp_expires_at: Mapped[datetime | None] = mapped_column(nullable=True)
    tracking_number: Mapped[str] = mapped_column(String(24), nullable=False, default=generate_tracking_number)
    location_sharing_consent: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


Index("uq_freight_requests_tracking_number", FreightRequest.tracking_number, unique=True)


class Payment(Base):
    __tablename__ = "payments"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), index=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    driver_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    amount: Mapped[float] = mapped_column(Float)  # legacy compatibility mirror
    amount_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    kind: Mapped[str] = mapped_column(String(24))
    status: Mapped[str] = mapped_column(String(20), default="simulated")
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


Index("uq_payment_stage", Payment.booking_id, Payment.kind, unique=True)


class Location(Base):
    __tablename__ = "locations"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), index=True)
    driver_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    accuracy: Mapped[float | None] = mapped_column(Float, nullable=True)
    speed: Mapped[float | None] = mapped_column(Float, nullable=True)
    heading: Mapped[float | None] = mapped_column(Float, nullable=True)
    sample_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    captured_at: Mapped[datetime | None] = mapped_column(nullable=True)
    recorded_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


Index("uq_location_sample", Location.booking_id, Location.sample_id, unique=True)


class Document(Base):
    __tablename__ = "documents"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), index=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    filename: Mapped[str] = mapped_column(String(255))
    storage_name: Mapped[str] = mapped_column(String(100), unique=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
    generated_content: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


class TripFeedback(Base):
    __tablename__ = "trip_feedback"
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), primary_key=True)
    rating: Mapped[int] = mapped_column(Integer)
    comment: Mapped[str] = mapped_column(Text, default="")


class TripDispute(Base):
    __tablename__ = "trip_disputes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), index=True)
    reporter_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="open")


class DemoServiceRecord(Base):
    __tablename__ = "demo_service_records"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    booking_id: Mapped[int | None] = mapped_column(ForeignKey("freight_requests.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(32))
    data: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


class DemoAuthorization(Base):
    __tablename__ = "demo_authorizations"
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    final_paise: Mapped[int | None] = mapped_column(Integer, nullable=True)
    payout_paise: Mapped[int | None] = mapped_column(Integer, nullable=True)


class MileageEvidence(Base):
    __tablename__ = "mileage_evidence"
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), primary_key=True)
    start_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    end_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    start_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    end_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)


class AuthWindow(Base):
    __tablename__ = "auth_windows"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    bucket: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=1)


class LoginChallenge(Base):
    __tablename__ = "login_challenges"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    digest: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column()
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used: Mapped[bool] = mapped_column(Boolean, default=False)


def migrate_database(database_engine=engine):
    Base.metadata.create_all(database_engine)
    column_additions = {
        "users": {"sandbox_identity": "BOOLEAN NOT NULL DEFAULT FALSE", "auth_version": "INTEGER NOT NULL DEFAULT 0"},
        "payments": {"amount_paise": "BIGINT"},
        "documents": {"generated_content": "BYTEA" if database_engine.dialect.name == "postgresql" else "BLOB"},
        "freight_requests": {
            "tracking_number": "VARCHAR(24)",
            "started_at": "TIMESTAMP",
            "pickup_lat": "FLOAT", "pickup_lon": "FLOAT",
            "destination_lat": "FLOAT", "destination_lon": "FLOAT",
            "otp_attempts": "INTEGER NOT NULL DEFAULT 0",
            "ended_at": "TIMESTAMP",
            "location_sharing_consent": "BOOLEAN NOT NULL DEFAULT FALSE",
        },
        "locations": {
            "accuracy": "FLOAT",
            "speed": "FLOAT",
            "heading": "FLOAT",
            "sample_id": "VARCHAR(36)",
            "captured_at": "TIMESTAMP",
        },
    }
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        for table_name, columns in column_additions.items():
            existing = {column["name"] for column in inspector.get_columns(table_name)}
            for name, definition in columns.items():
                if name not in existing:
                    connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {name} {definition}"))
        for row in connection.execute(text("SELECT id, amount FROM payments WHERE amount_paise IS NULL")).mappings():
            paise = int((Decimal(str(row["amount"])) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
            connection.execute(text("UPDATE payments SET amount_paise=:paise WHERE id=:id"), {"paise":paise, "id":row["id"]})
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_stage ON payments (booking_id, kind)"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_location_sample ON locations (booking_id, sample_id)"))
        rows = connection.execute(
            text("SELECT id FROM freight_requests WHERE tracking_number IS NULL OR tracking_number = ''")
        ).scalars()
        for booking_id in rows:
            connection.execute(
                text("UPDATE freight_requests SET tracking_number = :tracking_number WHERE id = :booking_id"),
                {"tracking_number": generate_tracking_number(), "booking_id": booking_id},
            )
        connection.execute(
            text("CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_requests_tracking_number "
                 "ON freight_requests (tracking_number)")
        )


migrate_database()

app = FastAPI(title="TruckLink API", version="1.0.0")
allowed_origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "*").split(",")]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=allowed_origins != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

bearer = HTTPBearer(auto_error=False)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    hashed = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return f"{base64.urlsafe_b64encode(salt).decode()}:{base64.urlsafe_b64encode(hashed).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt_text, hash_text = stored.split(":", 1)
        salt = base64.urlsafe_b64decode(salt_text)
        expected = base64.urlsafe_b64decode(hash_text)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def create_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    header = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = b64(json.dumps({"sub": str(user.id), "role": user.role, "ver":user.auth_version, "exp": int((now + timedelta(hours=12)).timestamp())}).encode())
    unsigned = f"{header}.{payload}"
    signature = b64(hmac.new(TOKEN_SECRET.encode(), unsigned.encode(), hashlib.sha256).digest())
    return f"{unsigned}.{signature}"


def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not credentials:
        raise HTTPException(status_code=401, detail="Sign in to continue")
    try:
        header, payload, signature = credentials.credentials.split(".")
        unsigned = f"{header}.{payload}"
        expected = b64(hmac.new(TOKEN_SECRET.encode(), unsigned.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            raise ValueError("Signature mismatch")
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if data["exp"] < datetime.now(timezone.utc).timestamp():
            raise ValueError("Token expired")
        user = db.get(User, int(data["sub"]))
        if not user or data.get("ver",0) != user.auth_version or (os.getenv("TRUCKLINK_ENV") == "staging" and not user.sandbox_identity):
            raise ValueError("Unknown or revoked session")
        return user
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=401, detail="Your session expired. Please sign in again")


def require_role(role: str):
    def role_guard(user: User = Depends(current_user)) -> User:
        if user.role != role:
            raise HTTPException(status_code=403, detail=f"This action is for {role}s")
        return user

    return role_guard


class RegisterInput(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    phone: str = Field(min_length=8, max_length=20)
    password: str = Field(min_length=8, max_length=128)
    role: Literal["customer", "driver"]
    vehicle_type: Literal["mini", "pickup", "truck", "heavy"] = "truck"
    registration: str = Field(default="", max_length=20)
    capacity_kg: float = Field(default=5000, gt=0, le=100000)


class LoginInput(BaseModel):
    email: EmailStr
    password: str


class ProfileInput(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=8, max_length=20)


class BookingInput(BaseModel):
    pickup: str = Field(min_length=2, max_length=200)
    destination: str = Field(min_length=2, max_length=200)
    pickup_lat: float | None = Field(default=None, ge=-90, le=90)
    pickup_lon: float | None = Field(default=None, ge=-180, le=180)
    destination_lat: float | None = Field(default=None, ge=-90, le=90)
    destination_lon: float | None = Field(default=None, ge=-180, le=180)
    goods_type: str = Field(min_length=2, max_length=100)
    weight_kg: float = Field(gt=0, le=100000)
    description: str = Field(default="", max_length=2000)
    distance_km: float = Field(gt=0, le=5000)
    vehicle_type: Literal["mini", "pickup", "truck", "heavy"] = "truck"


class OtpInput(BaseModel):
    kind: Literal["start", "delivery"]


class VerifyOtpInput(BaseModel):
    kind: Literal["start", "delivery"]
    code: str = Field(min_length=6, max_length=6)


class LocationInput(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy: float | None = Field(default=None, ge=0, le=100000)
    speed: float | None = Field(default=None, ge=0, le=1000)
    heading: float | None = Field(default=None, ge=0, lt=360)
    sample_id: str | None = Field(default=None, min_length=1, max_length=36)
    captured_at: datetime | None = None


class LocationConsentInput(BaseModel):
    consent: bool


def user_view(user: User) -> dict:
    return {"id": user.id, "name": user.name, "email": user.email, "phone": user.phone, "role": user.role}


def booking_view(booking: FreightRequest, db: Session) -> dict:
    driver = db.get(User, booking.driver_id) if booking.driver_id else None
    payment_rows = list(db.scalars(select(Payment).where(Payment.booking_id == booking.id)))
    paid_paise = sum(payment_paise(payment) for payment in payment_rows if payment.kind != "payout")
    paid = paid_paise / 100
    auth = db.get(DemoAuthorization, booking.id)
    final_fare = auth.final_paise / 100 if auth and auth.final_paise is not None else None
    return {
        "id": booking.id,
        "customer_id": booking.customer_id,
        "driver_id": booking.driver_id,
        "driver_name": driver.name if driver else None,
        "started_at": utc_datetime(booking.started_at).isoformat() if booking.started_at else None,
        "ended_at": utc_datetime(booking.ended_at).isoformat() if booking.ended_at else None,
        "pickup": booking.pickup,
        "destination": booking.destination,
        "pickup_lat": booking.pickup_lat, "pickup_lon": booking.pickup_lon,
        "destination_lat": booking.destination_lat, "destination_lon": booking.destination_lon,
        "goods_type": booking.goods_type,
        "weight_kg": booking.weight_kg,
        "description": booking.description,
        "distance_km": booking.distance_km,
        "fare": booking.fare,
        "vehicle_type": booking.vehicle_type,
        "status": booking.status,
        "tracking_number": booking.tracking_number,
        "location_sharing_consent": booking.location_sharing_consent,
        "paid": paid,
        "paid_paise": paid_paise,
        "final_demo_fare": final_fare,
        "balance": max((auth.final_paise if final_fare is not None else rupees_to_paise(booking.fare)) - paid_paise, 0) / 100,
        "created_at": booking.created_at.isoformat(),
    }


def get_booking(booking_id: int, db: Session) -> FreightRequest:
    booking = db.get(FreightRequest, booking_id)
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    return booking


def can_view_booking(booking: FreightRequest, user: User):
    if user.role == "customer" and booking.customer_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    if user.role == "driver" and booking.driver_id != user.id and booking.status != "open":
        raise HTTPException(status_code=404, detail="Booking not found")


def is_booking_participant(booking: FreightRequest, user: User) -> bool:
    return user.id in {booking.customer_id, booking.driver_id}


def tracking_status(booking: FreightRequest, location: Location | None, now: datetime | None = None) -> tuple[str, float | None]:
    if booking.status in {"delivered", "completed", "cancelled"}:
        return "TRIP COMPLETED", None
    if not location:
        return "WAITING FOR GPS", None
    recorded = location.captured_at or location.recorded_at
    if recorded.tzinfo is None:
        recorded = recorded.replace(tzinfo=timezone.utc)
    age = max(0.0, ((now or datetime.now(timezone.utc)) - recorded).total_seconds())
    if age <= 10:
        return "LIVE", age
    if age <= 30:
        return "DELAYED", age
    return "OFFLINE", age


def utc_datetime(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


@app.get("/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.post("/api/auth/register", status_code=201)
def register(payload: RegisterInput, db: Session = Depends(get_db)):
    if os.getenv("TRUCKLINK_ENV") == "staging":
        raise HTTPException(status_code=403, detail="Public staging permits synthetic accounts only")
    email = payload.email.lower()
    if email.endswith("@trucklink.invalid") or payload.phone.strip().startswith("demo-"):
        raise HTTPException(status_code=422, detail="Reserved sandbox identity")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(name=payload.name.strip(), email=email, phone=payload.phone.strip(), role=payload.role, password_hash=hash_password(payload.password))
    db.add(user)
    db.flush()
    if user.role == "driver":
        db.add(Truck(driver_id=user.id, vehicle_type=payload.vehicle_type, registration=payload.registration.strip() or "DEMO", capacity_kg=payload.capacity_kg))
    db.commit()
    db.refresh(user)
    return {"token": create_token(user), "user": user_view(user)}


@app.post("/api/auth/login")
def login(payload: LoginInput, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    if not user or (os.getenv("TRUCKLINK_ENV") == "staging" and not user.sandbox_identity) or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    return {"token": create_token(user), "user": user_view(user)}


@app.get("/api/auth/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    result = user_view(user)
    if user.role == "driver":
        truck = db.scalar(select(Truck).where(Truck.driver_id == user.id))
        if truck:
            result["truck"] = {"vehicle_type": truck.vehicle_type, "registration": truck.registration, "capacity_kg": truck.capacity_kg}
    return result


@app.patch("/api/auth/me")
def update_profile(payload: ProfileInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.name = payload.name.strip()
    if not user.sandbox_identity:
        if payload.phone.strip().startswith("demo-"):
            raise HTTPException(status_code=422, detail="Reserved sandbox identity")
        user.phone = payload.phone.strip()
    db.commit()
    db.refresh(user)
    return user_view(user)


@app.post("/api/bookings", status_code=201)
def create_booking(payload: BookingInput, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    if (payload.pickup_lat is None) != (payload.pickup_lon is None) or (payload.destination_lat is None) != (payload.destination_lon is None):
        raise HTTPException(status_code=422, detail="Provide both latitude and longitude or neither")
    fare = max(MINIMUM_FARE, round(payload.distance_km * RATE_PER_KM * VEHICLE_MULTIPLIERS[payload.vehicle_type]))
    booking = FreightRequest(
        customer_id=user.id,
        pickup=payload.pickup.strip(),
        destination=payload.destination.strip(),
        pickup_lat=payload.pickup_lat, pickup_lon=payload.pickup_lon,
        destination_lat=payload.destination_lat, destination_lon=payload.destination_lon,
        goods_type=payload.goods_type.strip(),
        weight_kg=payload.weight_kg,
        description=payload.description.strip(),
        distance_km=payload.distance_km,
        fare=fare,
        vehicle_type=payload.vehicle_type,
    )
    db.add(booking)
    db.commit()
    db.refresh(booking)
    return booking_view(booking, db)


@app.get("/api/bookings")
def list_bookings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = select(FreightRequest).join(User, User.id == FreightRequest.customer_id).where(User.sandbox_identity == user.sandbox_identity)
    if user.role == "customer":
        query = query.where(FreightRequest.customer_id == user.id)
    else:
        query = query.where((FreightRequest.status == "open") | (FreightRequest.driver_id == user.id))
    return [booking_view(row, db) for row in db.scalars(query.order_by(FreightRequest.created_at.desc()))]


@app.get("/api/bookings/{booking_id}")
def booking_detail(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    ensure_market_boundary(booking, user, db)
    can_view_booking(booking, user)
    result = booking_view(booking, db)
    result["payments"] = [
        {"amount": payment_paise(item)/100, "amount_paise": payment_paise(item), "kind": item.kind, "status": item.status, "created_at": item.created_at.isoformat()}
        for item in db.scalars(select(Payment).where(Payment.booking_id == booking.id).order_by(Payment.created_at))
    ]
    return result


@app.post("/api/bookings/{booking_id}/accept")
def accept_booking(booking_id: int, user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    job = get_booking(booking_id, db)
    ensure_market_boundary(job, user, db)
    truck = db.scalar(select(Truck).where(Truck.driver_id == user.id))
    if not truck or truck.capacity_kg < job.weight_kg or truck.vehicle_type != job.vehicle_type:
        raise HTTPException(status_code=409, detail="Vehicle capacity is insufficient")
    result = db.execute(
        update(FreightRequest)
        .where(FreightRequest.id == booking_id, FreightRequest.status == "open", FreightRequest.driver_id.is_(None))
        .values(status="accepted", driver_id=user.id)
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="This job is no longer available")
    db.commit()
    return booking_view(get_booking(booking_id, db), db)


@app.post("/api/bookings/{booking_id}/otp")
def issue_otp(booking_id: int, payload: OtpInput, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.customer_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    lock_booking(booking, db)
    valid_status = booking.status in ({"accepted", "awaiting_loading"} if payload.kind == "start" else {"in_transit", "delivered"})
    if not valid_status:
        raise HTTPException(status_code=409, detail="This trip is not ready for verification")
    code = f"{secrets.randbelow(1_000_000):06d}"
    if booking.otp_expires_at and utc_datetime(booking.otp_expires_at) > datetime.now(timezone.utc) + timedelta(minutes=9, seconds=30):
        raise HTTPException(status_code=429, detail="Wait 30 seconds before generating another code")
    booking.otp_hash = hmac.new(TOKEN_SECRET.encode(), f"{booking.id}:{payload.kind}:{code}".encode(), hashlib.sha256).hexdigest()
    booking.otp_attempts = 0
    booking.otp_kind = payload.kind
    booking.otp_expires_at = datetime.now(timezone.utc) + timedelta(minutes=OTP_TTL_MINUTES)
    if payload.kind == "start":
        booking.status = "awaiting_loading"
    else:
        booking.status = "delivered"
        booking.ended_at = datetime.now(timezone.utc)
        booking.location_sharing_consent = False
    db.commit()
    response = {"message": "Demo verification code created. Share it with your driver.", "expires_in_minutes": OTP_TTL_MINUTES}
    if DEMO_OTP:
        response["demo_code"] = code
        response["demo_label"] = "Development only — no SMS was sent"
    return response


@app.post("/api/bookings/{booking_id}/verify-otp")
def verify_otp(booking_id: int, payload: VerifyOtpInput, user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.driver_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    lock_booking(booking, db)
    expected_status = "awaiting_loading" if payload.kind == "start" else "delivered"
    if booking.status != expected_status or booking.otp_kind != payload.kind or not booking.otp_hash or not booking.otp_expires_at:
        raise HTTPException(status_code=409, detail="No active verification code for this trip")
    expires = booking.otp_expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Verification code expired. Ask the customer for a new one.")
    if booking.otp_attempts >= 5:
        raise HTTPException(status_code=429, detail="Request a fresh verification code")
    if not hmac.compare_digest(booking.otp_hash, hmac.new(TOKEN_SECRET.encode(), f"{booking.id}:{payload.kind}:{payload.code}".encode(), hashlib.sha256).hexdigest()):
        booking.otp_attempts += 1
        db.commit()
        raise HTTPException(status_code=400, detail="Verification code is incorrect")
    booking.otp_attempts = 0
    booking.otp_hash = None
    booking.otp_kind = None
    booking.otp_expires_at = None
    booking.status = "loading_verified" if payload.kind == "start" else "completed"
    if payload.kind == "start":
        booking.status = "in_transit"
        booking.started_at = datetime.now(timezone.utc)
    if payload.kind == "delivery":
        booking.driver_id = user.id
        booking.ended_at = booking.ended_at or datetime.now(timezone.utc)
        booking.location_sharing_consent = False
    store_trip_pdf(booking, user, db, "delivery" if payload.kind == "delivery" else "loading")
    if payload.kind == "start":
        apply_demo_advance(booking, db)
    else:
        finalize_demo_payment(booking, user, db)
    db.commit()
    return booking_view(booking, db)


@app.patch("/api/bookings/{booking_id}/status")
def update_status(
    booking_id: int,
    status: Literal["in_transit", "cancelled"],
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    booking = get_booking(booking_id, db)
    if status == "cancelled":
        if user.role != "customer" or booking.customer_id != user.id or booking.status not in {"open", "accepted"}:
            raise HTTPException(status_code=403, detail="This booking cannot be cancelled")
    elif user.role != "driver" or booking.driver_id != user.id or booking.status != "loading_verified":
        raise HTTPException(status_code=409, detail="Verify loading before starting this trip")
    booking.status = status
    if status == "in_transit":
        booking.started_at = datetime.now(timezone.utc)
    if status == "cancelled":
        booking.location_sharing_consent = False
    db.commit()
    return booking_view(booking, db)


@app.post("/api/bookings/{booking_id}/payment")
def simulate_payment(booking_id: int, kind: Literal["deposit", "prearrival", "settlement"], user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.customer_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    lock_booking(booking, db)
    rows = list(db.scalars(select(Payment).where(Payment.booking_id == booking.id)))
    auth = db.get(DemoAuthorization, booking.id)
    if auth and auth.enabled:
        raise HTTPException(status_code=409, detail="Automatic sandbox payment is enabled")
    if kind == "deposit":
        if booking.status not in {"accepted", "awaiting_loading", "loading_verified", "in_transit", "delivered"}:
            raise HTTPException(status_code=409, detail="A deposit is available after a driver accepts")
        if any(row.kind == "deposit" for row in rows):
            raise HTTPException(status_code=409, detail="Deposit has already been recorded")
        amount = min(booking.fare, staged_fare(booking.distance_km, booking.distance_km, RATE_PER_KM * VEHICLE_MULTIPLIERS[booking.vehicle_type], MINIMUM_FARE)["advance_paise"] / 100)
    elif kind == "prearrival":
        if booking.status != "in_transit" or not any(row.kind == "deposit" for row in rows) or any(row.kind == "prearrival" for row in rows):
            raise HTTPException(status_code=409, detail="Advance required; pre-arrival payment available once during a trip")
        amount = max(rupees_to_paise(booking.fare) - sum(payment_paise(row) for row in rows if row.kind != "payout"), 0) / 100
    else:
        if booking.status != "completed":
            raise HTTPException(status_code=409, detail="Settlement is available after delivery verification")
        if any(row.kind == "settlement" for row in rows):
            raise HTTPException(status_code=409, detail="Settlement has already been recorded")
        amount = round(max(booking.fare - sum(row.amount for row in rows), 0), 2)
    if amount <= 0:
        raise HTTPException(status_code=409, detail="No balance remains")
    payment = Payment(booking_id=booking.id, customer_id=user.id, driver_id=booking.driver_id, amount=amount, amount_paise=rupees_to_paise(amount), kind=kind)
    db.add(payment)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Payment stage already recorded")
    return {"amount": amount, "kind": kind, "status": "simulated", "message": "Demo payment recorded; no money was transferred"}


@app.post("/api/bookings/{booking_id}/location")
def add_location(booking_id: int, payload: LocationInput, user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.driver_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status != "in_transit" or not booking.location_sharing_consent:
        raise HTTPException(status_code=409, detail="Location sharing is only available during your active trip")
    lock_booking(booking, db)
    if booking.status != "in_transit" or not booking.location_sharing_consent:
        raise HTTPException(status_code=409, detail="Location sharing is no longer active")
    now = datetime.now(timezone.utc)
    captured = utc_datetime(payload.captured_at) if payload.captured_at else now
    if captured > now + timedelta(seconds=5) or captured < now - timedelta(hours=1) or (booking.started_at and captured < utc_datetime(booking.started_at)):
        raise HTTPException(status_code=422, detail="GPS capture time outside active trip window")
    existing = db.scalar(select(Location).where(Location.booking_id == booking.id, Location.sample_id == payload.sample_id)) if payload.sample_id else None
    if existing:
        location = existing
    else:
        location = Location(
            booking_id=booking.id, driver_id=user.id, latitude=payload.latitude,
            longitude=payload.longitude, accuracy=payload.accuracy, speed=payload.speed,
            heading=payload.heading, recorded_at=now, captured_at=captured, sample_id=payload.sample_id,
        )
        db.add(location)
        db.flush()
        maybe_demo_prearrival(booking, user, db)
        db.commit()
    now = datetime.now(timezone.utc)
    status, age = tracking_status(booking, location, now)
    return {
        "id": location.id,
        "recorded_at": utc_datetime(location.captured_at or location.recorded_at).isoformat(),
        "server_time": now.isoformat(),
        "status": status,
        "age_seconds": age,
        "location": {
            "id": location.id,
            "latitude": location.latitude,
            "longitude": location.longitude,
            "accuracy": location.accuracy,
            "speed": location.speed,
            "heading": location.heading,
        },
    }


@app.post("/api/bookings/{booking_id}/location/consent")
def update_location_consent(
    booking_id: int,
    payload: LocationConsentInput,
    user: User = Depends(require_role("driver")),
    db: Session = Depends(get_db),
):
    booking = get_booking(booking_id, db)
    if booking.driver_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    if payload.consent and booking.status != "in_transit":
        raise HTTPException(status_code=409, detail="Location sharing is only available during an active trip")
    booking.location_sharing_consent = payload.consent
    db.commit()
    return {"consent": booking.location_sharing_consent}


@app.get("/api/bookings/{booking_id}/location")
def latest_location(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    can_view_booking(booking, user)
    if booking.status not in {"in_transit", "delivered", "completed", "cancelled"}:
        raise HTTPException(status_code=409, detail="Location is not available before the trip starts")
    location = db.scalar(select(Location).where(Location.booking_id == booking.id).order_by(Location.recorded_at.desc()))
    now = datetime.now(timezone.utc)
    status, age = tracking_status(booking, location, now)
    return {
        "tracking_number": booking.tracking_number,
        "status": status,
        "age_seconds": age,
        "server_time": now.isoformat(),
        "location": None if not location else {
            "id": location.id,
            "latitude": location.latitude,
            "longitude": location.longitude,
            "accuracy": location.accuracy,
            "speed": location.speed,
            "heading": location.heading,
        },
        "recorded_at": None if not location else utc_datetime(location.recorded_at).isoformat(),
        "stale": status in {"DELAYED", "OFFLINE"},
    }


@app.get("/api/bookings/{booking_id}/location/history")
def location_history(
    booking_id: int,
    limit: int = 200,
    after_id: int | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status not in {"in_transit", "delivered", "completed", "cancelled"}:
        raise HTTPException(status_code=409, detail="Location history is not available before the trip starts")
    if not 1 <= limit <= 500:
        raise HTTPException(status_code=422, detail="History limit must be between 1 and 500")
    query = select(Location).where(Location.booking_id == booking.id)
    if after_id is not None:
        query = query.where(Location.id > after_id)
    rows = list(db.scalars(query.order_by(Location.id.desc()).limit(limit)))
    rows.reverse()
    return {
        "tracking_number": booking.tracking_number,
        "locations": [
            {
                "id": row.id,
                "latitude": row.latitude,
                "longitude": row.longitude,
                "accuracy": row.accuracy,
                "speed": row.speed,
                "heading": row.heading,
                "recorded_at": utc_datetime(row.captured_at or row.recorded_at).isoformat(),
            }
            for row in rows
        ],
    }


@app.get("/api/tracking/{tracking_number}")
def lookup_tracking_number(
    tracking_number: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    booking = db.scalar(select(FreightRequest).where(FreightRequest.tracking_number == tracking_number))
    if not booking or not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Tracking number not found")
    return booking_view(booking, db)


@app.post("/api/bookings/{booking_id}/documents", status_code=201)
async def upload_document(
    booking_id: int,
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    booking = get_booking(booking_id, db)
    can_view_booking(booking, user)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    if os.getenv("TRUCKLINK_ENV") == "staging":
        raise HTTPException(status_code=403, detail="Use generated demo PDFs in public staging; do not upload personal documents")
    if not file.filename or not file.filename.lower().endswith(".pdf") or file.content_type not in {"application/pdf", "application/octet-stream"}:
        raise HTTPException(status_code=415, detail="Upload a PDF document")
    content = await file.read(MAX_DOCUMENT_BYTES + 1)
    if len(content) > MAX_DOCUMENT_BYTES:
        raise HTTPException(status_code=413, detail="PDF must be 10 MB or smaller")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=415, detail="The uploaded file is not a valid PDF")
    storage_name = f"{uuid.uuid4()}.pdf"
    document = Document(
        id=str(uuid.uuid4()),
        booking_id=booking.id,
        owner_id=user.id,
        filename=Path(file.filename).name[:255],
        storage_name=storage_name,
        size_bytes=len(content),
        generated_content=content,
    )
    db.add(document)
    db.commit()
    return {"id": document.id, "filename": document.filename, "size_bytes": document.size_bytes}


@app.get("/api/bookings/{booking_id}/documents")
def list_documents(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    return [
        {"id": item.id, "filename": item.filename, "size_bytes": item.size_bytes, "download_url": f"/api/documents/{item.id}"}
        for item in db.scalars(select(Document).where(Document.booking_id == booking.id))
    ]


@app.get("/api/documents/{document_id}")
def download_document(document_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from fastapi.responses import FileResponse

    document = db.get(Document, document_id)
    if not document:
        raise HTTPException(status_code=404, detail="Document not found")
    booking = get_booking(document.booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Document not found")
    if document.generated_content is not None:
        from urllib.parse import quote
        return Response(document.generated_content, media_type="application/pdf", headers={"Content-Disposition": "attachment; filename*=UTF-8\'\'"+quote(document.filename, safe="")})
    path = DOCUMENT_DIR / document.storage_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Document file is not available")
    return FileResponse(path, media_type="application/pdf", filename=document.filename)


@app.get("/api/bookings/{booking_id}/trip-meter")
def trip_meter(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Observed GPS distance only; gaps are not treated as verified mileage."""
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    truck = db.scalar(select(Truck).where(Truck.driver_id == booking.driver_id)) if booking.driver_id else None
    metres = 0.0
    gaps = 0
    previous = None
    for point in db.scalars(select(Location).where(Location.booking_id == booking.id).order_by(Location.id)):
        if point.accuracy is None or point.accuracy > 50 or (point.speed is not None and point.speed > 45):
            gaps += 1
            previous = None
            continue
        if previous is not None:
            seconds = (utc_datetime(point.captured_at or point.recorded_at) - utc_datetime(previous.captured_at or previous.recorded_at)).total_seconds()
            segment = distance_metres(previous.latitude, previous.longitude, point.latitude, point.longitude)
            if seconds <= 0 or seconds > 30 or segment / seconds > 45:
                gaps += 1
            elif segment >= max(5, (point.accuracy + previous.accuracy) / 2):
                metres += segment
            else:
                continue
        previous = point
    elapsed = None
    if booking.started_at:
        end = utc_datetime(booking.ended_at) if booking.ended_at else datetime.now(timezone.utc)
        elapsed = max(0, int((end - utc_datetime(booking.started_at)).total_seconds()))
    rate = RATE_PER_KM * VEHICLE_MULTIPLIERS[booking.vehicle_type]
    return {"truck_id": truck.id if truck else None, "observed_km": round(metres / 1000, 3),
            "gps_review_required": bool(gaps),
            "elapsed_seconds": elapsed, "gps_gaps": gaps,
            "fare_preview": staged_fare(booking.distance_km, metres / 1000, rate, MINIMUM_FARE),
            "billing_authoritative": False, "payment_mode": "preview_only"}


class FeedbackInput(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=1000)


class DisputeInput(BaseModel):
    reason: str = Field(min_length=10, max_length=2000)


@app.post("/api/bookings/{booking_id}/feedback", status_code=201)
def submit_feedback(booking_id: int, payload: FeedbackInput, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.customer_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status != "completed" or db.get(TripFeedback, booking_id):
        raise HTTPException(status_code=409, detail="Feedback requires a completed, unrated trip")
    db.add(TripFeedback(booking_id=booking_id, rating=payload.rating, comment=payload.comment))
    db.commit()
    return {"rating": payload.rating}


@app.post("/api/bookings/{booking_id}/disputes", status_code=201)
def create_dispute(booking_id: int, payload: DisputeInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    row = TripDispute(booking_id=booking_id, reporter_id=user.id, reason=payload.reason)
    db.add(row)
    db.commit()
    return {"id": row.id, "status": row.status}


@app.get("/api/bookings/{booking_id}/disputes")
def list_disputes(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    return [{"id": row.id, "reason": row.reason, "status": row.status} for row in db.scalars(select(TripDispute).where(TripDispute.booking_id == booking_id, TripDispute.reporter_id == user.id))]


@app.get("/api/driver/earnings")
def driver_earnings(user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    trips = list(db.scalars(select(FreightRequest).where(FreightRequest.driver_id == user.id, FreightRequest.status == "completed")))
    payouts = list(db.scalars(select(Payment).where(Payment.driver_id == user.id, Payment.kind == "payout")))
    return {"completed_trips": len(trips), "estimated_gross_rupees": round(sum(t.fare for t in trips), 2), "sandbox_payout_rupees": sum(payment_paise(p) for p in payouts)/100, "verified_payout_rupees": 0, "mode": "demo_estimates_only"}


@app.get("/api/driver/matching")
def matching_loads(user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    truck = db.scalar(select(Truck).where(Truck.driver_id == user.id))
    if not truck:
        return []
    last = db.scalar(select(FreightRequest).where(FreightRequest.driver_id == user.id, FreightRequest.status == "completed").order_by(FreightRequest.id.desc()).limit(1))
    jobs = list(db.scalars(select(FreightRequest).join(User, User.id == FreightRequest.customer_id).where(User.sandbox_identity == user.sandbox_identity, FreightRequest.status == "open", FreightRequest.weight_kg <= truck.capacity_kg, FreightRequest.vehicle_type == truck.vehicle_type)))
    results = []
    for job in jobs:
        distance = None
        if last and all(v is not None for v in (last.destination_lat, last.destination_lon, job.pickup_lat, job.pickup_lon)):
            distance = round(distance_metres(last.destination_lat, last.destination_lon, job.pickup_lat, job.pickup_lon) / 1000, 2)
        candidate = distance <= 30 if distance is not None else bool(last and job.pickup.strip().casefold() == last.destination.strip().casefold())
        results.append({**booking_view(job, db), "return_load_candidate": candidate, "return_pickup_km": distance})
    return sorted(results, key=lambda job: (not job["return_load_candidate"], job["return_pickup_km"] if job["return_pickup_km"] is not None else float("inf")))


@app.get("/api/bookings/{booking_id}/delivery-proof")
def delivery_proof(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status != "completed":
        raise HTTPException(status_code=409, detail="Delivery has not been verified")
    return {"tracking_number": booking.tracking_number, "pickup": booking.pickup,
            "destination": booking.destination, "goods_type": booking.goods_type,
            "driver_id": booking.driver_id, "verified_at": utc_datetime(booking.ended_at).isoformat() if booking.ended_at else None,
            "verification": "trip_otp", "official_document": False}


@app.get("/api/bookings/{booking_id}/arrival-estimate")
def arrival_estimate(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    meter = trip_meter(booking_id, user, db)
    booking = get_booking(booking_id, db)
    remaining = max(0, booking.distance_km - meter["observed_km"])
    elapsed = meter["elapsed_seconds"] or 0
    speed = meter["observed_km"] / (elapsed / 3600) if elapsed >= 120 else 0
    eta = round(remaining / speed * 60) if speed >= 5 and not meter["gps_gaps"] else None
    latest = db.scalar(select(Location).where(Location.booking_id == booking.id).order_by(Location.id.desc()).limit(1))
    routed = None
    if latest and booking.status == "in_transit" and booking.location_sharing_consent and booking.destination_lat is not None and booking.destination_lon is not None and tracking_status(booking, latest)[0] == "LIVE":
        routed = road_estimate(latest.latitude, latest.longitude, booking.destination_lat, booking.destination_lon)
    if routed:
        remaining, eta = routed
    return {"remaining_estimated_km": round(remaining, 2), "eta_minutes": eta,
            "near_estimated_arrival": remaining <= 10 and (bool(routed) or (meter["observed_km"] > 0 and not meter["gps_gaps"])),
            "route_verified": bool(routed), "source": "configured_road_router" if routed else "gps_distance_estimate"}


def road_estimate(lat, lon, dest_lat, dest_lon):
    # Operator-owned routing service only; never send driver data to a public service by default.
    base = os.getenv("TRUCKLINK_PRIVATE_OSRM_URL", "").rstrip("/")
    if not base:
        return None
    from urllib.parse import urlsplit
    from http.client import HTTPConnection, HTTPSConnection, HTTPException as HTTPClientError
    connection = None
    try:
        endpoint = urlsplit(base)
        if endpoint.scheme not in {"http", "https"} or not endpoint.hostname or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment:
            return None
        factory = HTTPSConnection if endpoint.scheme == "https" else HTTPConnection
        connection = factory(endpoint.hostname, endpoint.port, timeout=3)
        connection.request("GET", f"{endpoint.path}/route/v1/driving/{lon},{lat};{dest_lon},{dest_lat}?overview=false&steps=false", headers={"Accept":"application/json"})
        response = connection.getresponse()
        if response.status != 200:
            return None
        data = json.loads(response.read(100000))
        route = data["routes"][0]
        distance, duration = float(route["distance"]), float(route["duration"])
        if not (0 <= distance <= 10000000 and 0 <= duration <= 2000000):
            return None
        return distance / 1000, round(duration / 60)
    except (OSError, ValueError, KeyError, IndexError, TypeError, HTTPClientError):
        return None
    finally:
        if connection is not None:
            connection.close()


class DemoServiceInput(BaseModel):
    kind: Literal["fastag", "insurance", "claim", "verification", "stops"]
    booking_id: int | None = None
    amount: float | None = Field(default=None, gt=0, le=100000000)
    coverage: Literal[50, 60] = 50
    note: str = Field(default="", max_length=2000)
    stops: list[str] = Field(default_factory=list, max_length=10)


@app.post("/api/demo/services", status_code=201)
def demo_service(payload: DemoServiceInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = None
    if payload.booking_id is not None:
        booking = get_booking(payload.booking_id, db)
        if not is_booking_participant(booking, user):
            raise HTTPException(status_code=404, detail="Booking not found")
    kind = payload.kind
    data = {"mode": "sandbox", "status": "recorded"}
    if kind in {"fastag", "verification"}:
        if user.role != "driver" or booking is not None:
            raise HTTPException(status_code=403, detail="Driver account service only")
        if kind == "fastag":
            if payload.amount is None or not 100 <= payload.amount <= 10000:
                raise HTTPException(status_code=422, detail="Demo recharge must be 100 to 10000 rupees")
            data["amount_rupees"] = payload.amount
        else:
            data["status"] = "demo_review_requested"
    else:
        if not booking or booking.customer_id != user.id:
            raise HTTPException(status_code=403, detail="Customer booking required")
        prior = list(db.scalars(select(DemoServiceRecord).where(DemoServiceRecord.booking_id == booking.id, DemoServiceRecord.user_id == user.id)))
        if kind == "insurance":
            if booking.status not in {"open", "accepted", "awaiting_loading"} or payload.amount is None or any(x.kind == kind for x in prior):
                raise HTTPException(status_code=409, detail="One demo coverage selection before loading; cargo value required")
            data.update(cargo_value_rupees=payload.amount, coverage_percent=payload.coverage, coverage_rupees=round(payload.amount * payload.coverage / 100, 2))
        elif kind == "claim":
            if booking.status not in {"delivered", "completed"} or not any(x.kind == "insurance" for x in prior) or not payload.note.strip():
                raise HTTPException(status_code=409, detail="Demo coverage, delivery and claim description required")
            data.update(status="demo_claim_submitted", note=payload.note)
        else:
            if booking.status != "open" or not payload.stops or any(not x.strip() or len(x) > 200 for x in payload.stops):
                raise HTTPException(status_code=422, detail="Provide up to ten intermediate stops before acceptance")
            data["stops"] = payload.stops
    row = DemoServiceRecord(user_id=user.id, booking_id=payload.booking_id, kind=kind, data=json.dumps(data))
    db.add(row)
    db.commit()
    return {"id": row.id, "kind": kind, **data}


@app.get("/api/demo/services")
def demo_services(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = list(db.scalars(select(DemoServiceRecord).where(DemoServiceRecord.user_id == user.id).order_by(DemoServiceRecord.id.desc()).limit(100)))
    if user.role == "driver":
        booking_ids = select(FreightRequest.id).where(FreightRequest.driver_id == user.id)
        rows += list(db.scalars(select(DemoServiceRecord).where(DemoServiceRecord.kind == "stops", DemoServiceRecord.booking_id.in_(booking_ids)).order_by(DemoServiceRecord.id.desc()).limit(100)))
    return [{"id": row.id, "booking_id": row.booking_id, "kind": row.kind, **json.loads(row.data)} for row in rows]


@app.get("/api/bookings/{booking_id}/receipt.pdf")
def trip_receipt(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status not in {"loading_verified", "in_transit", "delivered", "completed"}:
        raise HTTPException(status_code=409, detail="Verify loading first")
    return make_trip_pdf(booking)


def make_trip_pdf(booking):
    lines = ["TruckLink - internal demo trip record", "Not an official transport or tax document",
             f"Tracking: {booking.tracking_number}", f"Pickup: {booking.pickup}", f"Destination: {booking.destination}",
             f"Cargo: {booking.goods_type}", f"Weight: {booking.weight_kg} kg", f"Status: {booking.status}",
             f"Estimated fare: INR {booking.fare}", f"Started: {booking.started_at}", f"Completed: {booking.ended_at}"]
    def escape_pdf(value):
        return value.encode("ascii", "replace").decode().replace(chr(13), " ").replace(chr(10), " ").replace(chr(92), chr(92)*2).replace("(", chr(92)+"(").replace(")", chr(92)+")")
    stream = ("BT /F1 11 Tf 45 790 Td " + " ".join(f"({escape_pdf(line[:100])}) Tj 0 -22 Td" for line in lines) + " ET").encode()
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>", b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", f"<< /Length {len(stream)} >>".encode()+b"\nstream\n"+stream+b"\nendstream"]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode()+obj+b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(("xref\n0 6\n0000000000 65535 f \n"+"".join(f"{offset:010d} 00000 n \n" for offset in offsets[1:])+f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").encode())
    return Response(bytes(pdf), media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="trucklink-trip.pdf"'})


@app.get("/api/bookings/{booking_id}/driver-rating")
def driver_rating(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    ratings = list(db.scalars(select(TripFeedback.rating).join(FreightRequest, TripFeedback.booking_id == FreightRequest.id).where(FreightRequest.driver_id == booking.driver_id))) if booking.driver_id else []
    return {"count": len(ratings), "average": round(sum(ratings)/len(ratings), 2) if ratings else None}


def store_trip_pdf(booking, user, db, stage):
    filename = f"trucklink-{stage}-{booking.tracking_number}.pdf"
    if db.scalar(select(Document).where(Document.booking_id == booking.id, Document.filename == filename)):
        return
    content = make_trip_pdf(booking).body
    storage_name = f"{uuid.uuid4()}.pdf"
    db.add(Document(id=str(uuid.uuid4()), booking_id=booking.id, owner_id=user.id,
                    filename=filename, storage_name=storage_name, size_bytes=len(content), generated_content=content))


def payment_rows(booking, db):
    return list(db.scalars(select(Payment).where(Payment.booking_id == booking.id)))


def record_demo_payment(booking, db, kind, paise):
    if paise:
        try:
            with db.begin_nested():
                db.add(Payment(booking_id=booking.id, customer_id=booking.customer_id,
                               driver_id=booking.driver_id, amount=paise / 100, amount_paise=paise, kind=kind))
                db.flush()
        except IntegrityError:
            if not db.scalar(select(Payment).where(Payment.booking_id == booking.id, Payment.kind == kind)):
                raise


def demo_fare(booking, km):
    return staged_fare(booking.distance_km, km, RATE_PER_KM * VEHICLE_MULTIPLIERS[booking.vehicle_type], MINIMUM_FARE)


def apply_demo_advance(booking, db):
    auth = db.get(DemoAuthorization, booking.id)
    if auth and auth.enabled and not any(p.kind == "deposit" for p in payment_rows(booking, db)):
        record_demo_payment(booking, db, "deposit", demo_fare(booking, booking.distance_km)["advance_paise"])


def maybe_demo_prearrival(booking, user, db):
    auth = db.get(DemoAuthorization, booking.id)
    if not auth or not auth.enabled:
        return
    rows = payment_rows(booking, db)
    if any(p.kind == "prearrival" for p in rows):
        return
    meter = trip_meter(booking.id, user, db)
    if meter["gps_gaps"] or meter["observed_km"] <= 0 or booking.distance_km - meter["observed_km"] > 10:
        return
    paid = sum(payment_paise(p) for p in rows if p.kind != "payout")
    record_demo_payment(booking, db, "prearrival", max(0, demo_fare(booking, booking.distance_km)["estimate_paise"] - paid))


def finalize_demo_payment(booking, user, db):
    auth = db.get(DemoAuthorization, booking.id)
    if not auth or not auth.enabled or auth.final_paise is not None:
        return
    meter = trip_meter(booking.id, user, db)
    # No charge or payout on missing/uncertain distance. A demo review must reconcile it.
    if meter["gps_gaps"] or meter["observed_km"] <= 0:
        return
    points = list(db.scalars(select(Location).where(Location.booking_id == booking.id).order_by(Location.id)))
    if len(points) < 2 or not booking.started_at or not booking.ended_at or any(p.captured_at and abs((utc_datetime(p.recorded_at)-utc_datetime(p.captured_at)).total_seconds()) > 30 for p in points):
        return
    if (utc_datetime(points[0].recorded_at)-utc_datetime(booking.started_at)).total_seconds() > 30 or (utc_datetime(booking.ended_at)-utc_datetime(points[-1].recorded_at)).total_seconds() > 30:
        return
    # Coordinates provided at booking are an additional consistency check, not proof.
    if booking.pickup_lat is None or booking.destination_lat is None or booking.pickup_lon is None or booking.destination_lon is None:
        return
    if distance_metres(points[0].latitude, points[0].longitude, booking.pickup_lat, booking.pickup_lon) > 500:
        return
    if distance_metres(points[-1].latitude, points[-1].longitude, booking.destination_lat, booking.destination_lon) > 500:
        return
    if meter["observed_km"] < distance_metres(booking.pickup_lat, booking.pickup_lon, booking.destination_lat, booking.destination_lon) / 1000 * 0.9:
        return
    evidence = db.get(MileageEvidence, booking.id)
    if not evidence or not evidence.start_confirmed or not evidence.end_confirmed or evidence.start_km is None or evidence.end_km is None:
        return
    odometer_km = evidence.end_km - evidence.start_km
    if odometer_km <= 0 or abs(odometer_km-meter["observed_km"]) > max(2, odometer_km*0.05):
        return
    settle_demo_ledger(booking, db, demo_fare(booking, odometer_km)["final_paise"])


def settle_demo_ledger(booking, db, final):
    # Atomic claim prevents two concurrent finalizers from both writing payout rows.
    result = db.execute(update(DemoAuthorization).where(DemoAuthorization.booking_id == booking.id,
        DemoAuthorization.enabled == True, DemoAuthorization.final_paise.is_(None)).values(final_paise=final, payout_paise=final))
    if result.rowcount != 1:
        return False
    paid = sum(payment_paise(p) for p in payment_rows(booking, db) if p.kind != "payout")
    record_demo_payment(booking, db, "adjustment", final - paid)
    record_demo_payment(booking, db, "payout", final)
    return True


class AutoPayInput(BaseModel):
    enabled: bool


@app.post("/api/bookings/{booking_id}/demo-autopay")
def demo_autopay(booking_id: int, payload: AutoPayInput, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.customer_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    # Serialize consent changes with other writers of this booking.
    lock_booking(booking, db)
    if booking.status not in {"accepted", "awaiting_loading"}:
        raise HTTPException(status_code=409, detail="Set demo consent before starting")
    auth = db.get(DemoAuthorization, booking_id)
    if not auth:
        auth = DemoAuthorization(booking_id=booking_id)
        db.add(auth)
    auth.enabled = payload.enabled
    db.flush()
    if payload.enabled:
        apply_demo_advance(booking, db)
    db.commit()
    return {"enabled": auth.enabled, "mode": "sandbox_no_money"}


@app.get("/api/bookings/{booking_id}/demo-autopay")
def demo_autopay_status(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if not is_booking_participant(booking, user):
        raise HTTPException(status_code=404, detail="Booking not found")
    auth = db.get(DemoAuthorization, booking_id)
    return {"enabled": bool(auth and auth.enabled), "final_paise": auth.final_paise if auth else None,
            "payout_paise": auth.payout_paise if auth else None, "mode": "sandbox_no_money",
            "review_required": bool(auth and auth.enabled and booking.status == "completed" and auth.final_paise is None)}


class DemoLoginInput(BaseModel):
    identifier: str = Field(min_length=3, max_length=254)
    password: str | None = Field(default=None, min_length=1, max_length=128)


class DemoLoginVerify(BaseModel):
    challenge_id: str = Field(max_length=36)
    code: str = Field(pattern=r"^[0-9]{6}$")


def sandbox_login_enabled():
    if os.getenv("ENABLE_LOCAL_LOGIN_OTP", "false").lower() != "true":
        raise HTTPException(status_code=404, detail="Local demo OTP is disabled")


@app.post("/api/auth/demo-otp/request")
def request_demo_login(payload: DemoLoginInput, db: Session = Depends(get_db)):
    sandbox_login_enabled()
    identifier = payload.identifier.strip()
    users = list(db.scalars(select(User).where((User.email == identifier.lower()) | (User.phone == identifier)).limit(2)))
    if len(users) != 1 or (os.getenv("TRUCKLINK_ENV") == "staging" and not users[0].sandbox_identity) or not (users[0].sandbox_identity or (payload.password and verify_password(payload.password, users[0].password_hash))):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    user = users[0]
    for row in db.scalars(select(LoginChallenge).where(LoginChallenge.user_id == user.id, LoginChallenge.used == False)):
        row.used = True
    code = f"{secrets.randbelow(1000000):06d}"
    challenge = str(uuid.uuid4())
    digest = hmac.new(TOKEN_SECRET.encode(), f"{challenge}:{code}".encode(), hashlib.sha256).hexdigest()
    db.add(LoginChallenge(id=challenge, user_id=user.id, digest=digest, expires_at=datetime.now(timezone.utc)+timedelta(minutes=5)))
    db.commit()
    return {"challenge_id": challenge, "demo_code": code, "mode": "local_demo_no_sms_or_email"}


@app.post("/api/auth/demo-otp/verify")
def verify_demo_login(payload: DemoLoginVerify, db: Session = Depends(get_db)):
    sandbox_login_enabled()
    row = db.get(LoginChallenge, payload.challenge_id)
    if not row or row.used or row.attempts >= 5 or utc_datetime(row.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Invalid or expired challenge")
    row.attempts += 1
    digest = hmac.new(TOKEN_SECRET.encode(), f"{row.id}:{payload.code}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(row.digest, digest):
        db.commit()
        raise HTTPException(status_code=401, detail="Invalid code")
    claimed = db.execute(update(LoginChallenge).where(LoginChallenge.id == row.id, LoginChallenge.used == False).values(used=True))
    if claimed.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=401, detail="Invalid or expired challenge")
    db.commit()
    user = db.get(User, row.user_id)
    return {"token": create_token(user), "user": user_view(user)}


def require_admin(user: User = Depends(current_user)):
    allowed = {x.strip().lower() for x in os.getenv("TRUCKLINK_ADMIN_EMAILS", "").split(",") if x.strip()}
    # Never allow an unverified, self-registered email to become administrator.
    ids = {x.strip() for x in os.getenv("TRUCKLINK_ADMIN_USER_IDS", "").split(",") if x.strip()}
    if user.sandbox_identity or str(user.id) not in ids or user.email.lower() not in allowed:
        raise HTTPException(status_code=403, detail="Administrator access required")
    return user


class AdminDecision(BaseModel):
    status: Literal["approved", "rejected", "resolved"]
    note: str = Field(min_length=3, max_length=1000)


@app.get("/api/admin/review")
def admin_review(user: User = Depends(require_admin), db: Session = Depends(get_db)):
    pending_mileage = list(db.scalars(select(FreightRequest).join(DemoAuthorization, DemoAuthorization.booking_id == FreightRequest.id).where(FreightRequest.status == "completed", DemoAuthorization.enabled == True, DemoAuthorization.final_paise.is_(None)).limit(100)))
    return {"mileage": [{"id": b.id, "tracking_number": b.tracking_number, "estimated_km": b.distance_km, "odometer": mileage_view(db.get(MileageEvidence,b.id))} for b in pending_mileage], "disputes": [{"id": d.id, "booking_id": d.booking_id, "reason": d.reason, "status": d.status} for d in db.scalars(select(TripDispute).order_by(TripDispute.id.desc()).limit(100))],
            "services": [{"id": d.id, "kind": d.kind, "user_id": d.user_id, **json.loads(d.data)} for d in db.scalars(select(DemoServiceRecord).where(DemoServiceRecord.kind.in_(["claim","verification"])).order_by(DemoServiceRecord.id.desc()).limit(100))]}


@app.patch("/api/admin/review/{kind}/{record_id}")
def admin_decision(kind: Literal["dispute", "service"], record_id: int, payload: AdminDecision, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    if kind == "dispute":
        row = db.get(TripDispute, record_id)
        if not row or payload.status != "resolved" or row.status != "open":
            raise HTTPException(status_code=409, detail="Open dispute required")
        row.status = "resolved"
        db.add(DemoServiceRecord(user_id=row.reporter_id, booking_id=row.booking_id, kind="dispute_resolution", data=json.dumps({"status":"resolved","note":payload.note,"admin_id":user.id})))
    else:
        row = db.get(DemoServiceRecord, record_id)
        if not row or row.kind not in {"claim","verification"} or payload.status not in {"approved","rejected"}:
            raise HTTPException(status_code=409, detail="Pending demo claim or verification required")
        data = json.loads(row.data)
        if data["status"] not in {"demo_review_requested","demo_claim_submitted"}:
            raise HTTPException(status_code=409, detail="Already reviewed")
        data.update(status="demo_"+payload.status, review_note=payload.note, reviewer_id=user.id)
        row.data = json.dumps(data)
    db.commit()
    return {"status":payload.status,"mode":"sandbox"}


class MileageReview(BaseModel):
    reviewed_km: float = Field(gt=0, le=10000)
    note: str = Field(min_length=10, max_length=1000)


@app.post("/api/admin/mileage/{booking_id}")
def review_demo_mileage(booking_id: int, payload: MileageReview, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    lock_booking(booking, db)
    if booking.status != "completed":
        raise HTTPException(status_code=409, detail="Completed trip required")
    if not settle_demo_ledger(booking, db, demo_fare(booking, payload.reviewed_km)["final_paise"]):
        raise HTTPException(status_code=409, detail="No pending automatic sandbox settlement")
    db.add(DemoServiceRecord(user_id=booking.customer_id, booking_id=booking.id, kind="mileage_review",
        data=json.dumps({"status":"demo_reviewed","reviewed_km":payload.reviewed_km,"note":payload.note,"admin_id":user.id})))
    db.commit()
    return {"status":"demo_settled","mode":"sandbox_no_money"}




class SandboxAccountInput(BaseModel):
    role: Literal["customer", "driver"]


@app.post("/api/auth/demo-account", status_code=201)
def create_sandbox_account(payload: SandboxAccountInput, db: Session = Depends(get_db)):
    sandbox_login_enabled()
    # Synthetic identities are never attached to an existing account or real contact.
    suffix = secrets.token_hex(8)
    phone = "demo-" + suffix[:12]
    user = User(name="Demo " + payload.role, email=f"{suffix}@trucklink.invalid",
                phone=phone, role=payload.role, password_hash=hash_password(secrets.token_urlsafe(32)), sandbox_identity=True)
    db.add(user)
    db.flush()
    if payload.role == "driver":
        db.add(Truck(driver_id=user.id, vehicle_type="truck", registration="DEMO", capacity_kg=5000))
    db.commit()
    return {"email": user.email, "phone": user.phone, "mode": "synthetic_demo_identity"}


@app.get("/api/auth/demo-config")
def demo_config():
    return {"enabled": os.getenv("ENABLE_LOCAL_LOGIN_OTP", "false").lower() == "true", "staging": os.getenv("TRUCKLINK_ENV") == "staging"}


@app.middleware("http")
async def secure_response(request, call_next):
    path = request.url.path
    if request.method == "POST" and (path.startswith("/api/auth/") or path.endswith("/otp") or path.endswith("/verify-otp")):
        # Shared database-backed fixed window, consistent across app workers.
        ip = request.client.host if request.client else "unknown"
        if not await run_in_threadpool(allow_auth_attempt, ip):
            return Response('{"detail":"Too many requests; try again later"}', status_code=429, media_type="application/json", headers={"Cache-Control":"no-store"})
    response = await call_next(request)
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=()"
    if os.getenv("TRUCKLINK_ENV") in {"staging","production"}:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    return response


def ensure_market_boundary(booking, user, db):
    owner = db.get(User, booking.customer_id)
    if owner is None or owner.sandbox_identity != user.sandbox_identity:
        raise HTTPException(status_code=404, detail="Booking not found")


def allow_auth_attempt(ip):
    bucket = int(time.time()) // 60
    key = hashlib.sha256(ip.encode()).hexdigest()
    limit = 120 if os.getenv("TRUCKLINK_ENV") not in {"staging","production"} else 60
    with SessionLocal() as db:
        # Both supported dialects implement atomic UPSERT; no process-local counters.
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert
        from sqlalchemy.dialects.postgresql import insert as pg_insert
        insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
        stmt = insert(AuthWindow).values(key=key,bucket=bucket,count=1)
        stmt = stmt.on_conflict_do_update(index_elements=["key","bucket"],set_={"count":AuthWindow.count+1},where=AuthWindow.count < limit)
        accepted = db.execute(stmt.returning(AuthWindow.count)).scalar_one_or_none()
        if secrets.randbelow(100) == 0:
            db.execute(delete(AuthWindow).where(AuthWindow.bucket < bucket-5))
        db.commit()
        return accepted is not None


def lock_booking(booking, db):
    # A no-op UPDATE takes the booking writer lock on PostgreSQL and SQLite.
    # All payment stages and OTP transitions use the same booking lock order.
    db.execute(update(FreightRequest).where(FreightRequest.id == booking.id).values(status=FreightRequest.status))
    db.refresh(booking)


class OdometerInput(BaseModel):
    stage: Literal["start", "end"]
    reading_km: float = Field(ge=0, le=10000000, allow_inf_nan=False)


class OdometerConfirm(BaseModel):
    stage: Literal["start", "end"]


def mileage_view(row):
    if not row:
        return {"start_km":None,"end_km":None,"start_confirmed":False,"end_confirmed":False,"distance_km":None,"source":"participant_attested"}
    return {"start_km":row.start_km,"end_km":row.end_km,"start_confirmed":row.start_confirmed,"end_confirmed":row.end_confirmed,
            "distance_km":round(row.end_km-row.start_km,3) if row.start_km is not None and row.end_km is not None else None,
            "source":"participant_attested"}


@app.get("/api/bookings/{booking_id}/odometer")
def get_odometer(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id,db)
    if not is_booking_participant(booking,user):
        raise HTTPException(status_code=404,detail="Booking not found")
    return mileage_view(db.get(MileageEvidence,booking.id))


@app.post("/api/bookings/{booking_id}/odometer")
def record_odometer(booking_id: int, payload: OdometerInput, user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    booking=get_booking(booking_id,db)
    if booking.driver_id != user.id:
        raise HTTPException(status_code=404,detail="Booking not found")
    lock_booking(booking,db)
    if booking.status not in ({"accepted","awaiting_loading"} if payload.stage=="start" else {"in_transit","delivered"}):
        raise HTTPException(status_code=409,detail="Odometer reading unavailable at this trip stage")
    row=db.get(MileageEvidence,booking.id)
    if not row:
        row=MileageEvidence(booking_id=booking.id)
        db.add(row)
    if payload.stage=="start":
        if row.start_confirmed:
            raise HTTPException(status_code=409,detail="Confirmed reading cannot be changed")
        row.start_km=payload.reading_km
    else:
        if not row.start_confirmed or row.start_km is None or not row.start_km < payload.reading_km <= row.start_km+10000 or row.end_confirmed:
            raise HTTPException(status_code=409,detail="Confirmed start and increasing unconfirmed end reading required")
        row.end_km=payload.reading_km
    db.commit()
    return mileage_view(row)


@app.post("/api/bookings/{booking_id}/odometer/confirm")
def confirm_odometer(booking_id: int, payload: OdometerConfirm, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    booking=get_booking(booking_id,db)
    if booking.customer_id != user.id:
        raise HTTPException(status_code=404,detail="Booking not found")
    lock_booking(booking,db)
    row=db.get(MileageEvidence,booking.id)
    if not row or booking.status not in ({"accepted","awaiting_loading"} if payload.stage=="start" else {"in_transit","delivered"}):
        raise HTTPException(status_code=409,detail="No reading to confirm at this trip stage")
    if payload.stage=="start" and row.start_km is not None:
        row.start_confirmed=True
    elif payload.stage=="end" and row.end_km is not None:
        row.end_confirmed=True
    else:
        raise HTTPException(status_code=409,detail="Driver must submit reading first")
    db.commit()
    return mileage_view(row)


def rupees_to_paise(value):
    return int((Decimal(str(value))*100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def payment_paise(payment):
    return payment.amount_paise if payment.amount_paise is not None else rupees_to_paise(payment.amount)


@app.post("/api/auth/logout")
def revoke_session(user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.execute(update(User).where(User.id == user.id).values(auth_version=User.auth_version+1))
    db.commit()
    return {"status":"signed_out_all_sessions"}


# Same-origin deployment serves the built UI without a second service.
if os.getenv("TRUCKLINK_SERVE_UI") == "true":
    from fastapi.staticfiles import StaticFiles
    ui_dir = Path(os.getenv("TRUCKLINK_UI_DIR", "/app/frontend/dist"))
    app.mount("/", StaticFiles(directory=ui_dir, html=True), name="frontend")
