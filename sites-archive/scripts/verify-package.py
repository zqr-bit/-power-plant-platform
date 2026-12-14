"""Validate a portable archive without extracting paths or modifying live data."""
import hashlib, json, sqlite3, tarfile
import argparse, os
from pathlib import Path
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("package")
parser.add_argument("--snapshot", type=Path, help="New SQLite file for offline inspection")
args = parser.parse_args()
db = sqlite3.connect("")  # disk-backed temporary database
db.executescript("create table documents(id text,n int,data blob,primary key(id,n));create table catalog(body text);")
with tarfile.open(args.package,"r:*") as package:
    members = package.getmembers()
    if len(set(m.name for m in members)) != len(members) or not all(m.isfile() for m in members):
        raise ValueError("Duplicate or non-regular member")
    data = json.load(package.extractfile("manifest.json"))
    if data["format"] != "huodian-archive-portable-v1":
        raise ValueError("Unknown format")
    db.execute("create table accounts(id text primary key, username text, display_name text, role_id text, is_admin integer, disabled integer)")
    for a in data["accounts"]:
        db.execute("insert into accounts values(?,?,?,?,?,?)",(a["id"],a["username"],a["displayName"],a["roleId"],a.get("isAdmin"),a["disabled"]))
    db.execute("insert into catalog values(?)",(json.dumps(data["state"]),))
    db.execute("create table archive_event(rev integer primary key, action text, actor_id text, occurred_ms integer, task_id text, version integer, details text)")
    for event in data.get("events",[]):
        if event["rev"] > data["state"]["rev"]:
            raise ValueError("Event newer than snapshot")
        db.execute("insert into archive_event values(?,?,?,?,?,?,?)",tuple(event[k] for k in ("rev","action","actor_id","occurred_ms","task_id","version","details")))
    tasks = json.loads(db.execute("select body from catalog").fetchone()[0])["tasks"]
    db.execute("create table document_index(task_id text, version integer, sha256 text, format text, method text, suggested text, document_no text, document_date text, organization text, discipline text, revision text, keywords text, submitted_by text, submitted_at integer, primary key(task_id,version))")
    for task in tasks:
        for version in task["versions"]:
            fields = version.get("fields") or {}
            db.execute("insert into document_index values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",(
                task["id"],version["n"],version["sha256"],version["name"].split(".")[-1].lower(),
                fields.get("method","legacy"),json.dumps(fields.get("suggested",{}),ensure_ascii=False),
                *(fields.get(key,"") for key in ("number","date","organization","discipline","revision")),
                json.dumps(fields.get("keywords",[]),ensure_ascii=False),version.get("by"),version.get("at")))
    expected = {(t["id"],v["n"]):v["sha256"] for t in tasks for v in t["versions"]}
    if len(expected)!=sum(len(t["versions"]) for t in tasks) or len(members)!=len(expected)+1:
        raise ValueError("Version count mismatch")
    for f in data["files"]:
        key = f["taskId"],f["version"]
        if f["path"]!="files/%s/v%s.bin"%key:
            raise ValueError(key)
        blob = package.extractfile(f["path"]).read()
        db.execute("insert into documents values(?,?,?)",(*key,blob))
    for task,n,blob in db.execute("select * from documents"):
        if expected.pop((task,n)) != hashlib.sha256(blob).hexdigest():
            raise ValueError((task,n))
    if expected:
        raise ValueError("Missing files")
    db.commit()
    if args.snapshot:
        fd = os.open(args.snapshot, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)
        try:
            target = sqlite3.connect(args.snapshot)
            try:
                db.backup(target)
                if target.execute("pragma integrity_check").fetchone()[0] != "ok":
                    raise ValueError("Snapshot integrity check failed")
            finally:
                target.close()
        except Exception:
            args.snapshot.unlink()
            raise
    print("PASS SQLite restore + SHA256",len(tasks),"tasks",len(data["files"]),"versions",len(data["accounts"]),"accounts")
