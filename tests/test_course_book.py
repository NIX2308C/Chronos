"""Self-check for the course book: chapter cleanup, staleness, routes, and topic-scoped help.

Run:  python test_course_book.py
Firestore, Pinecone and the model are stubbed, so this runs offline.
"""
import os, sys, json, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import app as A
import agent_tools
import _llm_shim
_llm_shim.install(A)

c = A.app.test_client()
REAL_START = A.start_book_build


def signed_in_as(uid, role, email="s@example.test"):
    A.verify_user = lambda: {"uid": uid, "email": email}
    A.get_role = lambda _uid: role


# ---------- a tiny in-memory Firestore ----------

def _merge(dst, src):
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            _merge(dst[k], v)
        else:
            dst[k] = v


class _Snap:
    def __init__(self, data, id_):
        self._d, self.id, self.exists = data, id_, data is not None
    def to_dict(self): return json.loads(json.dumps(self._d, default=str)) if self._d is not None else None


class _Coll:
    def __init__(self, store, path):
        self.store, self.path = store, path
    def document(self, id_=None):
        return _DocRef(self.store, self.path + "/" + (id_ or "auto%d" % len(self.store)))
    def add(self, data):
        ref = self.document("m%d" % len(self.store))
        ref.set(data)
        return None, ref
    def order_by(self, *a, **k): return self
    def limit(self, n): return self
    def where(self, *a, **k): return self
    def stream(self):
        prefix = self.path + "/"
        return iter([_Snap(v, k[len(prefix):]) for k, v in self.store.items()
                     if k.startswith(prefix) and "/" not in k[len(prefix):]])


class _DocRef:
    def __init__(self, store, path):
        self.store, self.path, self.id = store, path, path.rsplit("/", 1)[1]
    def get(self): return _Snap(self.store.get(self.path), self.id)
    def set(self, data, merge=False):
        if merge and self.path in self.store:
            _merge(self.store[self.path], json.loads(json.dumps(data, default=str)))
        else:
            self.store[self.path] = json.loads(json.dumps(data, default=str))
    def collection(self, name): return _Coll(self.store, self.path + "/" + name)


class _DB:
    def __init__(self): self.store = {}
    def collection(self, name): return _Coll(self.store, name)


DOCS = [{"id": "file_a", "title": "Cells.pdf", "summary": "Cell parts.", "topics": ["Organelles", "Membranes"],
         "chunks": 4, "added": 1.0},
        {"id": "file_b", "title": "Energy.pdf", "summary": "Respiration.", "topics": ["ATP"],
         "chunks": 3, "added": 2.0}]

MODEL_BOOK = {"chapters": [
    {"title": "Inside the cell", "summary": "What a cell is made of.", "key_ideas": ["Cells have organelles."] * 2,
     "questions": ["What does the nucleus do", "Why are membranes selective?"], "sources": ["cells.pdf", "Made up.pdf"]},
    {"title": "Inside the cell", "summary": "duplicate title", "key_ideas": [], "questions": [], "sources": []},
    {"title": "Energy & ATP!", "summary": "How cells get energy.", "key_ideas": ["ATP stores energy."],
     "questions": [], "sources": ["Energy.pdf"]},
    {"title": "", "summary": "no title", "key_ideas": [], "questions": [], "sources": []},
    "not a chapter",
]}


def _install(manifest=DOCS):
    db = _DB()
    A.db = db
    A._book_cache.clear()
    A._book_building.clear()
    A.load_course_manifest = lambda cid: list(manifest)
    A.load_course_name = lambda cid: "Biology"
    A.class_vector_count = lambda cid: 7 if manifest else 0
    A.embed = lambda _t: [0.0] * A.EMBED_DIM
    A.pinecone_index = type("_PC", (), {"query": lambda s, **kw: {"matches": [
        {"id": "file_a_0", "metadata": {"text": "The nucleus holds DNA.", "source": "Cells.pdf", "chunk": 0},
         "score": 0.9}]}})()
    return db


def _model(reply):
    calls = []

    def generate(self, **kw):
        calls.append(kw)
        if isinstance(reply, Exception):
            raise reply
        return type("_R", (), {"text": reply if isinstance(reply, str) else json.dumps(reply),
                               "usage_metadata": None})()
    A.client = type("_G", (), {"models": type("_M", (), {"generate_content": generate})()})()
    return calls


# ---------- cleanup ----------

def test_clean_book():
    ch = A.clean_book(MODEL_BOOK, ["Cells.pdf", "Energy.pdf"])
    assert [x["title"] for x in ch] == ["Inside the cell", "Energy & ATP!"], ch
    assert ch[0]["id"] == "inside-the-cell" and ch[1]["id"] == "energy-atp", [x["id"] for x in ch]
    assert ch[0]["sources"] == ["Cells.pdf"], "unknown or re-cased sources must map to real documents only"
    assert ch[0]["key_ideas"] == ["Cells have organelles."], "duplicate key ideas kept"
    assert ch[0]["questions"][0].endswith("?")
    many = {"chapters": [{"title": "T%d" % i, "summary": "x" * 900, "key_ideas": ["k"] * 9,
                          "questions": [], "sources": []} for i in range(30)]}
    out = A.clean_book(many)
    assert len(out) == A.BOOK_MAX_CHAPTERS and len(out[0]["summary"]) == 600
    assert all(A._CHAPTER_ID_RE.match(x["id"]) for x in out)
    assert A.clean_book(None) == [] and A.clean_book({"chapters": "x"}) == []
    taken = set()
    assert [A.chapter_slug("Cells", taken), A.chapter_slug("cells", taken), A.chapter_slug("???", taken)] == \
        ["cells", "cells-2", "chapter"]
    print("ok - chapters are deduped, bounded, given safe ids, and cite only real documents")


# ---------- build and staleness ----------

def test_build_and_staleness():
    db = _install()
    calls = _model(MODEL_BOOK)
    A.build_course_book("c1")
    book = db.store["Classes/c1"]["book"]
    assert len(book["chapters"]) == 2 and book["key"] == A.book_key(DOCS) and not book["error"]
    prompt = calls[0]["contents"]
    assert "Cells.pdf" in prompt and "The nucleus holds DNA." in prompt and "Biology" in prompt
    assert calls[0]["config"].response_json_schema is A.BOOK_SCHEMA

    started = []
    A.start_book_build = lambda cid: started.append(cid) or True
    state = A.course_book_state("c1")
    assert state["status"] == "ready" and not state["refreshing"] and not started, state

    # New material: old chapters stay up while a rebuild starts.
    A.load_course_manifest = lambda cid: DOCS + [{"id": "file_c", "title": "New.pdf", "summary": "s",
                                                  "topics": [], "chunks": 1, "added": 3.0}]
    A._book_cache.clear()
    state = A.course_book_state("c1")
    assert state["status"] == "ready" and state["refreshing"] and started == ["c1"], state
    print("ok - the book is built from outline and excerpts, and rebuilds when material changes")


def test_missing_failed_and_empty():
    db = _install()
    started = []
    A.start_book_build = lambda cid: started.append(cid) or True
    assert A.course_book_state("c1")["status"] == "building" and started == ["c1"]

    _model(ValueError("bad json"))
    A.build_course_book("c1")
    assert db.store["Classes/c1"]["book"]["error"]
    started.clear()
    A._book_cache.clear()
    state = A.course_book_state("c1")
    assert state["status"] == "failed" and not started, "a failed build is retried at once"

    # Model answers with junk: still a recorded failure, not an empty book.
    _install()
    _model("not json at all")
    A.build_course_book("c1")
    assert A.db.store["Classes/c1"]["book"]["error"]

    # A course with no material at all says so instead of spinning.
    _install(manifest=[])
    A.start_book_build = REAL_START
    A.build_course_book("c1")
    A._book_cache.clear()
    assert A.course_book_state("c1")["status"] == "empty"
    print("ok - missing books build, failures back off, empty courses say empty")


def test_single_background_build():
    _install()
    A.start_book_build = REAL_START
    ran = []
    A.Thread = lambda target, args, daemon: type("_T", (), {"start": lambda s: ran.append(args)})()
    assert A.start_book_build("c1") is True
    assert A.start_book_build("c1") is False, "two builds for one course"
    assert ran == [("c1",)]
    A._book_building.clear()
    print("ok - one background build per course at a time")


# ---------- routes ----------

def test_routes():
    _install()
    _model(MODEL_BOOK)
    A.build_course_book("c1")
    A.start_book_build = lambda cid: True
    A.user_in_class = lambda uid, cid, role: uid in ("stu", "own")
    A.class_owned_by = lambda cid, uid: uid == "own"
    A._rate_hits.clear()

    signed_in_as("stranger", "student")
    assert c.get("/course-book?class_id=c1").status_code == 403
    signed_in_as("stu", "student")
    r = c.get("/course-book?class_id=c1")
    assert r.status_code == 200 and r.get_json()["status"] == "ready", r.get_json()
    assert r.get_json()["chapters"][0]["id"] == "inside-the-cell"
    assert c.post("/course-book/rebuild", json={"class_id": "c1"}).status_code == 403, "a student rebuilt the book"
    signed_in_as("other", "teacher")
    assert c.post("/course-book/rebuild", json={"class_id": "c1"}).status_code == 403
    signed_in_as("own", "teacher")
    assert c.post("/course-book/rebuild", json={"class_id": "c1"}).status_code == 202
    for _ in range(3):
        c.post("/course-book/rebuild", json={"class_id": "c1"})
    assert c.post("/course-book/rebuild", json={"class_id": "c1"}).status_code == 429
    assert c.get("/book.js").status_code == 200 and c.get("/book.css").status_code == 200
    print("ok - members read the book, only the owner rebuilds it, and rebuilds are throttled")


# ---------- help and activities from a chapter ----------

def _chat_stubs():
    A.user_in_class = lambda uid, cid, role: True
    A.load_history = lambda *a, **k: []
    A.load_course_settings = lambda *a, **k: A.course_settings()
    A.load_custom_rules = lambda *a, **k: []
    A.load_user_preferences = lambda *a, **k: A.normalize_preferences(None)
    A.load_class_memory = lambda *a, **k: ""
    A.load_class_profile = lambda *a, **k: {}
    A.load_student_docs = lambda *a, **k: []
    A._user_profile = lambda *a, **k: type("_P", (), {"set": lambda s, *a, **k: None})()
    A.refresh_conversation_summary = lambda *a, **k: ("", {})
    A.summarize_exchange = lambda *a, **k: {}
    A._rate_hits.clear()


def test_topic_help():
    db = _install()
    _model(MODEL_BOOK)
    A.build_course_book("c1")
    _chat_stubs()
    signed_in_as("stu", "student")
    embedded = []
    A.embed = lambda t: embedded.append(t) or [0.0] * A.EMBED_DIM
    calls = _model("The nucleus stores the cell's DNA.")

    r = c.post("/chat", json={"message": "what does it store", "class_id": "c1", "topic_id": "nope"})
    assert r.status_code == 404 and r.get_json()["code"] == "topic_gone"
    r = c.post("/chat", json={"message": "what does it store", "class_id": "c1", "topic_id": "../x"})
    assert r.status_code == 404

    r = c.post("/chat", json={"message": "what does it store", "class_id": "c1", "topic_id": "inside-the-cell",
                              "chat_id": "someone_elses"})
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    assert body["chat_id"] == "t_c1_inside-the-cell" and body["title"] == "Inside the cell", body
    chat = db.store["Users/stu/Chats/t_c1_inside-the-cell"]
    assert chat["topic_id"] == "inside-the-cell" and chat["class_id"] == "c1"
    assert embedded[0].startswith("Inside the cell: "), embedded
    system = calls[-1]["config"].system_instruction
    assert 'TOPIC FOCUS: the student is studying the chapter "Inside the cell"' in system
    assert "Cells have organelles." in system
    tools = calls[-1]["config"].tools
    assert agent_tools.END_CONVERSATION not in json.dumps(tools) and agent_tools.RENAME_CHAT not in json.dumps(tools)

    # An ended flag (from before chapters existed) never locks a chapter.
    db.store["Users/stu/Chats/t_c1_inside-the-cell"]["ended"] = True
    r = c.post("/chat", json={"message": "and the membrane?", "class_id": "c1", "topic_id": "inside-the-cell"})
    assert r.status_code == 200, r.get_json()
    print("ok - chapter help lands in that chapter's own chat, steered to the chapter, never ended")


def test_topic_activity():
    db = _install()
    _model(MODEL_BOOK)
    A.build_course_book("c1")
    _chat_stubs()
    signed_in_as("stu", "student")
    A.load_course_settings = lambda *a, **k: dict(A.course_settings(), practice_tools=True)
    quiz = {"type": "quiz", "title": "Cells", "decline_reason": "", "questions": [
        {"prompt": "Where is DNA kept?", "options": ["Nucleus", "Wall", "Ribosome", "Vacuole"], "answer": 0,
         "explanation": "In the nucleus."}]}
    _model(quiz)
    req = {"type": "quiz", "topic": "Inside the cell"}
    r = c.post("/tools/run", json={"class_id": "c1", "topic_id": "gone", "tool_request": req})
    assert r.status_code == 404
    r = c.post("/tools/run", json={"class_id": "c1", "chat_id": "missing", "tool_request": req})
    assert r.status_code == 404, "an activity created a chat without a chapter"
    r = c.post("/tools/run", json={"class_id": "c1", "topic_id": "inside-the-cell", "tool_request": req})
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["tool"]["questions"], r.get_json()
    chat = db.store["Users/stu/Chats/t_c1_inside-the-cell"]
    assert chat["title"] == "Inside the cell" and chat["class_id"] == "c1"
    assert any(k.startswith("Users/stu/Chats/t_c1_inside-the-cell/Messages/") for k in db.store)
    print("ok - an activity can start a chapter's chat and is saved there")


if __name__ == "__main__":
    _real_thread = A.Thread
    test_clean_book()
    test_build_and_staleness()
    test_missing_failed_and_empty()
    test_single_background_build()
    A.Thread = _real_thread
    test_routes()
    test_topic_help()
    test_topic_activity()
