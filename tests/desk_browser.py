"""Run with python tests/desk_browser.py after installing Playwright and Chromium.

Exercise the real web pages without Firebase, a running API, or external assets.
"""
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / "web"
PAGES = {"student": "student.html", "teacher": "teacherknowledge.html", "teacher-stats": "teacherstats.html"}
CHAPTERS = [
    {"id": "cells", "title": "Cells", "summary": "Organelles", "questions": ["Why?"]},
    {"id": "energy", "title": "Energy", "summary": "Respiration"},
]
AUTH = """
window.Chronos = {
  BASE: "", hint: () => null, whenSignedIn: async () => true,
  requireRole: async () => ({role: "ROLE", email: "demo@example.test"}),
  listClasses: async () => [{id: "bio", name: "Biology", toolkits: ["quiz"]},
                            {id: "math", name: "Math", toolkits: []}],
  apiJson: async path => (await fetch(path)).json(),
  apiFetch: (path, options) => fetch(path, options)
};
"""


def mock_request(route, role):
    url = urlsplit(route.request.url)
    if url.hostname != "desk.test":
        return route.fulfill(content_type="application/javascript", body="window.tailwind={}")
    name = url.path.lstrip("/")
    if name == "auth.js":
        return route.fulfill(content_type="application/javascript", body=AUTH.replace("ROLE", role))
    file = WEB / PAGES.get(name, name)
    if file.is_file() and WEB in file.resolve().parents:
        return route.fulfill(path=file)
    replies = {
        "course-book": {"status": "ready", "chapters": CHAPTERS},
        "tools/run": {"tool": {"type": "quiz", "title": "Cells", "questions": [
            {"prompt": "Which holds DNA?", "options": ["Nucleus", "Cell wall"], "answer": 0}]}},
        "stats": {"total_questions": 3, "students_active": 2, "students_total": 4,
                  "unanswered_count": 1, "grounded_conversations": 2,
                  "unanswered": [{"question": "What is ATP?", "count": 1, "students": 1}]},
        "rules": {"rules": [{"id": "file_100_0", "source": "Cells.pdf"}]},
    }
    route.fulfill(json=replies.get(name, {}))


def exercise(browser, mode):
    role = "teacher" if mode.startswith("teacher") else "student"
    page = browser.new_page(reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.route("**/*", lambda route: mock_request(route, role))
    if mode == "fallback":
        page.add_init_script("WebGL2RenderingContext.prototype.texElementSubImage2D = () => {}")
    path = mode if role == "teacher" else "student?book=" + ("css" if mode == "css" else "gl")
    page.goto("https://desk.test/" + path)
    if mode == "teacher":
        page.click("#tab-rules")
        page.keyboard.press("ArrowRight")
        assert page.is_visible("#panel-tools")
        page.click("#tab-material")
        page.locator("#bookChapters a").nth(1).click()
        page.wait_for_url("**/student?**")
        page.wait_for_selector(".bk-notes .bk-h2")
        assert page.locator(".bk-notes .bk-h2").text_content() == "Energy"
    elif mode == "teacher-stats":
        page.click("[data-days='7']")
        page.click("#reviewActivity")
        page.wait_for_function("document.activeElement.id === 'coverage'")
        page.click(".gap-add")
        page.wait_for_selector("#docsList .doc-row")
    else:
        page.wait_for_selector(".chapter-link")
        page.set_viewport_size({"width": 320, "height": 680})
        assert page.locator("#desk").evaluate("node => node.scrollWidth <= node.clientWidth")
        page.set_viewport_size({"width": 1360, "height": 900})
        page.fill("#deskSearch", "respiration")
        assert page.locator(".chapter-link").count() == 1
        page.click(".chapter-row .ibtn")
        page.click("#homeSaved")
        page.click(".chapter-link")
        renderer = "gl" if mode == "gl" else "css"
        page.wait_for_selector(f"#bookStage[data-renderer={renderer}]:not([data-busy])")
        page.fill(".bk-ask textarea", "Draft")
        page.click("#backDesk")
        page.click("#readNow")
        assert page.input_value(".bk-ask textarea") == "Draft"
        page.click("#backDesk")
        page.select_option("#studyChapter", "0")
        page.click("[data-kind=quiz]")
        page.wait_for_selector(".quiz-option")
        page.click("#backDesk")
        page.set_viewport_size({"width": 390, "height": 844})
        page.click("[data-kind=ask]")
        page.wait_for_function("document.activeElement.tagName === 'TEXTAREA'")
        assert page.locator("#bookStage").evaluate("node => node.scrollWidth <= node.clientWidth")
        page.click("#backDesk")
        page.set_viewport_size({"width": 1360, "height": 900})
        page.select_option("#classSwitcher", "math")
        page.wait_for_function("document.querySelector('#deskCourse').textContent === 'Math'")
        assert page.locator(".study-action").count() == 1
    assert not errors, errors
    page.close()
    print("ok -", mode)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chromium = playwright.chromium.launch(
            args=["--enable-experimental-web-platform-features", "--enable-unsafe-swiftshader"])
        for mode in ("css", "gl", "fallback", "teacher", "teacher-stats"):
            exercise(chromium, mode)
        chromium.close()
