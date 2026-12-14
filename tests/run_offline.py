"""Run each offline script in a fresh process, with no service credentials."""
import os
from pathlib import Path
import runpy
import subprocess
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if len(sys.argv) == 1:
    for test in sorted((ROOT / "tests").glob("test_*.py")):
        print(test.name, flush=True)
        subprocess.run([sys.executable, __file__, str(test)], cwd=ROOT, check=True)
else:
    sys.path.insert(0, str(ROOT))
    os.environ.update(PYTHON_DOTENV_DISABLED="1", TEACHER_SIGNUP_CODE="offline-testing-only",
                      PINECONE_API_KEY="offline", LLM_API_KEY="", GEMINI_API_KEY="",
                      OPENROUTER_API_KEY="", LLM_PROVIDER="openrouter")
    with patch("firebase_admin.get_app"), patch("firebase_admin.firestore.client"), \
            patch("pinecone.Pinecone"):
        runpy.run_path(sys.argv[1], run_name="__main__")
