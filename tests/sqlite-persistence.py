"""Schema/storage smoke test only; does not invoke HTTP, Prisma or app auth.
All writes use an isolated temporary database and synthetic data.
"""
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parent.parent
with TemporaryDirectory(prefix='deraak-db-test-') as tmp:
    path = Path(tmp) / 'test.db'
    migrations = sorted((root / 'prisma' / 'migrations').glob('*/migration.sql'))
    with sqlite3.connect(path) as db:
        for migration in migrations:
            db.executescript(migration.read_text(encoding='utf-8'))
        db.execute('PRAGMA foreign_keys=ON')
        assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        db.execute('INSERT INTO "User" (id,name,username,updatedAt) VALUES (?,?,?,CURRENT_TIMESTAMP)', ('qa-user','Synthetic test','synthetic_qa'))
        db.execute('INSERT INTO "ThreatReport" (id,kind,value,category,severity,reporter,ownerId,reference) VALUES (?,?,?,?,?,?,?,?)', ('qa-report','url','https://example.invalid','synthetic','low','Synthetic test','qa-user','PB-QATEST'))
        db.execute('INSERT INTO "BlackmailReport" (id,reference,accessHash,category,platform,description,ownerId) VALUES (?,?,?,?,?,?,?)', ('qa-case','AB-QATEST','synthetic-not-a-real-hash','synthetic','synthetic','Synthetic test only','qa-user'))
        db.execute('INSERT INTO "EvidenceFile" (id,vaultKeyHash,fileName,mimeType,category,data,encVersion) VALUES (?,?,?,?,?,?,?)', ('qa-evidence','synthetic-not-a-real-hash','synthetic.txt','text/plain','synthetic',sqlite3.Binary(b'storage-fixture-not-encrypted'),1))
        db.commit()
    db.close()
    # Reopen a fresh connection, simulating loss of the process/connection.
    with sqlite3.connect(path) as db:
        db.execute('PRAGMA foreign_keys=ON')
        assert db.execute('SELECT username FROM "User" WHERE id=?', ('qa-user',)).fetchone() == ('synthetic_qa',)
        assert db.execute('SELECT reference, status FROM "ThreatReport" WHERE ownerId=?',('qa-user',)).fetchone() == ('PB-QATEST','pending')
        assert db.execute('SELECT reference, status FROM "BlackmailReport" WHERE ownerId=?',('qa-user',)).fetchone() == ('AB-QATEST','received')
        assert db.execute('SELECT data FROM "EvidenceFile" WHERE id=?',('qa-evidence',)).fetchone() == (b'storage-fixture-not-encrypted',)
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        try:
            db.execute('INSERT INTO "ThreatReport" (id,kind,value,category,severity,reporter,ownerId) VALUES (?,?,?,?,?,?,?)', ('qa-orphan','url','https://example.invalid','synthetic','low','Synthetic test','missing-user'))
        except sqlite3.IntegrityError:
            pass
        else:
            raise AssertionError('Foreign key violation was not rejected')
        db.rollback()
    db.close()
    print(f'PASS: {len(migrations)} SQL migrations; 4 synthetic record types persist after reopening; foreign key and integrity checks passed.')
