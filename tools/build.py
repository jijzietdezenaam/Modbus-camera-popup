#!/usr/bin/env python3
"""Bouwt de .ipk, het Homebrew-manifest en de Homebrew-repository-feed.

Gebruik:  python3 tools/build.py
Uitvoer:  dist/<id>_<versie>_all.ipk, dist/manifest.json, repo/apps.json
"""
import hashlib
import gzip
import io
import json
import os
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
DIST = os.path.join(ROOT, "dist")
REPO = os.path.join(ROOT, "repo")

GH = "https://github.com/jijzietdezenaam/modbus-camera-popup"
RAW = "https://raw.githubusercontent.com/jijzietdezenaam/modbus-camera-popup/main"

info = json.load(open(os.path.join(APP, "appinfo.json")))
APP_ID, VERSION = info["id"], info["version"]
NOW = 1700000000  # vaste tijd: zelfde invoer geeft exact dezelfde .ipk


def make_icons():
    from PIL import Image, ImageDraw
    for name, size in (("icon.png", 80), ("largeIcon.png", 130)):
        if os.path.exists(os.path.join(APP, name)):
            continue  # iconen staan in git; niet opnieuw tekenen
        s = size * 4
        im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=s // 5, fill=(26, 115, 232, 255))
        # camera-body
        d.rounded_rectangle([s * .16, s * .32, s * .66, s * .70], radius=s // 16, fill="white")
        # lens-driehoek
        d.polygon([(s * .68, s * .51), (s * .86, s * .36), (s * .86, s * .66)], fill="white")
        # rood opnamelampje
        r = s * .06
        d.ellipse([s * .22, s * .38, s * .22 + 2 * r, s * .38 + 2 * r], fill=(229, 57, 53, 255))
        im.resize((size, size), Image.LANCZOS).save(os.path.join(APP, name))


def tar_gz(entries):
    """entries: lijst van (pad in archief, bytes of None voor map)."""
    buf = io.BytesIO()
    gz = gzip.GzipFile(fileobj=buf, mode="wb", mtime=0)
    with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tf:
        for path, data in entries:
            ti = tarfile.TarInfo(path)
            ti.uid = ti.gid = 0
            ti.uname = ti.gname = "root"
            ti.mtime = NOW
            if data is None:
                ti.type = tarfile.DIRTYPE
                ti.mode = 0o755
                tf.addfile(ti)
            else:
                ti.size = len(data)
                ti.mode = 0o644
                tf.addfile(ti, io.BytesIO(data))
    gz.close()
    return buf.getvalue()


def build_ipk():
    app_dir = "usr/palm/applications/%s" % APP_ID
    pkg_dir = "usr/palm/packages/%s" % APP_ID
    entries = []
    for d in ("usr", "usr/palm", "usr/palm/applications", app_dir,
              "usr/palm/packages", pkg_dir):
        entries.append((d + "/", None))

    size = 0
    for fn in sorted(os.listdir(APP)):
        data = open(os.path.join(APP, fn), "rb").read()
        size += len(data)
        entries.append(("%s/%s" % (app_dir, fn), data))

    packageinfo = {"id": APP_ID, "version": VERSION, "app": APP_ID}
    entries.append(("%s/packageinfo.json" % pkg_dir,
                    (json.dumps(packageinfo, indent=2) + "\n").encode()))

    control = (
        "Package: %s\nVersion: %s\nSection: misc\nPriority: optional\n"
        "Architecture: all\nInstalled-Size: %d\nMaintainer: %s\n"
        "Description: %s\nwebOS-Package-Format-Version: 2\n"
        "webOS-Packager-Version: x.y.x\n"
    ) % (APP_ID, VERSION, max(1, size // 1024), info["vendor"], info["title"])

    os.makedirs(DIST, exist_ok=True)
    tmp = os.path.join(DIST, "tmp")
    os.makedirs(tmp, exist_ok=True)
    open(os.path.join(tmp, "debian-binary"), "wb").write(b"2.0\n")
    open(os.path.join(tmp, "control.tar.gz"), "wb").write(
        tar_gz([("control", control.encode())]))
    open(os.path.join(tmp, "data.tar.gz"), "wb").write(tar_gz(entries))

    ipk_name = "%s_%s_all.ipk" % (APP_ID, VERSION)
    ipk = os.path.join(DIST, ipk_name)
    with open(ipk, "wb") as out:
        out.write(b"!<arch>\n")
        for fn in ("debian-binary", "control.tar.gz", "data.tar.gz"):
            data = open(os.path.join(tmp, fn), "rb").read()
            hdr = "%-16s%-12d%-6s%-6s%-8s%-10d`\n" % (fn, NOW, "0", "0", "100644", len(data))
            out.write(hdr.encode())
            out.write(data)
            if len(data) % 2:
                out.write(b"\n")
    for fn in os.listdir(tmp):
        os.remove(os.path.join(tmp, fn))
    os.rmdir(tmp)
    return ipk_name, ipk


def write_feeds(ipk_name, ipk):
    data = open(ipk, "rb").read()
    manifest = {
        "id": APP_ID,
        "version": VERSION,
        "type": "web",
        "title": info["title"],
        "appDescription": "Live camerabeeld (go2rtc) als overlay, aangestuurd door Home Assistant.",
        "iconUri": RAW + "/app/largeIcon.png",
        "sourceUrl": GH,
        "rootRequired": False,
        "ipkUrl": "%s/%s" % (os.environ.get("IPK_BASE_URL", RAW + "/dist"), ipk_name),
        "ipkHash": {"sha256": hashlib.sha256(data).hexdigest()},
        "ipkSize": len(data),
    }
    json.dump(manifest, open(os.path.join(DIST, "manifest.json"), "w"), indent=2)
    if os.environ.get("IPK_BASE_URL"):
        return  # release-build: alleen dist/, de Homebrew-feed in git blijft ongemoeid

    os.makedirs(REPO, exist_ok=True)
    feed = {
        "paging": {"page": 1, "count": 1, "maxPage": 1, "itemsTotal": 1,
                   "prevUrl": None, "nextUrl": None},
        "packages": [{
            "id": APP_ID,
            "title": info["title"],
            "iconUri": manifest["iconUri"],
            "manifestUrl": RAW + "/dist/manifest.json",
            "manifest": manifest,
            "pool": "main",
            "category": "multimedia",
            "requirements": {"webosRelease": ">=4.0"},
            "shortDescription": "Camerabeeld als popup voor Home Assistant",
        }],
    }
    json.dump(feed, open(os.path.join(REPO, "apps.json"), "w"), indent=2)


if __name__ == "__main__":
    make_icons()
    name, path = build_ipk()
    write_feeds(name, path)
    print("Gebouwd:", path)
