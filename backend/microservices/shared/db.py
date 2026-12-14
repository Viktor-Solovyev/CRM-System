from pathlib import Path
from typing import TYPE_CHECKING, Any, List

if TYPE_CHECKING:
    import databases


def create_database(database_url: str) -> Any:
    import databases

    return databases.Database(database_url)


def split_sql_statements(sql_text: str) -> List[str]:
    """Разбирает schema.sql на отдельные команды с учётом комментариев '--'."""
    cleaned_lines = []
    for line in sql_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("--"):
            continue
        cleaned_lines.append(line)
    cleaned = "\n".join(cleaned_lines)
    return [stmt.strip() for stmt in cleaned.split(";") if stmt.strip()]


async def apply_schema_file(database: Any, schema_path: Path) -> None:
    if not schema_path.exists():
        raise FileNotFoundError(f"Schema file not found: {schema_path}")
    sql_text = schema_path.read_text(encoding="utf-8")
    for statement in split_sql_statements(sql_text):
        await database.execute(statement)
