"""Regression checks for the sanitized diagnostic ZIP CLI."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location(
    "atgv_export_diagnostics", Path(__file__).with_name("export-diagnostics.py")
)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

class DiagnosticExportTests(unittest.TestCase):
    def test_no_raw_workspace_source_credentials_or_error_text(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            root = base / "workspace"
            memory = root / ".atgv" / "memory"
            memory.mkdir(parents=True)
            (root / ".atgv" / "atgv.workspace.json").write_text(
                json.dumps({"managedBy": "aia-my.atgv-aiatech-assist"}), encoding="utf-8"
            )
            (memory / "credentials.sqlite").write_bytes(b"PRIVATE-CREDENTIAL-DATABASE")
            project = root / "projects" / "tech-cockpit"
            logs = project / "artifacts" / "logs"
            logs.mkdir(parents=True)
            (project / "source.ts").write_text("PRIVATE-APPLICATION-SOURCE", encoding="utf-8")
            (logs / "workflow-jobs.json").write_text(json.dumps({
                "schema": 1, "projectId": "tech-cockpit", "records": [
                    {"command": "developerBrPreviewDraft", "status": "failed",
                     "brId": "BR-012", "error": "missing files array; PRIVATE-RAW-ERROR"}
                ]
            }), encoding="utf-8")
            (logs / "credentials.sqlite").write_bytes(b"PRIVATE-CREDENTIAL-DATABASE")
            dest = base / "diagnostics.zip"
            self.assertEqual(MODULE.export(root, dest, "tech-cockpit"), 1)
            with zipfile.ZipFile(dest) as archive:
                self.assertEqual(set(archive.namelist()), {
                    "manifest.json", "projects/tech-cockpit/diagnostics/workflow-jobs.json"
                })
                body = archive.read("projects/tech-cockpit/diagnostics/workflow-jobs.json")
                self.assertNotIn(b"PRIVATE-", body)
                self.assertEqual(json.loads(body)["records"][0]["diagnosticCategory"], "manifest-missing-files")
                self.assertFalse(json.loads(archive.read("manifest.json"))["databasesIncluded"])
            with self.assertRaises(FileExistsError):
                MODULE.export(root, dest, "tech-cockpit")
            with self.assertRaises(ValueError):
                MODULE.export(root, root / "bad.zip", "tech-cockpit")
            with self.assertRaises(ValueError):
                MODULE.export(root, base / "bad.zip", "../outside")

if __name__ == "__main__":
    unittest.main()
