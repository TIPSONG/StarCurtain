"""Exercise the installed AnimaVN routes with an isolated DB and a silent engine."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import wave
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
from pathlib import Path
from threading import Thread
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from native import engine_session


# The application uses port 3314. Redirect only that exact origin in the child
# process so this test never reaches the user's running AnimaVN instance.
START = """
const request=globalThis.fetch
globalThis.fetch=(url,options)=>{
  const {origin,pathname}=new URL(url)
  if(origin!=='http://127.0.0.1:3314')throw new Error('unexpected origin')
  return request('http://127.0.0.1:'+process.env.TEST_ANIMA_PORT+pathname,options)
}
await import('./server.mjs')
"""


def verify_studio(work, port, profile_id):
    for source in ROOT.glob("*.mjs"):
        shutil.copy(source, work)
    (work / "public").mkdir()
    for source in (ROOT / "public").glob("*.mjs"):
        shutil.copy(source, work / "public")
    (work / "example.txt").write_text(
        "# 车站\n小满（开心）：七点见。\n你：几点？\n小满（开心）：七点见。", encoding="utf-8"
    )
    env = dict(os.environ, STUDIO_PORT="0", TEST_ANIMA_PORT=str(port))

    def studio(path, data=None):
        conn = HTTPConnection("127.0.0.1", studio_port, timeout=8)
        try:
            conn.request("POST" if data else "GET", "/api/" + path,
                         json.dumps(data) if data else None, {"Content-Type": "application/json"})
            response = conn.getresponse()
            body = json.loads(response.read())
            assert response.status == 200, body
            return body
        finally:
            conn.close()

    with subprocess.Popen([sys.argv[1], "--input-type=module", "-e", START], cwd=work,
                          env=env, stdout=subprocess.PIPE) as child:
        try:
            origin = child.stdout.readline().strip()
            assert origin.startswith(b"StarCurtain  http://127.0.0.1:")
            studio_port = int(origin.rsplit(b":", 1)[1])
            assert studio("voices") == [{"name": "测试音色", "id": profile_id}]
            project = studio("projects/example")
            actor = project["actors"][0]
            actor["voiceId"] = profile_id
            saved = studio("projects", project)
            plan = dict(id=saved["id"], revision=saved["revision"])
            assert studio("dub", plan)["total"] == 2
            checked = studio("dub", dict(plan, preflight=True))
            assert checked["preflight"] == dict(cached=0, generate=1, repeat=1, reusable=0,
                                                 fallback=0, unavailable=0, unknown=0), checked
            assert checked["lines"][0]["emotion"] == "喜悦"
            assert "request" not in checked["lines"][0] and "happy.wav" not in str(checked)
            assert studio("projects/example")["revision"] == saved["revision"]
            job = studio("dub", dict(plan, confirm=True))
            for _ in range(150):
                if job["status"] != "running":
                    break
                time.sleep(.05)
                job = studio("jobs/" + job["id"])
            assert job["status"] == "done" and job["completed"] == 2, job
            result = studio("projects/example")
            assert result["revision"] == job["revision"] != saved["revision"]
            first, reply, last = result["scenes"][0]["lines"]
            assert not reply["audio"] and first["audio"] == last["audio"]
            assert first["audioDuration"] == last["audioDuration"] == 2.007
            assert first["duration"] == last["duration"] == 2.357
            with wave.open(str(work / "data/media" / first["audio"])) as audio:
                assert audio.getnframes() == 16056 and audio.getframerate() == 8000
            for line in (first, last):
                line["audio"], line["audioDuration"] = "", 0
            edited = studio("projects", result)
            warmed = studio("dub", dict(id=saved["id"], revision=edited["revision"], preflight=True))
            assert warmed["preflight"]["cached"] == 2 and warmed["preflight"]["generate"] == 0
        finally:
            child.terminate()


def verify(work, client):
    from app.api import tts, voices
    from app.tts.indextts import IndexTtsEngine

    client.app.include_router(voices.router)
    client.app.include_router(tts.router)
    conn = client.post("/api/tts/connections", json=dict(
        name="隔离服务", api_type="indextts", base_url="http://127.0.0.1:1")).json()
    profile = client.post("/api/voices", json=dict(
        connection_id=conn["id"], name="测试音色", ref_path="speaker.wav")).json()
    emotions = "/api/voices/" + profile["id"] + "/emotions"
    client.post(emotions, json=dict(label="平静", ref_path="calm.wav")).raise_for_status()
    client.post(emotions, json=dict(label="喜悦", aliases=["开心"], ref_path="happy.wav")).raise_for_status()
    calls, cache = [], []

    async def silent(self, text, voice):
        calls.append((text, voice.ref_path))
        output = BytesIO()
        with wave.open(output, "wb") as wav:
            wav.setparams((1, 2, 8000, 0, "NONE", ""))
            wav.writeframes(bytes(16056 * 2))
        return output.getvalue(), "audio/wav"

    class Bridge(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def serve(self):
            assert self.path in ("/api/voices", "/api/tts/speak", "/api/tts/explain")
            payload = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            response = client.request(self.command, self.path, content=payload,
                                      headers={"Content-Type": "application/json"})
            if "X-TTS-Cache" in response.headers:
                cache.append(response.headers["X-TTS-Cache"])
            self.send_response(response.status_code)
            self.send_header("Content-Type", response.headers["Content-Type"])
            self.send_header("Content-Length", str(len(response.content)))
            self.end_headers()
            self.wfile.write(response.content)

        do_GET = do_POST = serve

    with patch.object(IndexTtsEngine, "synthesize", silent), HTTPServer(("127.0.0.1", 0), Bridge) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            verify_studio(work, server.server_port, profile["id"])
        finally:
            server.shutdown()
    assert calls == [("七点见。", "happy.wav")], calls
    assert cache == ["miss", "hit"], cache


with tempfile.TemporaryDirectory(prefix="starcurtain-voice-") as temp:
    path = Path(temp).resolve()
    with engine_session(path) as session:
        verify(path, session)
