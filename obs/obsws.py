import base64, hashlib, json, os, socket, struct, time

class Obs:
    def __init__(self):
        creds = json.load(open(os.path.expanduser("~/Library/Application Support/obs-studio/stream-assets/local-credentials.json")))
        self.sock = socket.create_connection(("127.0.0.1", creds["ws_port"]), timeout=8)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        hdr = b""
        while b"\r\n\r\n" not in hdr:
            hdr += self.sock.recv(4096)
        hello = self._recv()
        auth = hello["d"].get("authentication")
        token = None
        if auth:
            sec = base64.b64encode(hashlib.sha256((creds["ws_password"] + auth["salt"]).encode()).digest()).decode()
            token = base64.b64encode(hashlib.sha256((sec + auth["challenge"]).encode()).digest()).decode()
        self._send({"op": 1, "d": {"rpcVersion": 1, "authentication": token, "eventSubscriptions": 0}})
        self._recv()

    def _recvn(self, n):
        buf = b""
        while len(buf) < n:
            c = self.sock.recv(n - len(buf))
            if not c: raise EOFError
            buf += c
        return buf

    def _recv(self):
        _, b2 = self._recvn(2)
        ln = b2 & 0x7F
        if ln == 126: ln = struct.unpack(">H", self._recvn(2))[0]
        elif ln == 127: ln = struct.unpack(">Q", self._recvn(8))[0]
        return json.loads(self._recvn(ln))

    def _send(self, obj):
        p = json.dumps(obj).encode(); m = os.urandom(4); out = bytearray([0x81]); ln = len(p)
        if ln < 126: out.append(0x80 | ln)
        elif ln < 65536: out.append(0xFE); out += struct.pack(">H", ln)
        else: out.append(0xFF); out += struct.pack(">Q", ln)
        out += m + bytes(b ^ m[i % 4] for i, b in enumerate(p))
        self.sock.sendall(out)

    def call(self, rtype, data=None):
        rid = rtype + str(time.time_ns())
        self._send({"op": 6, "d": {"requestType": rtype, "requestId": rid, "requestData": data or {}}})
        while True:
            m = self._recv()
            if m.get("op") == 7 and m["d"].get("requestId") == rid:
                return m["d"]

    def shot(self, source, path, w=640, h=360):
        r = self.call("GetSourceScreenshot", {"sourceName": source, "imageFormat": "png", "imageWidth": w, "imageHeight": h})
        b64 = r.get("responseData", {}).get("imageData", "").split(",")[-1]
        open(path, "wb").write(base64.b64decode(b64))
        return r["requestStatus"]
