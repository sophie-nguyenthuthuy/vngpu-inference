from __future__ import annotations

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="BILLING_", env_file=None)

    port: int = Field(8090)
    database_url: str = Field(..., alias="DATABASE_URL")
    kafka_brokers: str = Field(..., alias="KAFKA_BROKERS")
    kafka_usage_topic: str = Field("vngpu.usage.v1", alias="KAFKA_USAGE_TOPIC")
    kafka_group_id: str = Field("vngpu-billing-aggregator")

    vnd_usd_rate: int = Field(24_500, alias="BILLING_VND_USD_RATE")
    vat_rate: float = Field(0.10, alias="BILLING_VAT_RATE")
    invoice_prefix: str = Field("VNGPU", alias="BILLING_INVOICE_PREFIX")

    # Optional payment integrations
    stripe_secret: str = Field("", alias="BILLING_STRIPE_SECRET")
    vnpay_tmn_code: str = Field("", alias="BILLING_VNPAY_TMN_CODE")
    vnpay_hash_secret: str = Field("", alias="BILLING_VNPAY_HASH_SECRET")


def load() -> Settings:
    return Settings()  # type: ignore[call-arg]
