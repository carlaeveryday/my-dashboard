from datetime import datetime
from pathlib import Path
import subprocess
import sys

ROOT = Path(".")
OUTPUT_FILE = Path("RELEVO.md")
IGNORE_DIRS = {".git", "node_modules", "__pycache__", ".vscode"}


def get_changes():
    try:
        status = subprocess.run(
            ["git", "status", "--short"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        diff_stat = subprocess.run(
            ["git", "diff", "--stat"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        if status or diff_stat:
            return (
                f"### Git status\n```text\n{status or 'Sin cambios sin seguimiento'}\n```\n\n"
                f"### Git diff --stat\n```text\n{diff_stat or 'Sin diff'}\n```"
            )
    except Exception:
        pass

    recent = []
    for p in ROOT.rglob("*"):
        if p.is_file() and not any(part in IGNORE_DIRS for part in p.parts):
            if p.name != OUTPUT_FILE.name:
                recent.append((p.stat().st_mtime, str(p)))
    recent.sort(reverse=True)
    items = [
        f"- `{name}` ({datetime.fromtimestamp(m).strftime('%H:%M:%S')})"
        for m, name in recent[:6]
    ]
    return "### Archivos recientes\n" + ("\n".join(items) if items else "- Ninguno")


def main():
    prompt_text = (
        " ".join(sys.argv[1:]).strip()
        or "(No se pasó texto de prompt en este comando)"
    )
    changes = get_changes()

    content = f"""# RELEVO AUTOMÁTICO
_Actualizado: {datetime.now().strftime('%Y-%m-%d %H:%M')}_

## 1. Cambios realizados hasta ahora
{changes}

## 2. Lo que NO debes tocar
- No reescribas el proyecto entero si solo se pide un ajuste puntual.
- Mantén la estética oscura con glassmorphism, orbes/burbujas suaves y doble barra (superior + lateral).
- Respeta la mecánica de frascos de canicas para actividades, journaling exprés por botones/etiquetas y frascos de líquido morado con estallido al pasar el límite.
- No alteres funcionalidades o apartados ya cerrados salvo que el prompt lo pida expresamente.

## 3. Lo que SÍ debes tocar (según el prompt)
{prompt_text}
"""
    OUTPUT_FILE.write_text(content, encoding="utf-8")
    print(f"Generado {OUTPUT_FILE} con tu prompt.")


if __name__ == "__main__":
    main()
