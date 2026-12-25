"""python -m unittest discover pc-agent  — nothing calls what another file of pc-agent no longer has (orb.premultiplied, 2026-12-25)."""

import ast
import pathlib
import unittest

HERE = pathlib.Path(__file__).parent
TREES = {f.stem: ast.parse(f.read_text(encoding="utf-8")) for f in HERE.glob("*.py")}


def has(tree):
    """Every name bound anywhere in the file: enough to see one that is gone."""
    out = {"__file__", "__doc__", "__name__"}
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.ClassDef)):
            out.add(n.name)
        elif isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
            out.add(n.id)
        elif isinstance(n, (ast.Import, ast.ImportFrom)):
            out.update((a.asname or a.name).split(".")[0] for a in n.names)
    return out


class Names(unittest.TestCase):
    def test_what_is_used_of_another_file_is_there(self):
        names, gone = {m: has(t) for m, t in TREES.items()}, []
        for file, tree in TREES.items():
            ours = {}  # the name here -> our module
            for n in ast.walk(tree):
                if isinstance(n, ast.Import):
                    ours.update((a.asname or a.name, a.name) for a in n.names if a.name in names)
                elif isinstance(n, ast.ImportFrom) and n.module in names:
                    gone += [f"{file}.py:{n.lineno} {n.module}.{a.name}" for a in n.names if a.name not in names[n.module]]
            for n in ast.walk(tree):
                if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id in ours and n.attr not in names[ours[n.value.id]]:
                    gone.append(f"{file}.py:{n.lineno} {ours[n.value.id]}.{n.attr}")
        self.assertEqual(gone, [])


if __name__ == "__main__":
    unittest.main()
