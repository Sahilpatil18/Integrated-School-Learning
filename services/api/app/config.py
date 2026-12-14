"""Runtime configuration. Everything comes from environment variables so the
same build runs locally (SQLite), in CI and against PostgreSQL."""
import os

# Default: a local SQLite file, synthetic data only (build guide §6.1).
# Production / pilot: postgresql+psycopg://user:pass@host/db
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./dev.db")

# "dev" = bearer tokens from the seeded user table. Stand-in for a real OIDC
# provider (build guide §5.1: buy/adopt identity, do not roll your own).
AUTH_MODE = os.getenv("AUTH_MODE", "dev")

SYNC_PULL_DEFAULT_LIMIT = 500
SYNC_PULL_MAX_LIMIT = 1000
SYNC_PUSH_MAX_ITEMS = 500

# Purpose codes (build guide §8, §9). Every request must declare one.
PURPOSES = {
    "classroom_instruction",
    "family_communication",
    "school_planning",
    "school_administration",   # consent capture, roster import, audit review
    "district_planning",
    "data_rights",             # a family's request to see or erase their child's data
}

# Which purposes each role may act under.
ROLE_PURPOSES = {
    "teacher": {"classroom_instruction", "family_communication", "school_administration"},
    "head_teacher": {"school_planning", "classroom_instruction", "school_administration", "data_rights"},
    "district_officer": {"district_planning"},
}

# Consent purposes a family can grant (build guide §9.3). Separable, so
# withdrawing one never withdraws the others. model_improvement is OFF unless
# separately granted, and nothing in this codebase exports data for it.
CONSENT_PURPOSES = ("instruction", "family_communication", "aggregate_planning", "model_improvement")
# Which consent a processing purpose depends on.
CONSENT_FOR_PURPOSE = {
    "classroom_instruction": "instruction",
    "family_communication": "family_communication",
    "school_planning": "aggregate_planning",
    "district_planning": "aggregate_planning",
}
RELATIONSHIPS = ("mother", "father", "guardian", "grandparent", "other")

CURRENT_ACADEMIC_YEAR = os.getenv("ACADEMIC_YEAR", "2026-27")
ROSTER_IMPORT_MAX_ROWS = 2000

# Target for answering a family's data request (days). A working default to be
# confirmed against the applicable rules (e.g. India's DPDP Rules) before a pilot.
DATA_REQUEST_DUE_DAYS = int(os.getenv("DATA_REQUEST_DUE_DAYS", "30"))

# District views never show a learner-derived count smaller than this.
SMALL_CELL = 5

# Developmental domains observed alongside learning (project plan §1.3).
DOMAINS = {"learning", "language", "social_emotional", "physical", "participation"}
