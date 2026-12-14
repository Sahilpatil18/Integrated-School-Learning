"""Database engine, sessions and the dialect-specific safety nets
(append-only triggers, PostgreSQL row-level security)."""
from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

from . import config


class Base(DeclarativeBase):
    pass


# Tables that must never be updated or deleted (build guide P2).
APPEND_ONLY_TABLES = ("observation", "consent", "family_share", "audit_log",
                      "next_step", "next_step_learner", "next_step_event")
# Of those, the ones a family can have erased. Deletion is refused unless an
# erasure for that learner is running in the same transaction (rights.py).
ERASABLE_TABLES = ("observation", "family_share", "next_step_learner")
# Tables isolated per tenant by PostgreSQL RLS (build guide §5, P4).
TENANT_TABLES = (
    "school", "app_user", "class_section", "learner", "enrolment",
    "observation", "consent", "consent_notice", "family_share", "audit_log",
    "data_request", "erasure", "next_step", "next_step_learner", "next_step_event",
)


class Database:
    def __init__(self) -> None:
        self.engine: Engine | None = None
        self.SessionLocal: sessionmaker[Session] | None = None

    def configure(self, url: str) -> None:
        kwargs: dict = {"future": True}
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
            if url in ("sqlite://", "sqlite:///:memory:"):
                kwargs["poolclass"] = StaticPool
        engine = create_engine(url, **kwargs)
        if url.startswith("sqlite"):
            @event.listens_for(engine, "connect")
            def _sqlite_pragmas(dbapi_conn, _record):  # pragma: no cover - trivial
                cur = dbapi_conn.cursor()
                cur.execute("PRAGMA foreign_keys=ON")
                cur.close()
        self.engine = engine
        self.SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)

    @property
    def is_postgres(self) -> bool:
        assert self.engine is not None
        return self.engine.dialect.name == "postgresql"

    def init_schema(self) -> None:
        """Create tables, then install the guards that application code cannot bypass."""
        from . import models  # noqa: F401  (register mappers)

        assert self.engine is not None
        Base.metadata.create_all(self.engine)
        with self.engine.begin() as conn:
            if self.is_postgres:
                _install_postgres_guards(conn)
            else:
                _install_sqlite_guards(conn)
            models.ensure_seq_counter(conn)

    @contextmanager
    def session(self, tenant_id: str | None = None) -> Iterator[Session]:
        assert self.SessionLocal is not None
        s = self.SessionLocal()
        try:
            if tenant_id and self.is_postgres:
                # Transaction-local: RLS policies read this setting.
                s.execute(text("SELECT set_config('app.tenant_id', :t, true)"), {"t": tenant_id})
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()


def _install_sqlite_guards(conn) -> None:
    for table in APPEND_ONLY_TABLES:
        for op in ("UPDATE", "DELETE"):
            conn.execute(text(f"DROP TRIGGER IF EXISTS {table}_no_{op.lower()}"))
            unless = ""
            if op == "DELETE" and table in ERASABLE_TABLES:
                unless = (" WHEN NOT EXISTS (SELECT 1 FROM erasure"
                          " WHERE erasure.learner_id = OLD.learner_id AND erasure.state = 'running')")
            conn.execute(text(
                f"CREATE TRIGGER {table}_no_{op.lower()} "
                f"BEFORE {op} ON {table}{unless} "
                f"BEGIN SELECT RAISE(ABORT, 'append-only table: {table}'); END;"
            ))


def _install_postgres_guards(conn) -> None:
    conn.execute(text(
        """
        CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'append-only table: %', TG_TABLE_NAME;
        END; $$ LANGUAGE plpgsql;
        """
    ))
    conn.execute(text(
        """
        CREATE OR REPLACE FUNCTION reject_mutation_unless_erasing() RETURNS trigger AS $$
        BEGIN
          IF TG_OP = 'DELETE' AND EXISTS (
               SELECT 1 FROM erasure WHERE erasure.learner_id = OLD.learner_id AND erasure.state = 'running') THEN
            RETURN OLD;
          END IF;
          RAISE EXCEPTION 'append-only table: %', TG_TABLE_NAME;
        END; $$ LANGUAGE plpgsql;
        """
    ))
    for table in APPEND_ONLY_TABLES:
        fn = "reject_mutation_unless_erasing" if table in ERASABLE_TABLES else "reject_mutation"
        conn.execute(text(f"DROP TRIGGER IF EXISTS {table}_append_only ON {table}"))
        conn.execute(text(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION {fn}()"
        ))
    for table in TENANT_TABLES:
        conn.execute(text(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"))
        # FORCE so the policy applies even to the table owner the app connects as.
        conn.execute(text(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY"))
        conn.execute(text(f"DROP POLICY IF EXISTS {table}_tenant ON {table}"))
        # Requests set app.tenant_id; maintenance jobs (seed, migrations) leave it
        # empty and are allowed through. The API never opens a session without it.
        conn.execute(text(
            f"CREATE POLICY {table}_tenant ON {table} USING ("
            f" coalesce(current_setting('app.tenant_id', true), '') = ''"
            f" OR tenant_id::text = current_setting('app.tenant_id', true))"
        ))


database = Database()
