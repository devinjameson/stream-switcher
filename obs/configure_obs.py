#!/usr/bin/env python3
import configparser
import copy
import json
import os
import secrets
import shutil
import struct
import subprocess
import uuid
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OBS_DIR = os.path.expanduser("~/Library/Application Support/obs-studio")
PROFILE_DIR = os.path.join(OBS_DIR, "basic", "profiles", "Stream_1080p60")
SCENES_DIR = os.path.join(OBS_DIR, "basic", "scenes")
ASSETS_DIR = os.path.join(OBS_DIR, "stream-assets")
WS_CFG_DIR = os.path.join(OBS_DIR, "plugin_config", "obs-websocket")

for d in (PROFILE_DIR, SCENES_DIR, ASSETS_DIR, WS_CFG_DIR):
    os.makedirs(d, exist_ok=True)

# 1. Generate or preserve local credentials: OBS WebSocket, Social Stream Ninja session, VDO.Ninja friend link
meta_path = os.path.join(ASSETS_DIR, "local-credentials.json")
meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
defaults = {
    "ws_port": lambda: 4455,
    "ws_password": lambda: secrets.token_urlsafe(18),
    "ssn_session": lambda: "ssn_" + secrets.token_hex(6),
    "vdo_friend_id": lambda: "f" + secrets.token_hex(6),
    "vdo_host_id": lambda: "h" + secrets.token_hex(6),
    "vdo_password": lambda: secrets.token_hex(8),
}
if any(key not in meta for key in defaults):
    for key, make in defaults.items():
        meta.setdefault(key, make())
    with open(meta_path, "w") as f:
        json.dump(meta, f, indent=2)
    os.chmod(meta_path, 0o600)


# 2. Generate a smooth 16:9 anti-aliased rounded-corner alpha mask PNG (960x540) for Corner Cam
def write_rounded_mask_png(path: str, w: int = 960, h: int = 540, radius: float = 44.0):
    rows = []
    r_inner = radius - 1.0
    r_outer = radius + 1.0
    for y in range(h):
        row = bytearray([0])  # PNG filter type 0 (None)
        dy = 0.0
        if y < radius:
            dy = radius - (y + 0.5)
        elif y >= h - radius:
            dy = (y + 0.5) - (h - radius)

        for x in range(w):
            dx = 0.0
            if x < radius:
                dx = radius - (x + 0.5)
            elif x >= w - radius:
                dx = (x + 0.5) - (w - radius)

            if dx > 0.0 and dy > 0.0:
                dist = (dx * dx + dy * dy) ** 0.5
                if dist <= r_inner:
                    alpha = 255
                elif dist >= r_outer:
                    alpha = 0
                else:
                    alpha = int(round(255.0 * (r_outer - dist) / (r_outer - r_inner)))
            else:
                alpha = 255
            row.extend((255, 255, 255, alpha))
        rows.append(bytes(row))

    raw = b"".join(rows)

    def chunk(tag: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + tag
            + payload
            + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)  # 8-bit RGBA
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


mask_path = os.path.join(ASSETS_DIR, "corner-cam-mask.png")
write_rounded_mask_png(mask_path)

# 3. Install the Step Away / BRB card and its fonts from this repo
step_away_path = os.path.join(ASSETS_DIR, "step-away-card.html")
shutil.copyfile(os.path.join(HERE, "step-away-card.html"), step_away_path)
shutil.copytree(os.path.join(HERE, "fonts"), os.path.join(ASSETS_DIR, "fonts"), dirs_exist_ok=True)

# 4. Write OBS global.ini and user.ini (OBS 31-33 splits user preferences into user.ini)
global_ini_content = """[General]
FirstRun=true
EnableAutoUpdates=true

[Basic]
Profile=Stream 1080p60
ProfileDir=Stream_1080p60
SceneCollection=Stream Setup
SceneCollectionFile=Stream_Setup

[BasicWindow]
SceneDuplicationMode=true
SwapScenesMode=true
PreviewProgramMode=false
"""
with open(os.path.join(OBS_DIR, "global.ini"), "w") as f:
    f.write(global_ini_content)

user_ini_content = """[General]
FirstRun=true

[Basic]
Profile=Stream 1080p60
ProfileDir=Stream_1080p60
SceneCollection=Stream Setup
SceneCollectionFile=Stream_Setup

[BasicWindow]
PreviewProgramMode=false
"""
with open(os.path.join(OBS_DIR, "user.ini"), "w") as f:
    f.write(user_ini_content)

# 5. Write Stream_1080p60 profile (1920x1080 @ 60fps, Apple VT H264 Hardware Encoder @ 6000 kbps CBR, 48kHz audio, global mics off so Step Away guarantees silence)
basic_ini_content = """[General]
Name=Stream 1080p60

[Video]
BaseCX=1920
BaseCY=1080
OutputCX=1920
OutputCY=1080
FPSType=0
FPSCommon=60 FPS
ScaleType=bicubic

[Audio]
SampleRate=48000
ChannelSetup=Stereo
DesktopDevice1=disabled
DesktopDevice2=disabled
AuxDevice1=disabled
AuxDevice2=disabled
AuxDevice3=disabled
AuxDevice4=disabled

[Output]
Mode=Advanced

[SimpleOutput]
VBitrate=6000
ABitrate=160
StreamEncoder=apple_h264
UseAdvanced=false
RecFormat2=mkv

[AdvOut]
ApplyServiceSettings=true
UseRescale=false
TrackIndex=1
Encoder=com.apple.videotoolbox.videoencoder.ave.avc
RecType=Standard
RecFormat2=mkv
RecEncoder=none
FFOutputToFile=true
Track1Bitrate=160
"""
with open(os.path.join(PROFILE_DIR, "basic.ini"), "w") as f:
    f.write(basic_ini_content)

with open(os.path.join(PROFILE_DIR, "streamEncoder.json"), "w") as f:
    json.dump(
        {
            "bitrate": 6000,
            "keyint_sec": 2,
            "limit_bitrate": False,
            "profile": "high",
            "rate_control": "CBR",
        },
        f,
        indent=2,
    )

# Primary built-in stream service: Twitch (Auto ingest)
with open(os.path.join(PROFILE_DIR, "service.json"), "w") as f:
    json.dump(
        {
            "type": "rtmp_common",
            "settings": {
                "service": "Twitch",
                "server": "auto",
                "key": "",
            },
        },
        f,
        indent=2,
    )

# 6. Configure obs-websocket (enabled on port 4455 with local password authentication)
with open(os.path.join(WS_CFG_DIR, "config.json"), "w") as f:
    json.dump(
        {
            "alerts_enabled": False,
            "auth_required": True,
            "first_load": False,
            "server_enabled": True,
            "server_password": meta["ws_password"],
            "server_port": meta["ws_port"],
        },
        f,
        indent=2,
    )

# 7. Build the 6-scene OBS Scene Collection (plus _Corner Cam rounded helper)
def make_uuid() -> str:
    return str(uuid.uuid4())


def scene_item(name: str, item_id: int, x=0.0, y=0.0, w=1920.0, h=1080.0, visible=True):
    return {
        "name": name,
        "source_uuid": source_uuids[name],
        "id": item_id,
        "pos": {"x": float(x), "y": float(y)},
        "scale": {"x": 1.0, "y": 1.0},
        "rot": 0.0,
        "alignment": 5,
        "bounds_type": 2,  # OBS_BOUNDS_SCALE_INNER: auto-fits Retina windows cleanly with zero manual resizing!
        "bounds_align": 0,
        "bounds_crop": False,
        "bounds": {"x": float(w), "y": float(h)},
        "crop_left": 0,
        "crop_top": 0,
        "crop_right": 0,
        "crop_bottom": 0,
        "visible": visible,
        "locked": True,  # Locked so accidental clicks inside OBS preview never drag sources around!
        "scale_filter": "bicubic",
        "blend_method": "default",
        "blend_type": "normal",
        "show_transition": {"duration": 0},
        "hide_transition": {"duration": 0},
        "private_settings": {},
    }


CAMERA_NAME = os.environ.get("STREAM_CAMERA", "Opal Composer")


def find_camera_id(name: str) -> str:
    try:
        out = subprocess.run(
            ["system_profiler", "SPCameraDataType", "-json"], capture_output=True, text=True, check=True
        ).stdout
        for cam in json.loads(out).get("SPCameraDataType", []):
            if cam.get("_name") == name:
                return cam.get("spcamera_unique-id", "")
    except (OSError, subprocess.CalledProcessError, json.JSONDecodeError):
        pass
    return ""


def window_capture(bundle_id: str) -> dict:
    # Window Capture (type 1) follows its window across displays. Window 0 is a
    # placeholder: Stream Switcher binds each capture to the app's open window.
    return {
        "type": 1,
        "window": 0,
        "application": bundle_id,
        "show_cursor": True,
        "hide_obs": True,
        "show_empty_names": False,
        "show_hidden_windows": True,
    }


source_names = [
    "Opal Composer Camera",
    "Brave Stream Browser",
    "T3 Code Window",
    "Ghostty Terminal",
    "Stream Mic",
    "Desktop Audio",
    "Featured Chat Popup",
    "Friend Camera",
    "Step Away Card",
    "_Corner Cam",
    "_Friend Corner",
    "1 - Camera Only",
    "2 - Brave + Cam",
    "3 - T3 Code + Cam",
    "4 - Terminal + Cam",
    "5 - Friend + Cam",
    "6 - Step Away (Muted)",
]
source_uuids = {name: make_uuid() for name in source_names}

ssn_featured_url = f"https://socialstream.ninja/featured.html?session={meta['ssn_session']}&onlyfrom=twitch"

vdo_friend, vdo_host, vdo_password = meta["vdo_friend_id"], meta["vdo_host_id"], meta["vdo_password"]
friend_view_url = f"https://vdo.ninja/?view={vdo_friend}&password={vdo_password}&cleanoutput&videobitrate=4000"
friend_links_path = os.path.join(ASSETS_DIR, "friend-links.txt")
with open(friend_links_path, "w") as f:
    f.write(
        "Send to your friend (camera + mic, and they hear you):\n"
        f"https://vdo.ninja/?push={vdo_friend}&view={vdo_host}&password={vdo_password}&webcam&label=Friend\n\n"
        "Open yourself in your normal browser, leave the tab open (sends your mic to them):\n"
        f"https://vdo.ninja/?push={vdo_host}&password={vdo_password}&miconly&label=Host\n"
    )
os.chmod(friend_links_path, 0o600)

sources = [
    {
        "prev_ver": 536870914,
        "name": "Opal Composer Camera",
        "uuid": source_uuids["Opal Composer Camera"],
        "id": "macos-avcapture",
        "versioned_id": "macos-avcapture",
        "settings": {
            "device": find_camera_id(CAMERA_NAME),
            "device_name": CAMERA_NAME,
            "use_preset": True,
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "Brave Stream Browser",
        "uuid": source_uuids["Brave Stream Browser"],
        "id": "screen_capture",
        "versioned_id": "screen_capture",
        "settings": window_capture("com.brave.Browser"),
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": True,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "T3 Code Window",
        "uuid": source_uuids["T3 Code Window"],
        "id": "screen_capture",
        "versioned_id": "screen_capture",
        "settings": window_capture("com.t3tools.t3code"),
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": True,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "Ghostty Terminal",
        "uuid": source_uuids["Ghostty Terminal"],
        "id": "screen_capture",
        "versioned_id": "screen_capture",
        "settings": window_capture("com.mitchellh.ghostty"),
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": True,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "Stream Mic",
        "uuid": source_uuids["Stream Mic"],
        "id": "coreaudio_input_capture",
        "versioned_id": "coreaudio_input_capture",
        "settings": {
            "device_id": "default",
        },
        "mixers": 255,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
        "filters": [
            {
                "prev_ver": 536870914,
                "name": "Noise Suppression (RNNoise)",
                "uuid": make_uuid(),
                "id": "noise_suppress_filter",
                "versioned_id": "noise_suppress_filter_v2",
                "settings": {"method": "rnnoise"},
                "mixers": 0,
                "sync": 0,
                "flags": 0,
                "volume": 1.0,
                "balance": 0.5,
                "enabled": True,
                "muted": False,
                "push-to-mute": False,
                "push-to-mute-delay": 0,
                "push-to-talk": False,
                "push-to-talk-delay": 0,
                "hotkeys": {},
                "deinterlace_mode": 0,
                "deinterlace_field_order": 0,
                "monitoring_type": 0,
                "private_settings": {},
            },
            {
                "prev_ver": 536870914,
                "name": "Peak Limiter (-3 dB)",
                "uuid": make_uuid(),
                "id": "limiter_filter",
                "versioned_id": "limiter_filter",
                "settings": {"threshold": -3.0},
                "mixers": 0,
                "sync": 0,
                "flags": 0,
                "volume": 1.0,
                "balance": 0.5,
                "enabled": True,
                "muted": False,
                "push-to-mute": False,
                "push-to-mute-delay": 0,
                "push-to-talk": False,
                "push-to-talk-delay": 0,
                "hotkeys": {},
                "deinterlace_mode": 0,
                "deinterlace_field_order": 0,
                "monitoring_type": 0,
                "private_settings": {},
            },
        ],
    },
    {
        "prev_ver": 536870914,
        "name": "Desktop Audio",
        "uuid": source_uuids["Desktop Audio"],
        "id": "coreaudio_output_capture",
        "versioned_id": "coreaudio_output_capture",
        "settings": {"device_id": "default"},
        "mixers": 255,
        "sync": 0,
        "flags": 0,
        "volume": 0.8,
        "balance": 0.5,
        "enabled": True,
        "muted": True,  # Muted by default so notification dings never broadcast unless toggled on!
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "Featured Chat Popup",
        "uuid": source_uuids["Featured Chat Popup"],
        "id": "browser_source",
        "versioned_id": "browser_source",
        "settings": {
            "url": ssn_featured_url,
            "width": 1920,
            "height": 1080,
            "fps": 60,
            "reroute_audio": False,
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": True,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "Friend Camera",
        "uuid": source_uuids["Friend Camera"],
        "id": "browser_source",
        "versioned_id": "browser_source",
        "settings": {
            "url": friend_view_url,
            "width": 1920,
            "height": 1080,
            "fps": 30,
            "reroute_audio": True,
            "restart_when_active": False,
            "shutdown": False,
        },
        "mixers": 255,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 2,
        "private_settings": {},
    },
    {
        "prev_ver": 536870914,
        "name": "Step Away Card",
        "uuid": source_uuids["Step Away Card"],
        "id": "browser_source",
        "versioned_id": "browser_source",
        "settings": {
            "is_local_file": True,
            "local_file": step_away_path,
            "restart_when_active": True,
            "width": 1920,
            "height": 1080,
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": True,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    # Helper nested scene for rounded-corner picture-in-picture camera
    {
        "prev_ver": 536870914,
        "name": "_Corner Cam",
        "uuid": source_uuids["_Corner Cam"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 2,
            "custom_size": False,
            "items": [
                scene_item("Opal Composer Camera", 1, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
        "filters": [
            {
                "prev_ver": 536870914,
                "name": "Rounded Corners",
                "uuid": make_uuid(),
                "id": "mask_filter",
                "versioned_id": "mask_filter",
                "settings": {
                    "image_path": mask_path,
                    "type": "mask_alpha_filter.effect",
                },
                "mixers": 0,
                "sync": 0,
                "flags": 0,
                "volume": 1.0,
                "balance": 0.5,
                "enabled": True,
                "muted": False,
                "push-to-mute": False,
                "push-to-mute-delay": 0,
                "push-to-talk": False,
                "push-to-talk-delay": 0,
                "hotkeys": {},
                "deinterlace_mode": 0,
                "deinterlace_field_order": 0,
                "monitoring_type": 0,
                "private_settings": {},
            }
        ],
    },
    # Scene 1: Camera Only
    {
        "prev_ver": 536870914,
        "name": "1 - Camera Only",
        "uuid": source_uuids["1 - Camera Only"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 6,
            "custom_size": False,
            "items": [
                scene_item("Stream Mic", 1),
                scene_item("Desktop Audio", 2),
                scene_item("Opal Composer Camera", 3, 0, 0, 1920, 1080),
                scene_item("_Friend Corner", 4, 1464, 808, 424, 239),
                scene_item("Featured Chat Popup", 5, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    # Scene 2: Brave + Cam
    {
        "prev_ver": 536870914,
        "name": "2 - Brave + Cam",
        "uuid": source_uuids["2 - Brave + Cam"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 7,
            "custom_size": False,
            "items": [
                scene_item("Stream Mic", 1),
                scene_item("Desktop Audio", 2),
                scene_item("Brave Stream Browser", 3, 0, 0, 1920, 1080),
                scene_item("_Corner Cam", 4, 1464, 808, 424, 239),
                scene_item("_Friend Corner", 5, 1464, 553, 424, 239),
                scene_item("Featured Chat Popup", 6, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    # Scene 3: T3 Code + Cam
    {
        "prev_ver": 536870914,
        "name": "3 - T3 Code + Cam",
        "uuid": source_uuids["3 - T3 Code + Cam"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 7,
            "custom_size": False,
            "items": [
                scene_item("Stream Mic", 1),
                scene_item("Desktop Audio", 2),
                scene_item("T3 Code Window", 3, 0, 0, 1920, 1080),
                scene_item("_Corner Cam", 4, 1464, 808, 424, 239),
                scene_item("_Friend Corner", 5, 1464, 553, 424, 239),
                scene_item("Featured Chat Popup", 6, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    # Scene 4: Terminal + Cam
    {
        "prev_ver": 536870914,
        "name": "4 - Terminal + Cam",
        "uuid": source_uuids["4 - Terminal + Cam"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 7,
            "custom_size": False,
            "items": [
                scene_item("Stream Mic", 1),
                scene_item("Desktop Audio", 2),
                scene_item("Ghostty Terminal", 3, 0, 0, 1920, 1080),
                scene_item("_Corner Cam", 4, 1464, 808, 424, 239),
                scene_item("_Friend Corner", 5, 1464, 553, 424, 239),
                scene_item("Featured Chat Popup", 6, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    # Scene 5: Friend + Cam - side-by-side with a VDO.Ninja guest
    {
        "prev_ver": 536870914,
        "name": "5 - Friend + Cam",
        "uuid": source_uuids["5 - Friend + Cam"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 6,
            "custom_size": False,
            "items": [
                scene_item("Stream Mic", 1),
                scene_item("Desktop Audio", 2),
                scene_item("Opal Composer Camera", 3, 24, 280, 924, 520),
                scene_item("Friend Camera", 4, 972, 280, 924, 520),
                scene_item("Featured Chat Popup", 5, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
    # Scene 6: Step Away (Muted) - Intentionally has NO Stream Mic, Desktop Audio or Friend Camera source!
    {
        "prev_ver": 536870914,
        "name": "6 - Step Away (Muted)",
        "uuid": source_uuids["6 - Step Away (Muted)"],
        "id": "scene",
        "versioned_id": "scene",
        "settings": {
            "id_counter": 2,
            "custom_size": False,
            "items": [
                scene_item("Step Away Card", 1, 0, 0, 1920, 1080),
            ],
        },
        "mixers": 0,
        "sync": 0,
        "flags": 0,
        "volume": 1.0,
        "balance": 0.5,
        "enabled": True,
        "muted": False,
        "push-to-mute": False,
        "push-to-mute-delay": 0,
        "push-to-talk": False,
        "push-to-talk-delay": 0,
        "hotkeys": {},
        "deinterlace_mode": 0,
        "deinterlace_field_order": 0,
        "monitoring_type": 0,
        "private_settings": {},
    },
]

# The friend's corner cam is a copy of _Corner Cam (same rounded mask) around Friend Camera.
# It stacks above your corner cam and stays transparent until a friend joins.
corner_index = next(i for i, s in enumerate(sources) if s["name"] == "_Corner Cam")
friend_corner = copy.deepcopy(sources[corner_index])
friend_corner["name"] = "_Friend Corner"
friend_corner["uuid"] = source_uuids["_Friend Corner"]
friend_corner["settings"]["items"] = [scene_item("Friend Camera", 1, 0, 0, 1920, 1080)]
for f in friend_corner["filters"]:
    f["uuid"] = make_uuid()
sources.insert(corner_index + 1, friend_corner)

scene_collection = {
    "current_scene": "1 - Camera Only",
    "current_program_scene": "1 - Camera Only",
    "scene_order": [
        {"name": "1 - Camera Only"},
        {"name": "2 - Brave + Cam"},
        {"name": "3 - T3 Code + Cam"},
        {"name": "4 - Terminal + Cam"},
        {"name": "5 - Friend + Cam"},
        {"name": "6 - Step Away (Muted)"},
        {"name": "_Corner Cam"},
        {"name": "_Friend Corner"},
    ],
    "name": "Stream Setup",
    "sources": sources,
    "groups": [],
    "quick_transitions": [],
    "transitions": [],
    "saved_projectors": [],
    "current_transition": "Fade",
    "transition_duration": 200,
    "preview_locked": False,
    "scaling_enabled": False,
    "scaling_level": 0,
    "scaling_off_x": 0.0,
    "scaling_off_y": 0.0,
    "modules": {
        "scenes-grid-mode": True,
    },
    "scenes_grid_mode": True,
}

with open(os.path.join(SCENES_DIR, "Stream_Setup.json"), "w") as f:
    json.dump(scene_collection, f, indent=2)

print(f"OBS configured. WebSocket on port {meta['ws_port']}; credentials in {meta_path}")
print(f"Friend links in {friend_links_path}. Add YouTube/X outputs in the Aitum Multistream dock.")
