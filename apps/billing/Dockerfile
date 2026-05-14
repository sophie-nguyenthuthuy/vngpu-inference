# syntax=docker/dockerfile:1.7
ARG PYTHON_VERSION=3.11
FROM python:${PYTHON_VERSION}-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN useradd --create-home --uid 10001 billing
WORKDIR /app

COPY pyproject.toml ./
RUN pip install --no-cache-dir -e .

COPY vngpu_billing vngpu_billing
USER billing
EXPOSE 8090
ENTRYPOINT ["python", "-m", "vngpu_billing.main"]
