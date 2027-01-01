"""Concurrent archive-only jobs. Never touch the installation workspace or game files."""
from copy import copy
import hashlib
import json
import re
import shutil
import threading
import stat

from .transfer import Cancelled, complete_parts
from .eclipse import BLOCKED_APPID, BLOCKED_HASH, BLOCKED_SLUGS, LIMIT, digest, save
from .steamdata import valid_owner

MAX_JOBS = 3
LARGE_ARCHIVE = 1024**2
SPACE_MARGIN = 64 * 1024**2
CHANGED = {"ok": False, "error": "다운로드 파일이 변경되었습니다. 다시 확인하세요."}
BUSY = {"ok": False, "error": "다운로드 또는 설치 중에는 삭제할 수 없습니다."}
DELETE_FAILED = {"ok": False, "error": "다운로드 파일을 삭제하지 못했습니다. 다시 확인하세요."}


def assets(recipe):
    return [recipe, *recipe.get("extras", [])]


def keys(recipe):
    return {a["sha256"] for a in assets(recipe) if "sha256" in a}


def archive_stamp(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
        return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


class Downloads:
    def __init__(self, manager):
        self.manager = manager
        self.lock = threading.RLock()
        self.jobs = {}
        self.foreground = None
        self.install_budget = 0
        self._verified = {}
        self._cache_lock = threading.Lock()
        self._verify_locks = {}
        self._verifier = threading.Lock()
        self._queued = {}
        self._priority = None
        self._removed = {}

    def _ready(self, asset):
        return bool(self._ready_stamp(asset))

    def _ready_stamp(self, asset, pending=None):
        key, size = asset.get("sha256"), asset.get("size")
        if (not isinstance(key, str) or not re.fullmatch("[0-9a-f]{64}", key)
                or type(size) is not int or not 0 < size <= LIMIT):
            return None
        path = self.manager.runtime / (key + ".ready")
        large = size >= LARGE_ARCHIVE
        def identity():
            stamp = archive_stamp(path)
            return stamp if stamp and stamp[2] == size else None
        try:
            stamp = identity()
            if not stamp:
                return None
            # Polls and a new download may inspect the same large file at once.
            # Never hold the job-control lock or block hashing other archives.
            with self._cache_lock:
                record = self._verified.get(key)
                if large:
                    if record and record[0] == stamp and (record[1] is not None or pending is not None):
                        return stamp if record[1] else None
                    if pending is not None:
                        pending[key] = asset
                        return None
                guard = self._verify_locks.setdefault(key, threading.Lock())
            with guard:
                stamp = identity()
                if not stamp:
                    return None
                with self._cache_lock:
                    record = self._verified.get(key)
                # Tiny files can change within a single filesystem timestamp tick.
                if large and record and record[0] == stamp and record[1] is not None:
                    return stamp if record[1] else None
                try:
                    valid = digest(path) == key
                except OSError:
                    # A real read can retry an I/O failure. A status poll should not loop on it.
                    valid = None
                if identity() != stamp:
                    return None
                with self._cache_lock:
                    self._verified[key] = (stamp, valid)
                return stamp if valid else None
        except OSError:
            return None

    def _files(self, slug, appid, owner):
        m = self.manager
        recipes = m.recipes
        recipe = recipes.get(slug) if isinstance(slug, str) else None
        if not recipe or m.runtime.is_symlink():
            return None, {}
        files = {a["sha256"]: stamp for a in assets(recipe) if (stamp := self._ready_stamp(a))}
        if not files:
            return None, {}
        # A shortcut and a Steam game can use the same release.
        try:
            owners = {g["appid"] for g in m.games(owner, strict_shortcuts=True)
                      if any(v["mod_slug"] == slug for v in g.get("variants") or [g])}
            protected = slug in m.other_shortcut_releases(owner)
        except ValueError:
            return None, {}
        if appid not in owners or recipes is not m.recipes:
            return None, {}
        shared = {k for other, rule in recipes.items() if other != slug for k in keys(rule)}
        remove = {k: s for k, s in files.items() if k not in shared and len(owners) == 1 and not protected}
        state = [owner, slug, appid, recipe.get("version"), sorted(keys(recipe)), files, sorted(remove)]
        revision = hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
        with self.lock:
            busy = bool(self.foreground or self._conflict(appid, keys(recipe)))
        return dict(count=len(remove), size=sum(s[2] for s in remove.values()),
                    shared=sum(s[2] for k, s in files.items() if k not in remove),
                    revision=revision, busy=busy), remove

    def download_files(self, slug, appid, owner=None):
        return self._files(slug, str(appid), owner)[0]

    def _unlink(self, path, stamp):
        if self.manager.runtime.is_symlink() or archive_stamp(path) != stamp:
            return False
        path.unlink()
        self.forget_label(path)
        self._removed[path.stem] = object()
        with self._cache_lock:
            self._verified.pop(path.stem, None)
        return True

    @staticmethod
    def _label(path, stamp=None):
        # Labels only describe files. The recipe, job and hash checks still decide eligibility.
        meta = path.with_suffix(".ready.json")
        try:
            info = archive_stamp(meta)
            if path.parent.is_symlink() or not info or info[2] > 4096:
                return {}
            data = json.loads(meta.read_text(encoding="utf8"))
            if data["hash"] != path.stem or not isinstance(data["file"], list) or len(data["file"]) != 3:
                return {}
            if stamp and data["file"] != list(stamp[1:4]):
                return {}
            name, version = data["name"], data["version"]
            if not name or not all(isinstance(s, str) and len(s) <= 240 and
                                   not re.search(r"[\x00-\x1f\ud800-\udfff\u202a-\u202e\u2066-\u2069]", s)
                                   for s in (name, version)):
                return {}
            return dict(name=name, version=version)
        except (OSError, KeyError, TypeError, ValueError, RecursionError):
            return {}

    def forget_label(self, path):
        if self._label(path):
            try:
                path.with_suffix(".ready.json").unlink()
            except OSError:
                pass

    def remember_label(self, path, game, asset, extra=False):
        try:
            # Cleanup is device-wide. Never persist a profile's custom shortcut name.
            name = game.get("mod_title") if game.get("source") == "shortcut" else game.get("name") or game.get("mod_title")
            stamp = archive_stamp(path)
            if not name or path.parent.is_symlink() or not stamp or stamp[2] != asset.get("size"):
                return
            if extra:
                name += " · " + asset["url"].partition("?")[0].rsplit("/", 1)[-1]
            record = dict(hash=path.stem, file=stamp[1:4], name=name[:240], version=(game.get("mod_version") or "")[:240])
            meta = path.with_suffix(".ready.json")
            if meta.exists() and not self._label(path, stamp):
                self.forget_label(path)  # External deletion can leave our previous label behind.
            with meta.open("x", encoding="utf8") as f:
                f.write(json.dumps(record, ensure_ascii=False))
        except (OSError, KeyError, TypeError, ValueError):
            pass  # An existing or unwritable display label never invalidates an archive.

    def remember_before_refresh(self):
        m = self.manager
        try:
            if m.runtime.is_symlink():
                return
            files = {p.stem: p for p in m.runtime.glob("*.ready")
                     if re.fullmatch("[a-f0-9]{64}", p.stem) and not p.with_suffix(".ready.json").exists()}
            if not files:
                return
            titles = {i["slug"]: i["title"] for i in m.catalog()["items"]}
            for key, path in files.items():
                owners = [(slug, r, a) for slug, r in m.recipes.items() for a in assets(r) if a.get("sha256") == key]
                if len(owners) == 1:
                    slug, rule, asset = owners[0]
                    game = dict(name=titles.get(slug), mod_version=rule.get("version"))
                    self.remember_label(path, game, asset, asset is not rule)
        except (OSError, KeyError, TypeError, ValueError, AttributeError, RecursionError):
            pass

    def delete_download(self, slug, appid, revision, owner=None):
        m = self.manager
        appid = str(appid)
        recipes = m.recipes
        info, files = self._files(slug, appid, owner)
        if not files or revision != info["revision"]:
            return CHANGED
        if not m.lock.acquire(blocking=False):
            return BUSY
        try:
            # Serialize with recipe refresh, installation and job registration.
            # The potentially long hash checks above never hold these locks.
            with self.lock:
                if recipes is not m.recipes or m.runtime.is_symlink():
                    return CHANGED
                if self.foreground or self._conflict(appid, keys(recipes[slug])):
                    return BUSY
                paths = {m.runtime / (k + ".ready"): stamp for k, stamp in files.items()}
                if any(archive_stamp(p) != stamp for p, stamp in paths.items()):
                    return CHANGED
                for path, stamp in paths.items():
                    if not self._unlink(path, stamp):
                        return CHANGED
                    if self.jobs.get(appid, {}).get("slug") == slug:
                        self.jobs.pop(appid)
                return {"ok": True, "size": info["size"]}
        except OSError:
            return DELETE_FAILED
        finally:
            m.lock.release()

    def _old_files(self):
        """Inventory only. Verify the selected archive's contents on demand."""
        m = self.manager
        root = m.runtime
        parts = root / "downloads"
        recipes = m.recipes
        if not recipes or root.is_symlink() or parts.is_symlink():
            return
        archives = [p for p in root.iterdir() if re.fullmatch(r"[0-9a-f]{64}\.ready", p.name)]
        if not archives:
            return
        # A restarted job can still own an archive before it registers in jobs.
        pending = {p.stem[4:] for p in root.glob("job-*.json")}
        if parts.is_dir():
            pending.update(p.name for p in parts.iterdir())
        marker = root / "active-download.json"
        if marker.is_symlink():
            return
        if marker.exists():
            if not marker.is_file() or marker.stat().st_size > 1024:
                return
            try:
                resume = json.loads(marker.read_text(encoding="utf8"))["hash"]
                if not re.fullmatch("[0-9a-f]{64}", resume):
                    return
                pending.add(resume)
            except (ValueError, KeyError, TypeError, RecursionError):
                return
        games = m.games()
        if recipes is not m.recipes:
            return
        installed = {g["appid"] for g in games}
        current = {v["mod_slug"] for g in games for v in g.get("variants") or [g]}
        try:
            current.update(m.other_shortcut_releases())
        except ValueError:
            return
        owners, held = {}, pending.copy()
        for slug, rule in recipes.items():
            hashes = keys(rule)
            if slug in current or rule.get("appid") in installed or hashes & pending:
                held.update(hashes)
            for asset in assets(rule):
                owners.setdefault(asset["sha256"], []).append((slug, rule, asset))
        for path in archives:
            key = path.stem
            matches = owners.get(key, [])
            if key in held or len(matches) > 1:
                continue
            stamp = archive_stamp(path)
            if not stamp or not 0 < stamp[2] <= LIMIT:
                continue
            with self._cache_lock:
                if self._verified.get(key) == (stamp, False):
                    continue
            item = dict(name=path.name, size=stamp[2], reason="old")
            if matches:
                slug, rule, asset = matches[0]
                if stamp[2] != asset.get("size"):
                    continue
                item.update(name=asset.get("url", "").partition("?")[0].rsplit("/", 1)[-1] or slug,
                            version=rule.get("version", ""), reason="uninstalled")
            item.update(self._label(path, stamp))
            state = [key, stamp, item, matches[0][0] if matches else None]
            item["revision"] = hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
            yield item, path, stamp

    def old_downloads(self):
        with self.lock:
            if self.manager.lock.locked() or self.foreground or self._busy():
                return dict(items=[], busy=True)
        items = [item for item, _, _ in self._old_files()]
        return dict(items=sorted(items, key=lambda i: (-i["size"], i["name"])), busy=False)

    def delete_old_download(self, revision):
        m = self.manager
        if not isinstance(revision, str) or not re.fullmatch("[0-9a-f]{64}", revision):
            return CHANGED
        def selected():
            return next((entry for entry in self._old_files() if entry[0]["revision"] == revision), None)
        verifying = None
        try:
            with self.lock:
                if m.lock.locked() or self.foreground or self._busy():
                    return BUSY
            entry = selected()
            if not entry:
                return CHANGED
            item, path, stamp = entry
            # A reopened panel can request the same multi-GB file while it is still being checked.
            with self._cache_lock:
                guard = self._verify_locks.setdefault(path.stem, threading.Lock())
            if not guard.acquire(blocking=False):
                return BUSY
            verifying = guard
            # Older hashes may no longer be in any recipe. Only a complete
            # content-addressed file in Eclipse's own cache can be removed.
            if digest(path) != path.stem:
                with self._cache_lock:
                    self._verified[path.stem] = (stamp, False)
                return CHANGED
            if not m.lock.acquire(blocking=False):
                return BUSY
            try:
                if selected() != entry:
                    return CHANGED
                with self.lock:
                    if self.foreground or self._busy():
                        return BUSY
                    if not self._unlink(path, stamp):
                        return CHANGED
                    for appid, job in list(self.jobs.items()):
                        if path.stem in job.get("hashes", ()):
                            del self.jobs[appid]
                    return {"ok": True, "size": item["size"]}
            finally:
                m.lock.release()
        except OSError:
            return DELETE_FAILED
        finally:
            if verifying is not None:
                verifying.release()

    def space_plan(self, items):
        # Existing parts already consume disk. Keep space for every assembly
        # plus the largest set of parts still to be downloaded.
        missing = [a for a in items if a.get("size") and not self._ready(a)]
        root = self.manager.runtime / "downloads"
        pending = [a["size"] for a in missing
                   if not a.get("sha256") or not complete_parts(root / a["sha256"], a["size"])]
        # After assembly the parts are removed. Only new archives add to disk usage.
        return sum(a["size"] for a in missing) + max(pending, default=0), sum(pending)

    def required_space(self, items):
        return self.space_plan(items)[0]

    def _busy(self):
        return [j for j in self.jobs.values() if not j["finished"]]

    def _conflict(self, appid, hashes):
        return any(j["appid"] == appid or j["hashes"] & hashes for j in self._busy())

    def _fits(self, amount):
        # Called with the control lock held. Both entry points must see the
        # same outstanding space commitments on the runtime filesystem.
        needed = amount + sum(j["budget"] for j in self._busy()) + SPACE_MARGIN
        return shutil.disk_usage(self.manager.runtime).free >= needed

    def reserved_space(self):
        with self.lock:
            return self.install_budget + sum(j["budget"] for j in self._busy())

    def reserve_space(self, amount):
        with self.lock:
            if not self._fits(amount):
                return False
            # Replace the download/extraction estimate once those files
            # already occupy disk and we only need space for backup and copy.
            self.install_budget = amount
            return True

    def reserve(self, appid, slug):
        recipe = self.manager.recipes.get(slug)
        hashes = keys(recipe) if recipe else set()
        # Hashing a large cache file must not hold up pause or cancel requests.
        needs_network = not recipe or not all(self._ready(a) for a in assets(recipe))
        with self.lock:
            if self.foreground or self._conflict(str(appid), hashes):
                return False
            if needs_network and len(self._busy()) >= MAX_JOBS:
                return False
            self.foreground = (str(appid), hashes, needs_network)
            self.jobs.pop(str(appid), None)
            return True

    def permit_network(self):
        with self.lock:
            if self.foreground and not self.foreground[2]:
                if len(self._busy()) >= MAX_JOBS:
                    raise ValueError("최대 3개 게임을 동시에 받을 수 있습니다. 다운로드 완료 후 다시 시도하세요.")
                self.foreground = (*self.foreground[:2], True)

    def release(self):
        with self.lock:
            self.foreground = None
            self.install_budget = 0

    def start(self, slug, appid, expected=None, owner=None):
        m = self.manager
        appid = str(appid)
        recipe = m.recipes.get(slug)
        game = m.game(appid, slug, owner)
        if (not recipe or not game or game.get("mod_slug") != slug or not game.get("can_install")
                or game.get("installed") or game.get("blocked_reason") or slug in BLOCKED_SLUGS
                or appid == BLOCKED_APPID or BLOCKED_HASH in keys(recipe)
                or (expected and expected != recipe["sha256"])):
            return {"ok": False, "error": "배포본을 확인할 수 없습니다. 목록을 새로고침하세요."}
        # Verify outside the control lock so a large archive cannot stall pause/cancel.
        # A concurrent cleanup can invalidate an estimate that reused a ready archive.
        before = {k: self._removed.get(k) for k in keys(recipe)}
        budget = self.required_space(assets(recipe))
        with self.lock:
            if recipe is not m.recipes.get(slug) or any(self._removed.get(k) != v for k, v in before.items()):
                return {"ok": False, "error": "배포 정보가 변경되었습니다. 목록을 새로고침하세요."}
            hashes = keys(recipe)
            if self._conflict(appid, hashes) or (self.foreground and
                    (self.foreground[0] == appid or hashes & self.foreground[1])):
                return {"ok": False, "error": "이미 진행 중인 게임 또는 파일입니다."}
            if len(self._busy()) + int(bool(self.foreground and self.foreground[2])) >= MAX_JOBS:
                return {"ok": False, "error": "동시에 최대 3개 게임을 다운로드할 수 있습니다."}
            if not self._fits(budget + self.install_budget):
                return {"ok": False, "error": "동시 다운로드를 위한 저장 공간이 부족합니다."}
            worker = copy(m)
            worker.lock = threading.Lock()
            worker.transfer = None
            worker.update("prepare", "다운로드 준비 중", 0, appid, owner)
            worker.marker = m.runtime / ("job-" + recipe["sha256"] + ".json")
            worker.marker_data = {"hash":recipe["sha256"], "slug":slug, "appid":appid, "owner":owner}
            job = dict(worker=worker, appid=appid, slug=slug, owner=owner, hashes=hashes, finished=False, budget=budget)
            self.jobs[appid] = job
            try:
                save(worker.marker, worker.marker_data)
                threading.Thread(target=self._run, args=(job, recipe, game), daemon=True).start()
            except Exception:
                self.jobs.pop(appid, None)
                worker.marker.unlink(missing_ok=True)
                raise
            return {"ok": True}

    def _run(self, job, recipe, game):
        worker = job["worker"]
        try:
            total = sum(a["size"] for a in assets(recipe))
            done = 0
            for a in assets(recipe):
                worker.download_window = (99*done/total, 99*(done+a["size"])/total)
                path = worker.runtime / (a["sha256"]+".ready")
                worker.download(a, path)
                self.remember_label(path, game, a, a is not recipe)
                done += a["size"]
            worker.update("done", "다운로드 완료 · 설치할 수 있습니다.", 100)
        except Cancelled as exc:
            worker.update("cancelled", str(exc), 0)
        except Exception as exc:
            worker.update("error", str(exc))
        finally:
            with self.lock:
                job["finished"] = True
                worker.marker.unlink(missing_ok=True)

    def control(self, token, action, owner=None):
        with self.lock:
            return any(j["worker"].download_control(token, action, owner) for j in self._busy()
                       if self._visible(j, owner))

    @staticmethod
    def _visible(item, owner):
        return item.get("owner") is None or valid_owner(owner) and item["owner"] == owner

    def transfer_count(self, owner=None):
        # Progress dictionaries are replaced, never mutated by the polling client.
        terminal = ("idle", "done", "cancelled", "error", "launch")
        with self.lock:
            p = self.manager.progress
            phase = p["phase"] if self._visible(p, owner) else "idle"
            jobs = sum(j["worker"].progress["phase"] not in terminal for j in self.jobs.values()
                       if self._visible(j, owner))
        return dict(count=jobs + (phase == "download"), active=bool(jobs) or phase not in terminal)

    def prioritize(self, slug):
        if slug is not None and (not isinstance(slug, str) or slug not in self.manager.recipes):
            return False
        with self._cache_lock:
            self._priority = slug
        return True

    def _verify_pending(self):
        try:
            while True:
                with self._cache_lock:
                    if not self._queued:
                        self._verifier.release()
                        return
                    # A focus change takes effect between files, never mid-hash.
                    recipe = self.manager.recipes.get(self._priority, {})
                    key = next((a["sha256"] for a in assets(recipe) if a.get("sha256") in self._queued),
                               next(iter(self._queued)))
                    asset = self._queued[key]
                self._ready_stamp(asset)
                with self._cache_lock:
                    self._queued.pop(key, None)
        except BaseException:
            self._verifier.release()
            raise

    def status(self, priority=None, owner=None):
        if priority is not None:
            self.prioritize(priority)
        files = {p.stem for p in self.manager.runtime.glob("*.ready")}
        cached, verifying, pending = [], {}, {}
        for slug, recipe in self.manager.recipes.items():
            if recipe.get("sha256") not in files:
                continue
            waiting = {}
            stamps = [self._ready_stamp(asset, waiting) for asset in assets(recipe)]
            if waiting:
                verifying[slug] = waiting
                pending.update(waiting)
            elif all(stamps):
                cached.append(slug)
        # Replace the queue as files arrive or disappear. Never hold its lock during hashing.
        with self._cache_lock:
            self._queued = pending
            start = bool(pending) and self._verifier.acquire(blocking=False)
        if start:
            try:
                threading.Thread(target=self._verify_pending, daemon=True).start()
            except RuntimeError:
                self._verifier.release()
                verifying.clear()
        # Keep verifying as the full install guard, including releases waiting on a shared file.
        with self._cache_lock:
            active = {key for key in pending if (guard := self._verify_locks.get(key)) and guard.locked()}
        queued = [slug for slug, files in verifying.items() if active.isdisjoint(files)]
        with self.lock:
            jobs = [dict(j["worker"].status(), slug=j["slug"]) for j in self.jobs.values()
                    if self._visible(j, owner)]
        state = self.manager.status()
        if not self._visible(state, owner):
            state = dict(phase="idle", message="대기 중", percent=0, appid=None)
        return dict(state, jobs=jobs, cached=cached, verifying=list(verifying), verification_waiting=queued)

    def resume(self):
        m = self.manager
        resumed = set()
        for marker in [m.runtime/"active-download.json", *m.runtime.glob("job-*.json")]:
            try:
                if marker.is_symlink() or not marker.is_file() or marker.stat().st_size > 1024:
                    continue
                record = json.loads(marker.read_text(encoding="utf8"))
                key = record["hash"]
                if key in resumed:
                    continue
                slug = record.get("slug")
                if not slug:
                    candidates = [s for s,r in m.recipes.items() if r["sha256"] == key]
                    if len(candidates) != 1:
                        continue
                    slug = candidates[0]
                if slug not in m.recipes or m.recipes[slug]["sha256"] != key:
                    continue
                if marker.name != "active-download.json" and marker.name != "job-"+key+".json":
                    continue
                owner = record.get("owner")
                if owner is not None and not valid_owner(owner):
                    continue
                result = self.start(slug, record.get("appid", m.recipes[slug].get("appid")), key, owner)
                if result["ok"]:
                    resumed.add(key)
                    if marker.name == "active-download.json":
                        marker.unlink(missing_ok=True)
            except (OSError, KeyError, ValueError, TypeError):
                continue
