"""Future AGI tracing & eval hooks for The Suspects.

Defaults to a clean no-op when FI_API_KEY / FI_SECRET_KEY are unset so the app
runs with zero friction locally and plugs into Future AGI tracing + evals-start
in minutes once keys are present in the environment.
"""

from __future__ import annotations

import os
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Iterator


@dataclass
class SpanRecord:
    name: str
    attributes: dict[str, Any] = field(default_factory=dict)
    started_at: float = field(default_factory=time.time)
    ended_at: float | None = None
    error: str | None = None


class TracingManager:
    """Thin Future AGI tracer wrapper with safe no-op fallback."""

    def __init__(self) -> None:
        self.api_key = os.environ.get("FI_API_KEY", "").strip()
        self.secret_key = os.environ.get("FI_SECRET_KEY", "").strip()
        self.project_name = os.environ.get("FI_PROJECT_NAME", "the-suspects").strip()
        self.enabled = bool(self.api_key and self.secret_key)
        self._tracer: Any = None
        self._provider: Any = None
        if self.enabled:
            self._init_future_agi()

    def _init_future_agi(self) -> None:
        """Initialize Future AGI OTel tracer if fi-instrumentation is installed."""
        try:
            from fi_instrumentation import register  # type: ignore
            from opentelemetry import trace  # type: ignore

            # fi-instrumentation-otel 1.5.x reads FI_API_KEY / FI_SECRET_KEY from
            # the environment and does not accept them as register() kwargs.
            # It also leaves the global provider unset by default, so take the
            # tracer from the provider register() returns.
            provider = register(project_name=self.project_name)
            self._provider = provider
            self._tracer = provider.get_tracer("the-suspects")
        except Exception:
            # Keep server healthy even if optional SDK isn't installed yet.
            self._tracer = None

    @contextmanager
    def span(self, name: str, attributes: dict[str, Any] | None = None) -> Iterator[SpanRecord]:
        rec = SpanRecord(name=name, attributes=dict(attributes or {}))
        if self._tracer is not None:
            with self._tracer.start_as_current_span(name) as otel_span:
                for k, v in rec.attributes.items():
                    otel_span.set_attribute(k, _safe_attr(v))
                try:
                    yield rec
                except Exception as exc:
                    rec.error = str(exc)
                    otel_span.record_exception(exc)
                    raise
                finally:
                    rec.ended_at = time.time()
                    for k, v in rec.attributes.items():
                        otel_span.set_attribute(k, _safe_attr(v))
            return

        try:
            yield rec
        except Exception as exc:
            rec.error = str(exc)
            raise
        finally:
            rec.ended_at = time.time()

    def record_eval_signal(self, event_name: str, payload: dict[str, Any]) -> None:
        """Hook for evals-start online/offline evaluators (grounding, leak check, warrant)."""
        if self._tracer is None:
            return
        with self.span(f"eval.{event_name}", payload):
            pass


def _safe_attr(val: Any) -> str | int | float | bool:
    if isinstance(val, (str, int, float, bool)):
        return val
    return str(val)


tracer = TracingManager()
