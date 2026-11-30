"""Read-only logical fingerprint. Prints hashes only, never article/config contents."""
import hashlib
import json
import pathlib
import sqlite3
import sys

file = pathlib.Path(sys.argv[1]).resolve()
db = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True)
db.execute('BEGIN')
result = {}
for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations' ORDER BY name"):
    quoted = '"' + table.replace('"', '""') + '"'
    columns = [row[1] for row in db.execute('PRAGMA table_info(' + quoted + ')') if not (table == 'metric_snapshots' and row[1] == 'followers_total' and '--full' not in sys.argv[2:])]
    projection = ','.join('"' + col.replace('"', '""') + '"' for col in columns)
    rows = sorted(json.dumps(row, ensure_ascii=False, default=lambda x: x.hex(), separators=(',', ':')) for row in db.execute('SELECT ' + projection + ' FROM ' + quoted))
    result[table] = {'rows': len(rows), 'sha256': hashlib.sha256('\n'.join(rows).encode()).hexdigest()}
db.close()
print(json.dumps(result, ensure_ascii=False, indent=2))
