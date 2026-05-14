"""Worker configuration. Strict env parsing; fail loud on misconfig."""
from __future__ import annotations

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WORKER_", env_file=None)

    id: str = Field(..., description="Stable identifier for this worker.")
    region: str = Field(..., description="Region this worker lives in.")
    gateway_register_url: str = Field(..., alias="WORKER_GATEWAY_REGISTER_URL")
    gateway_token: str = Field(..., alias="WORKER_GATEWAY_TOKEN")
    model: str = Field("stub", description="Model id to serve.")
    port: int = Field(9000)

    # vLLM-only
    gpu_memory_utilization: float = Field(0.90, ge=0.1, le=0.99)
    max_batch: int = Field(32, ge=1, le=512)
    max_concurrency: int = Field(64, ge=1, le=1024)
    tensor_parallel_size: int = Field(1, ge=1, le=8)

    @field_validator("region")
    @classmethod
    def _region(cls, v: str) -> str:
        if v not in {"hn-vnpt", "hcm-viettel"}:
            raise ValueError(f"unknown region: {v}")
        return v

    @property
    def gpu_kind(self) -> str:
        if self.model == "stub":
            return "cpu-stub"
        # In production the worker reads this from nvidia-smi at startup; the
        # env override exists for testing. For now we just guess.
        return "h100"

    @property
    def public_address(self) -> str:
        # Inside the cluster, this is the service DNS. Override via env in
        # multi-NIC IDC deployments.
        return f"http://{self.id}:{self.port}"


def load() -> Settings:
    return Settings()  # type: ignore[call-arg]
