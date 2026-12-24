"""用两套临时库验证原生导出、导入，测试素材仅使用纯色 PNG。"""
import json
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


def verify(work):
    bridge = shutil.copy(Path(__file__).resolve().parents[1] / "native.py", work)
    sys.path.insert(0, str(work))
    import native

    native.MEDIA.mkdir(parents=True)
    (native.MEDIA / "frame.png").write_bytes(native.DARK)
    for bad in ["../frame.png", r"..\frame.png", "C:frame.png", "CON.png", "frame.wav", "missing.png"]:
        try:
            native.media_path(bad)
            raise AssertionError(bad)
        except ValueError:
            pass

    project = {
        "title": "单元测试",
        "actors": [
            {"id": "a", "name": "甲", "sprites": {"happy": "frame.png", "neutral": "frame.png"}},
            {"id": "b", "name": "乙", "sprites": {"neutral": "", "sad": "frame.png"}},
            {"id": "c", "name": "丙", "sprites": {}},
        ],
        "scenes": [
            {"title": "【外景】", "bg": "frame.png", "lines": [
                {"speaker": "a", "emotion": "happy", "text": "一。"},
                {"speaker": "b", "emotion": "happy", "text": "二？"},
                {"speaker": "", "text": "<sprite:测试>"},
            ]},
            {"title": "外景", "bg": "", "lines": [
                {"speaker": "a", "emotion": "angry", "text": "三！"},
                {"speaker": "c", "text": "四。"},
            ]},
        ],
    }
    src, out = work / "project.json", work / "result.zip"
    src.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
    info = subprocess.check_output([sys.executable, "-B", "-X", "utf8", bridge, src, out])
    assert json.loads(info)["lines"] == 5 and not list(work.glob(".animavn-*"))

    with native.engine_session(work):
        from app.api.st_chat_codec import parse_st_jsonl
        from app.bundle.read import read_manifest
        from app.bundle.restore import restore_bundle
        from app.db import SessionLocal
        from app.models import TavernCard

        with zipfile.ZipFile(out) as z:
            assert set(z.namelist()) == {"story.animavn", "story.jsonl", "使用说明.txt"}
            chat = parse_st_jsonl("story", z.read("story.jsonl").decode())
            with zipfile.ZipFile(z.extract("story.animavn", work)) as bundle:
                bundle.extractall(work / "bundle")
        messages = [m["swipes"][0] for m in chat["messages"]]
        assert messages == [
            "<bg:S1 · 外景>\n<sprite:P1 · 甲 · happy>\n甲　｜　一。",
            "<bg:S1 · 外景>\n<sprite:P3 · 乙 · sad>\n乙　｜　二？",
            "<bg:S1 · 外景>\n<sprite:空镜>\n＜sprite:测试>",
            "<bg:S2 · 外景>\n<sprite:P2 · 甲 · neutral>\n甲　｜　三！",
            "<bg:S2 · 外景>\n<sprite:空镜>\n丙　｜　四。",
        ]
        manifest = read_manifest(work / "bundle")
        with SessionLocal() as db:
            created = restore_bundle(db, manifest.folder, manifest, with_preset=False)
            card = db.get(TavernCard, created.main_card)
            assert card.name == chat["character_name"] == project["title"]
            assert card.first_mes == "\n\n".join(messages)
            assert len(created.sprite_packs) == len(created.scene_packs) == 1
            assert not (created.settings or created.tts_connections or created.voices or created.presets)
            db.commit()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="story-test-") as folder:
        verify(Path(folder).resolve())
