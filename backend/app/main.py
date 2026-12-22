from .trip_math import distance_metres, staged_fare
import base64
import hashlib
import hmac
import json
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, create_engine, inspect, select, text, update
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker


DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./trucklink.db")
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)
if DATABASE_URL.startswith("sqlite"):
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
else:
    engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
TOKEN_SECRET = os.getenv("JWT_SECRET", "local-development-secret-change-me")
DEMO_OTP = os.getenv("DEMO_OTP", "true").lower() == "true"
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
    goods_type: Mapped[str] = mapped_column(String(100))
    weight_kg: Mapped[float] = mapped_column(Float)
    description: Mapped[str] = mapped_column(Text, default="")
    distance_km: Mapped[float] = mapped_column(Float)
    fare: Mapped[float] = mapped_column(Float)
    vehicle_type: Mapped[str] = mapped_column(String(20), default="truck")
    status: Mapped[str] = mapped_column(String(24), default="open", index=True)
    otp_hash: Mapped[str | None] = mapped_column(String(128), nullable=True)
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
    amount: Mapped[float] = mapped_column(Float)
    kind: Mapped[str] = mapped_column(String(24))
    status: Mapped[str] = mapped_column(String(20), default="simulated")
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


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
    recorded_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))


class Document(Base):
    __tablename__ = "documents"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("freight_requests.id"), index=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    filename: Mapped[str] = mapped_column(String(255))
    storage_name: Mapped[str] = mapped_column(String(100), unique=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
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


def migrate_database(database_engine=engine):
    Base.metadata.create_all(database_engine)
    column_additions = {
        "freight_requests": {
            "tracking_number": "VARCHAR(24)",
            "started_at": "TIMESTAMP",
            "ended_at": "TIMESTAMP",
            "location_sharing_consent": "BOOLEAN NOT NULL DEFAULT FALSE",
        },
        "locations": {
            "accuracy": "FLOAT",
            "speed": "FLOAT",
            "heading": "FLOAT",
        },
    }
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        for table_name, columns in column_additions.items():
            existing = {column["name"] for column in inspector.get_columns(table_name)}
            for name, definition in columns.items():
                if name not in existing:
                    connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {name} {definition}"))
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
    payload = b64(json.dumps({"sub": str(user.id), "role": user.role, "exp": int((now + timedelta(hours=12)).timestamp())}).encode())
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
        if not user:
            raise ValueError("Unknown user")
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


class LocationConsentInput(BaseModel):
    consent: bool


def user_view(user: User) -> dict:
    return {"id": user.id, "name": user.name, "email": user.email, "phone": user.phone, "role": user.role}


def booking_view(booking: FreightRequest, db: Session) -> dict:
    driver = db.get(User, booking.driver_id) if booking.driver_id else None
    payment_rows = list(db.scalars(select(Payment).where(Payment.booking_id == booking.id)))
    paid = sum(payment.amount for payment in payment_rows if payment.kind != "settlement")
    return {
        "id": booking.id,
        "customer_id": booking.customer_id,
        "driver_id": booking.driver_id,
        "driver_name": driver.name if driver else None,
        "started_at": utc_datetime(booking.started_at).isoformat() if booking.started_at else None,
        "ended_at": utc_datetime(booking.ended_at).isoformat() if booking.ended_at else None,
        "pickup": booking.pickup,
        "destination": booking.destination,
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
        "balance": max(booking.fare - paid, 0),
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
    recorded = location.recorded_at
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
def health():
    return {"status": "ok"}


@app.post("/api/auth/register", status_code=201)
def register(payload: RegisterInput, db: Session = Depends(get_db)):
    email = payload.email.lower()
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
    if not user or not verify_password(payload.password, user.password_hash):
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
    user.phone = payload.phone.strip()
    db.commit()
    db.refresh(user)
    return user_view(user)


@app.post("/api/bookings", status_code=201)
def create_booking(payload: BookingInput, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    fare = max(MINIMUM_FARE, round(payload.distance_km * RATE_PER_KM * VEHICLE_MULTIPLIERS[payload.vehicle_type]))
    booking = FreightRequest(
        customer_id=user.id,
        pickup=payload.pickup.strip(),
        destination=payload.destination.strip(),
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
    query = select(FreightRequest)
    if user.role == "customer":
        query = query.where(FreightRequest.customer_id == user.id)
    else:
        query = query.where((FreightRequest.status == "open") | (FreightRequest.driver_id == user.id))
    return [booking_view(row, db) for row in db.scalars(query.order_by(FreightRequest.created_at.desc()))]


@app.get("/api/bookings/{booking_id}")
def booking_detail(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    can_view_booking(booking, user)
    result = booking_view(booking, db)
    result["payments"] = [
        {"amount": item.amount, "kind": item.kind, "status": item.status, "created_at": item.created_at.isoformat()}
        for item in db.scalars(select(Payment).where(Payment.booking_id == booking.id).order_by(Payment.created_at))
    ]
    return result


@app.post("/api/bookings/{booking_id}/accept")
def accept_booking(booking_id: int, user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    job = get_booking(booking_id, db)
    truck = db.scalar(select(Truck).where(Truck.driver_id == user.id))
    if not truck or truck.capacity_kg < job.weight_kg:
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
    valid_status = booking.status in ({"accepted", "awaiting_loading"} if payload.kind == "start" else {"in_transit", "delivered"})
    if not valid_status:
        raise HTTPException(status_code=409, detail="This trip is not ready for verification")
    code = f"{secrets.randbelow(1_000_000):06d}"
    booking.otp_hash = hmac.new(TOKEN_SECRET.encode(), f"{booking.id}:{payload.kind}:{code}".encode(), hashlib.sha256).hexdigest()
    booking.otp_kind = payload.kind
    booking.otp_expires_at = datetime.now(timezone.utc) + timedelta(minutes=OTP_TTL_MINUTES)
    if payload.kind == "start":
        booking.status = "awaiting_loading"
    else:
        booking.status = "delivered"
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
    expected_status = "awaiting_loading" if payload.kind == "start" else "delivered"
    if booking.status != expected_status or booking.otp_kind != payload.kind or not booking.otp_hash or not booking.otp_expires_at:
        raise HTTPException(status_code=409, detail="No active verification code for this trip")
    expires = booking.otp_expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Verification code expired. Ask the customer for a new one.")
    if not hmac.compare_digest(booking.otp_hash, hmac.new(TOKEN_SECRET.encode(), f"{booking.id}:{payload.kind}:{payload.code}".encode(), hashlib.sha256).hexdigest()):
        raise HTTPException(status_code=400, detail="Verification code is incorrect")
    booking.otp_hash = None
    booking.otp_kind = None
    booking.otp_expires_at = None
    booking.status = "loading_verified" if payload.kind == "start" else "completed"
    if payload.kind == "start":
        booking.status = "in_transit"
        booking.started_at = datetime.now(timezone.utc)
    if payload.kind == "delivery":
        booking.driver_id = user.id
        booking.ended_at = datetime.now(timezone.utc)
        booking.location_sharing_consent = False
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
def simulate_payment(booking_id: int, kind: Literal["deposit", "settlement"], user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.customer_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    rows = list(db.scalars(select(Payment).where(Payment.booking_id == booking.id)))
    if kind == "deposit":
        if booking.status not in {"accepted", "awaiting_loading", "loading_verified", "in_transit", "delivered"}:
            raise HTTPException(status_code=409, detail="A deposit is available after a driver accepts")
        if any(row.kind == "deposit" for row in rows):
            raise HTTPException(status_code=409, detail="Deposit has already been recorded")
        amount = round(booking.fare * 0.2, 2)
    else:
        if booking.status != "completed":
            raise HTTPException(status_code=409, detail="Settlement is available after delivery verification")
        if any(row.kind == "settlement" for row in rows):
            raise HTTPException(status_code=409, detail="Settlement has already been recorded")
        amount = round(max(booking.fare - sum(row.amount for row in rows), 0), 2)
    if amount <= 0:
        raise HTTPException(status_code=409, detail="No balance remains")
    payment = Payment(booking_id=booking.id, customer_id=user.id, driver_id=booking.driver_id, amount=amount, kind=kind)
    db.add(payment)
    db.commit()
    return {"amount": amount, "kind": kind, "status": "simulated", "message": "Demo payment recorded; no money was transferred"}


@app.post("/api/bookings/{booking_id}/location")
def add_location(booking_id: int, payload: LocationInput, user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    if booking.driver_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status != "in_transit" or not booking.location_sharing_consent:
        raise HTTPException(status_code=409, detail="Location sharing is only available during your active trip")
    location = Location(
        booking_id=booking.id,
        driver_id=user.id,
        latitude=payload.latitude,
        longitude=payload.longitude,
        accuracy=payload.accuracy,
        speed=payload.speed,
        heading=payload.heading,
        recorded_at=datetime.now(timezone.utc),
    )
    db.add(location)
    db.commit()
    now = datetime.now(timezone.utc)
    status, age = tracking_status(booking, location, now)
    return {
        "id": location.id,
        "recorded_at": utc_datetime(location.recorded_at).isoformat(),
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
                "recorded_at": utc_datetime(row.recorded_at).isoformat(),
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
    if user.role == "driver" and booking.driver_id != user.id:
        raise HTTPException(status_code=404, detail="Booking not found")
    if not file.filename or not file.filename.lower().endswith(".pdf") or file.content_type not in {"application/pdf", "application/octet-stream"}:
        raise HTTPException(status_code=415, detail="Upload a PDF document")
    content = await file.read(MAX_DOCUMENT_BYTES + 1)
    if len(content) > MAX_DOCUMENT_BYTES:
        raise HTTPException(status_code=413, detail="PDF must be 10 MB or smaller")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=415, detail="The uploaded file is not a valid PDF")
    storage_name = f"{uuid.uuid4()}.pdf"
    DOCUMENT_DIR.mkdir(parents=True, exist_ok=True)
    (DOCUMENT_DIR / storage_name).write_bytes(content)
    document = Document(
        id=str(uuid.uuid4()),
        booking_id=booking.id,
        owner_id=user.id,
        filename=Path(file.filename).name[:255],
        storage_name=storage_name,
        size_bytes=len(content),
    )
    db.add(document)
    db.commit()
    return {"id": document.id, "filename": document.filename, "size_bytes": document.size_bytes}


@app.get("/api/bookings/{booking_id}/documents")
def list_documents(booking_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    booking = get_booking(booking_id, db)
    can_view_booking(booking, user)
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
    can_view_booking(booking, user)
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
        if point.accuracy is None or point.accuracy > 50:
            gaps += 1
            previous = None
            continue
        if previous is not None:
            seconds = (utc_datetime(point.recorded_at) - utc_datetime(previous.recorded_at)).total_seconds()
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
    return {"completed_trips": len(trips), "estimated_gross_rupees": round(sum(t.fare for t in trips), 2), "verified_payout_rupees": 0, "mode": "demo_estimates_only"}


@app.get("/api/driver/matching")
def matching_loads(user: User = Depends(require_role("driver")), db: Session = Depends(get_db)):
    truck = db.scalar(select(Truck).where(Truck.driver_id == user.id))
    if not truck:
        return []
    last = db.scalar(select(FreightRequest).where(FreightRequest.driver_id == user.id, FreightRequest.status == "completed").order_by(FreightRequest.id.desc()).limit(1))
    jobs = list(db.scalars(select(FreightRequest).where(FreightRequest.status == "open", FreightRequest.weight_kg <= truck.capacity_kg, FreightRequest.vehicle_type == truck.vehicle_type)))
    return sorted([{**booking_view(job, db), "return_load_candidate": bool(last and job.pickup.strip().casefold() == last.destination.strip().casefold())} for job in jobs], key=lambda job: not job["return_load_candidate"])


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
    return {"remaining_estimated_km": round(remaining, 2), "eta_minutes": eta,
            "near_estimated_arrival": remaining <= 10 and not meter["gps_gaps"],
            "route_verified": False}
