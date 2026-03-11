import sqlite3

conn = sqlite3.connect('beastclaw.db')
cursor = conn.cursor()

# Get all tables
cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
tables = cursor.fetchall()

print("=== TABLES IN DATABASE ===")
for table in tables:
    print(f"- {table[0]}")
    
print("\n=== SCHEMA ===")
for table in tables:
    print(f"\n{table[0]}:")
    cursor.execute(f"PRAGMA table_info({table[0]})")
    cols = cursor.fetchall()
    for col in cols:
        print(f"  - {col[1]} ({col[2]})")

conn.close()
