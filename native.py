"""在独立子进程中使用本机 AnimaVN 的素材接口、角色包和对话编码器。"""
import base64
import json
import os
import re
import sys
import tempfile
import warnings
import zipfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent
MEDIA = ROOT / "data" / "media"
HOME = Path(os.environ.get("ANIMAVN_HOME") or ROOT.parent).resolve()

# 原生播放器会沿用上一张图。用透明立绘和深色空背景显式清场。
EMPTY = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIHWMAAQAABQABim28IAAAAABJRU5ErkJggg==")
DARK = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAMElEQVQYGZXBQQEAAAABMWp4Xgj9o8lgc6geDtXDoXo4VA+H6uFQPRyqh0P1cKgeA9dtBAz4LaG8AAAAAElFTkSuQmCC")


@contextmanager
def engine_session(work):
    if "app.db" in sys.modules or sys.version_info[:2] != (3, 11):
        raise RuntimeError("导出需要单独的 Python 3.11 进程")
    backend = HOME / "AnimaBackend"
    if not (backend / "app/bundle/collect.py").is_file():
        raise RuntimeError("找不到 AnimaVN，请将 ANIMAVN_HOME 设为安装目录")
    py = HOME / "python"
    sys.path[:0] = [str(backend), str(py / "site-packages.zip"), str(py / "Lib/site-packages")]
    target = work / "story.db"
    if target.exists():
        raise RuntimeError("临时库已存在")
    os.environ.update(DATABASE_URL="sqlite:///" + target.as_posix(), BLOB_DIR=str(work / "blobs"),
                      IMPORT_STAGING_DIR=str(work / "staging"), TTS_CACHE_PATH=str(work / "tts.db"),
                      STORAGE_FILES="true", MIGRATIONS_MODE="off")
    from app import images
    from app.api import scenes, sprites, tavern
    from app.config import settings
    from app.db import Base, engine
    from fastapi import FastAPI
    with warnings.catch_warnings():
        # 当前安装版的 Starlette 仍随附 httpx。保持 CLI 的 stderr 为纯 JSON。
        warnings.filterwarnings("ignore", message=r"Using .httpx. with .starlette\.testclient. is deprecated")
        from fastapi.testclient import TestClient

    if Path(engine.url.database).resolve() != target or Path(settings.blob_dir).resolve() != work / "blobs":
        raise RuntimeError("AnimaVN 临时存储路径不符")
    images.DISK_DIR = work / "preview-cache"
    # 只挂这三个路由，不加载桌面应用的启动、迁移、预热等流程。
    api = FastAPI()
    for module in (scenes, sprites, tavern):
        api.include_router(module.router)
    try:
        Base.metadata.create_all(bind=engine)
        with TestClient(api) as client:
            yield client
    finally:
        engine.dispose()


def media_path(filename):
    if (not isinstance(filename, str) or len(filename) > 126
            or not re.fullmatch(r"[a-z0-9_-][a-z0-9_.-]*\.(png|jpe?g|webp)", filename, re.I | re.ASCII)
            or re.match(r"(con|prn|aux|nul|com\d|lpt\d)\.", filename, re.I)):
        raise ValueError("图片文件名无效")
    file = MEDIA / filename
    if file.resolve() != file or not file.is_file() or file.stat().st_nlink > 1:
        raise ValueError(f"找不到安全的本地图片 {filename}")
    return file


def plain(text):
    # 避免台词冒充演出标签或角色宏，统一 JSONL 不支持的 Unicode 换行符。
    return (re.sub(r"[\x85\u2028\u2029]", "\n", text).replace("<", "＜")
            .replace("{{", "｛｛").replace("}}", "｝｝"))


def script(project):
    from app.contracts import LABEL_MAX, LABEL_FORBIDDEN

    def label(prefix, text):
        name = "".join(c for c in text if c not in LABEL_FORBIDDEN and c.isprintable())
        return f"{prefix} · {name}"[:LABEL_MAX].strip()

    sprites, backgrounds, cast, messages = {}, {}, {}, []
    for actor in project["actors"]:
        poses = {}
        for emotion, filename in (actor.get("sprites") or {}).items():
            if filename:
                tag = label(f"P{len(sprites)+1}", f"{actor['name']} · {emotion}")
                sprites[tag] = media_path(filename)
                poses[emotion] = tag
        cast[actor["id"]] = (plain(actor["name"]), poses)
    for i, scene in enumerate(project["scenes"], 1):
        bg = label(f"S{i}", scene["title"])
        backgrounds[bg] = media_path(scene["bg"]) if scene.get("bg") else None
        for line in scene["lines"]:
            speaker = line.get("speaker")
            if speaker and speaker not in cast:
                raise ValueError(f"找不到台词角色 {speaker}")
            name, poses = cast[speaker] if speaker else ("", {})
            pose = poses.get(line.get("emotion")) or poses.get("neutral") or next(iter(poses.values()), None)
            if not pose:
                pose = "空镜"
                sprites[pose] = None
            text = plain(line["text"]) or "……"
            body = f"{name}　｜　{text}" if name else text
            messages.append(f"<bg:{bg}>\n<sprite:{pose}>\n{body}")
    if not messages:
        raise ValueError("请先添加台词")
    return sprites, backgrounds, messages


def request(client, method, path, **kwargs):
    res = client.request(method, "/api/" + path, **kwargs)
    if not res.is_success:
        raise RuntimeError(f"AnimaVN {method} {path} ({res.status_code}) {res.text[:200]}")
    return res.json()


def pack(client, kind, title, items):
    from app.assets.common import MAX_IMAGE_BYTES, sniff_image_mime
    from app.sprite_faces import face_thumbnail

    sprite = kind == "sprite"
    name = ("立绘" if sprite else "场景") + " · " + title[:100]
    pack_id = request(client, "POST", f"{kind}-packs", json={"name": name})["id"]
    path = f"{kind}-packs/{pack_id}/" + ("sprites" if sprite else "assets")
    avatar = None
    for label, file in items.items():
        if file and file.stat().st_size > MAX_IMAGE_BYTES:
            raise ValueError(f"{file.name} 超过 AnimaVN 单图上限 8 MiB")
        data = file.read_bytes() if file else (EMPTY if sprite else DARK)
        mime = sniff_image_mime(data)
        if not mime:
            raise ValueError(f"无法识别图片 {label}")
        body = {"label": label} if sprite else {"label": label, "kind": "bg"}
        row = request(client, "POST", path, json=body)
        url = f"{path}/{row['id']}/" + ("image" if sprite else "file")
        record = request(client, "PUT", url, files={"file": (file.name if file else "blank.png", data, mime)})
        if sprite and file and not avatar:
            face = (record.get("face_scan") or {}).get("face")
            thumbnail = face_thumbnail(data, face, 384)
            if thumbnail:
                avatar = "data:image/webp;base64," + base64.b64encode(thumbnail).decode("ascii")
    if sprite:
        request(client, "PUT", path + "/layout", json={"auto": False, "zoom": 1, "dx": 0, "dy": 0})
    return pack_id, avatar


def build(client, project, work, target):
    from app.api.st_chat_codec import chat_to_jsonl
    from app.bundle import collect, write
    from app.db import SessionLocal

    title = project["title"].strip() or "未命名剧本"
    sprites, backgrounds, messages = script(project)
    pid, avatar = pack(client, "sprite", title, sprites)
    sid, _ = pack(client, "scene", title, backgrounds)
    notes = "从「新的故事」阅读全篇，或导入配套 JSONL 逐句编辑。"
    card = request(client, "POST", "tavern/cards", json={
        "name": title, "avatar": avatar, "first_mes": "\n\n".join(messages),
        "description": "\n".join(plain(a["name"] + "　" + (a.get("description") or "")) for a in project["actors"]),
        "creator_notes": notes, "tags": ["StoryStudio"], "creator": "StoryStudio",
    })
    cid = card["id"]
    request(client, "PUT", f"tavern/cards/{cid}/sprite-packs", json={"pack_ids": [pid], "current": pid})
    request(client, "PUT", f"tavern/cards/{cid}/scene-pack", json={"pack_id": sid})
    bundle = work / "story.animavn"
    with SessionLocal() as db:
        write.write_zip(collect.collect_card(db, cid, with_preset=False, note=notes), bundle)
    chat = SimpleNamespace(user_name="玩家", card_name=title, tainted=True)
    rows = [SimpleNamespace(created_at=datetime.now(timezone.utc), role="assistant", swipes=[m],
                            swipe_id=0, swipe_info=[{}]) for m in messages]
    # parse_st_jsonl 使用 str.splitlines，需防止标题中的特殊换行符拆断 JSON 行。
    transcript = re.sub(r"[\x85\u2028\u2029]", lambda m: f"\\u{ord(m[0]):04x}", chat_to_jsonl(chat, rows, None))
    readme = f"""《{title}》　共 {len(backgrounds)} 场、{len(messages)} 句

1. 解压整个 ZIP，在 AnimaVN 角色库导入 story.animavn。
2. 选择《{title}》。{notes}

请使用默认的立绘和背景标签模板。每句显示发言者的单张立绘，姓名写在对白前。
缺少对应表情时依次使用默认立绘、第一张可用立绘。无图角色和旁白显示空镜，无背景图时使用深色底。
原生版点击翻页，不包含视频版的计时、镜头动画和音频。
"""
    with zipfile.ZipFile(work / "result.zip", "w") as archive:
        archive.write(bundle, bundle.name)
        archive.writestr("story.jsonl", transcript)
        archive.writestr("使用说明.txt", readme)
    (work / "result.zip").replace(target)
    return dict(ok=True, lines=len(messages), sprites=len(sprites), scenes=len(backgrounds))


def export(source, target):
    project = json.loads(source.read_text(encoding="utf-8-sig"))
    with tempfile.TemporaryDirectory(prefix=".animavn-", dir=target.parent) as tmp:
        work = Path(tmp).resolve()
        with engine_session(work) as client:
            return build(client, project, work, target)


if __name__ == "__main__":
    try:
        print(json.dumps(export(*map(Path, sys.argv[1:])), ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
